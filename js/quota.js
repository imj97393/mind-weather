// Gemini 호출 예산 (8단계 보정: 호출 예산 관리)
// 무료 등급 한도(사용자가 AI Studio "비율 제한" 페이지에서 확인, 2026-12-12): 모델당 분당 5회(RPM 5), 하루 20회(RPD 20).
// 일일 한도는 태평양 시간(America/Los_Angeles) 자정에 초기화된다.
// 우리 상한은 한도보다 조금 낮게 둔다: 분당 4회(지난 60초), 하루 18회. 상한에 닿으면 Gemini를 부르지 않고 오프라인으로 답한다.
// 저장: 일일 카운터만 localStorage `mw_quota_day` = { 모델 이름: { date: 'YYYY-MM-DD'(태평양 시간), count } }.
//   키·글 내용·시각 기록은 저장하지 않는다. 분당 카운터는 메모리에만(새로고침하면 비지만, 60초짜리라 괜찮다).
// 이 브라우저에서 보낸 요청만 센다. 같은 키를 다른 기기·탭에서 쓰면 실제 사용량은 더 많을 수 있다.

export const RPM_LIMIT = 5;
export const RPD_LIMIT = 20;
export const MINUTE_CAP = 4;
export const DAY_CAP = 18;
export const MINUTE_WINDOW_MS = 60000;
export const LOW_BUDGET = 3; // 오늘 남은 호출이 이 수 이하면 "적음" (감정 사전 기본 버튼, 연결 테스트 확인 창)
const STORE_KEY = 'mw_quota_day';
const SAVE_MODE_KEY = 'mw_save_calls';
const TIME_ZONE = 'America/Los_Angeles';

/* ---------- 시계·저장소 (테스트에서 가짜로 바꿀 수 있게) ---------- */
let clock = () => Date.now();
let storage = typeof localStorage !== 'undefined' ? localStorage : null;
export function _setClock(fn) { clock = fn ?? (() => Date.now()); }
export function _setStorage(s) { storage = s; }
export function _resetMinute() { for (const m of Object.keys(minuteLog)) delete minuteLog[m]; }
export const now = () => clock();

/* ---------- 날짜 키: 태평양 시간 기준 날짜 (서머타임 자동 반영) ---------- */
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
export function dayKey(t = clock()) {
  const parts = Object.fromEntries(dayFmt.formatToParts(new Date(t)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/* ---------- 일일 카운터 (localStorage) ---------- */
function readDay() {
  try {
    const o = JSON.parse(storage?.getItem(STORE_KEY) ?? '{}');
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch {
    return {};
  }
}
function writeDay(o) {
  try { storage?.setItem(STORE_KEY, JSON.stringify(o)); } catch { /* 저장이 막혀 있어도(시크릿 창 등) 메모리 판정은 계속 */ }
}
// 오늘(태평양 시간) 이 모델로 보낸 요청 수. 저장된 날짜가 오늘이 아니면 0(자정이 지나면 자동 초기화)
export function dayUsed(model, t = clock()) {
  const d = readDay()[model];
  return d && d.date === dayKey(t) && Number.isFinite(d.count) ? d.count : 0;
}
function setDayCount(model, count, t) {
  const today = dayKey(t);
  const o = readDay();
  for (const [m, d] of Object.entries(o)) if (!d || d.date !== today) delete o[m]; // 지난 날짜는 지운다
  o[model] = { date: today, count };
  writeDay(o);
}

/* ---------- 분당 카운터 (메모리, 지난 60초 슬라이딩 윈도우) ---------- */
const minuteLog = {}; // 모델 이름 → 요청 시각(ms) 목록
function recent(model, t) {
  const list = (minuteLog[model] ??= []);
  while (list.length && list[0] <= t - MINUTE_WINDOW_MS) list.shift();
  return list;
}
export function minuteUsed(model, t = clock()) { return recent(model, t).length; }
// 분당 상한에 닿았으면 가장 오래된 요청이 60초 창을 벗어날 때까지 남은 시간(ms), 아니면 0
export function minuteWaitMs(model, t = clock()) {
  const list = recent(model, t);
  if (list.length < MINUTE_CAP) return 0;
  return Math.max(0, list[list.length - MINUTE_CAP] + MINUTE_WINDOW_MS - t);
}

/* ---------- 바깥에서 부르는 함수 ---------- */
// 실제로 generateContent 요청을 보낼 때마다 부른다(성공·실패 모두)
export function recordCall(model, t = clock()) {
  recent(model, t).push(t);
  setDayCount(model, dayUsed(model, t) + 1, t);
}
// 429가 일일 한도 초과였을 때: 오늘 카운터를 바로 상한으로 올린다(이미 더 크면 그대로)
export function markDayExhausted(model, t = clock()) {
  setDayCount(model, Math.max(dayUsed(model, t), DAY_CAP), t);
}
// 지금 이 모델에 요청을 보내도 되는지. reason: 'day'(오늘 상한) | 'minute'(지난 1분 상한) | null
export function budgetCheck(model, t = clock()) {
  if (dayUsed(model, t) >= DAY_CAP) return { ok: false, reason: 'day', waitMs: Infinity };
  const waitMs = minuteWaitMs(model, t);
  if (waitMs > 0) return { ok: false, reason: 'minute', waitMs };
  return { ok: true, reason: null, waitMs: 0 };
}
// 오늘 남은 호출 수(모든 모델 합, 우리 상한 18 기준)
export function remainingToday(models, t = clock()) {
  return models.reduce((sum, m) => sum + Math.max(0, DAY_CAP - dayUsed(m, t)), 0);
}
// 화면 표시용: 모델별 오늘 사용·지난 1분 사용·분당 대기
export function budgetRows(models, t = clock()) {
  return models.map((model) => ({
    model,
    dayUsed: dayUsed(model, t),
    minuteUsed: minuteUsed(model, t),
    minuteWaitMs: minuteWaitMs(model, t),
    check: budgetCheck(model, t),
  }));
}

/* ---------- AI 호출 절약 모드 기억 (새로고침해도 유지) ---------- */
export function loadSaveMode() {
  try { return storage?.getItem(SAVE_MODE_KEY) === '1'; } catch { return false; }
}
export function storeSaveMode(on) {
  try { storage?.setItem(SAVE_MODE_KEY, on ? '1' : '0'); } catch { /* 저장이 막혀도 이번 탭에서는 동작 */ }
}
