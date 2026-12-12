// Gemini 호출 예산 (8단계 보정: 호출 예산 관리 → 모델 5개 순환·소진 시각 저장)
// 무료 등급 한도(사용자가 AI Studio "비율 제한" 페이지에서 직접 확인, 2026-12-12):
//   gemini-3.5-flash-lite·gemini-3.1-flash-lite: 분당 15, 하루 500 / gemini-3.6-flash·3.8-flash: 분당 5, 하루 20
//   Gemma 4 31B·26B: 분당 30, 하루 14,400, 분당 토큰 16K. 일일 한도는 태평양 시간(America/Los_Angeles) 자정에 초기화.
// 우리 상한은 실제 한도의 약 80~90%로 둔다(아래 MODEL_LIMITS). 상한에 닿으면 그 모델은 부르지 않는다.
// 저장(localStorage, 모델 이름·날짜·횟수·시각만. 키·글 내용은 저장하지 않는다):
//   mw_quota_day      { 모델: { date: 'YYYY-MM-DD'(태평양 시간), count } }
//   mw_quota_until    { 모델: 다시 쓸 수 있는 절대 시각(ms) }  ← 일일 한도 429를 받았을 때
//   mw_quota_excluded [ 모델 ]                                  ← 한도 0(limit: 0)이 확인된 모델(영구 제외)
//   mw_quota_seen     [ 모델 ]                                  ← 한 번이라도 응답(성공·429)을 받아 한도가 확인된 모델
// 분당 카운터는 메모리에만(60초짜리라 새로고침해도 괜찮다). 이 브라우저에서 보낸 요청만 센다.

/* ---------- 모델별 한도 테이블 ---------- */
export const MODEL_LIMITS = {
  lite: { rpm: 15, rpd: 500, minuteCap: 12, dayCap: 450 },
  flash: { rpm: 5, rpd: 20, minuteCap: 4, dayCap: 18 },
  gemma: { rpm: 30, rpd: 14400, tpm: 16000, minuteCap: 24, dayCap: 12000, minuteCapLarge: 12 },
};
// Gemma는 분당 토큰 16K: 한 요청의 입력이 이보다 크면(16K ÷ 24회 ≈ 666토큰에서 여유를 둠) 분당 12회로 낮춘다
export const GEMMA_LARGE_INPUT_TOKENS = 500;
export function familyOf(model) {
  const m = String(model);
  if (/gemma/i.test(m)) return 'gemma';
  if (/flash-lite/i.test(m)) return 'lite';
  return 'flash'; // 모르는 모델은 가장 빡빡한 flash 한도로
}
export const limitsFor = (model) => MODEL_LIMITS[familyOf(model)];
export function minuteCapFor(model, inputTokens = 0) {
  const L = limitsFor(model);
  return L.minuteCapLarge && inputTokens > GEMMA_LARGE_INPUT_TOKENS ? L.minuteCapLarge : L.minuteCap;
}
export const dayCapFor = (model) => limitsFor(model).dayCap;
// 입력 토큰 어림: 한국어는 대략 2글자에 1토큰으로 잡는다(정확한 값이 아니라 분당 상한을 고르는 데만 쓴다)
export const estimateTokens = (text) => Math.ceil(String(text ?? '').length / 2);

export const MINUTE_WINDOW_MS = 60000;
export const LOW_BUDGET = 3;     // 쓸 수 있는 모델의 남은 호출 합이 이 수 이하면 "적음"
export const PLENTY_BUDGET = 50; // 우선 모델의 남은 호출이 이보다 많으면 "AI 호출은 충분해요"
const DAY_KEY = 'mw_quota_day';
const UNTIL_KEY = 'mw_quota_until';
const EXCLUDED_KEY = 'mw_quota_excluded';
const SEEN_KEY = 'mw_quota_seen';
const SAVE_MODE_KEY = 'mw_save_calls';
const QUALITY_KEY = 'mw_quality_first';
const TIME_ZONE = 'America/Los_Angeles';

/* ---------- 시계·저장소 (테스트에서 가짜로 바꿀 수 있게) ---------- */
let clock = () => Date.now();
let storage = typeof localStorage !== 'undefined' ? localStorage : null;
export function _setClock(fn) { clock = fn ?? (() => Date.now()); }
export function _setStorage(s) { storage = s; }
export function _resetMinute() { for (const m of Object.keys(minuteLog)) delete minuteLog[m]; }

function readJSON(key, empty) {
  try {
    const v = JSON.parse(storage?.getItem(key) ?? 'null');
    return v && typeof v === 'object' && Array.isArray(v) === Array.isArray(empty) ? v : empty;
  } catch {
    return empty;
  }
}
function writeJSON(key, v) {
  try { storage?.setItem(key, JSON.stringify(v)); } catch { /* 저장이 막혀 있어도(시크릿 창 등) 메모리 판정은 계속 */ }
}

/* ---------- 날짜 키: 태평양 시간 기준 날짜 (서머타임 자동 반영) ---------- */
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
export function dayKey(t = clock()) {
  const parts = Object.fromEntries(dayFmt.formatToParts(new Date(t)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
// 다음 태평양 시간 자정(일일 한도 초기화 시각, ms). 날짜키가 바뀌는 첫 시각을 1ms 단위로 찾고, 같은 날짜에는 다시 계산하지 않는다
const resetCache = new Map();
export function nextResetAt(t = clock()) {
  const today = dayKey(t);
  if (resetCache.has(today)) return resetCache.get(today);
  let lo = t;
  let hi = t + 26 * 3600000;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (dayKey(mid) === today) lo = mid; else hi = mid;
  }
  resetCache.set(today, hi);
  return hi;
}

/* ---------- 일일 카운터 ---------- */
export function dayUsed(model, t = clock()) {
  const d = readJSON(DAY_KEY, {})[model];
  return d && d.date === dayKey(t) && Number.isFinite(d.count) ? d.count : 0;
}
function setDayCount(model, count, t) {
  const today = dayKey(t);
  const o = readJSON(DAY_KEY, {});
  for (const [m, d] of Object.entries(o)) if (!d || d.date !== today) delete o[m]; // 지난 날짜는 지운다
  o[model] = { date: today, count };
  writeJSON(DAY_KEY, o);
}

/* ---------- 다시 쓸 수 있는 시각 (일일 한도 429) ---------- */
function storedUntil(model, t) {
  const o = readJSON(UNTIL_KEY, {});
  const u = o[model];
  return Number.isFinite(u) && u > t ? u : null;
}
// 이 모델을 오늘 더 못 쓰면 다시 쓸 수 있는 시각(ms), 쓸 수 있으면 null.
// 저장된 시각(429의 retryDelay) 또는 오늘 상한에 닿았으면 다음 태평양 시간 자정 중 늦은 쪽
export function dayBlockedUntil(model, t = clock()) {
  const u = storedUntil(model, t);
  const capped = dayUsed(model, t) >= dayCapFor(model) ? nextResetAt(t) : null;
  if (u === null && capped === null) return null;
  return Math.max(u ?? 0, capped ?? 0);
}

/* ---------- 분당 카운터 (메모리, 지난 60초 슬라이딩 윈도우) ---------- */
const minuteLog = {}; // 모델 → 요청 시각(ms) 목록
function recent(model, t) {
  const list = (minuteLog[model] ??= []);
  while (list.length && list[0] <= t - MINUTE_WINDOW_MS) list.shift();
  return list;
}
export function minuteUsed(model, t = clock()) { return recent(model, t).length; }
export function minuteWaitMs(model, t = clock(), inputTokens = 0) {
  const cap = minuteCapFor(model, inputTokens);
  const list = recent(model, t);
  if (list.length < cap) return 0;
  return Math.max(0, list[list.length - cap] + MINUTE_WINDOW_MS - t);
}

/* ---------- 바깥에서 부르는 함수 ---------- */
// 실제로 generateContent 요청을 보낼 때마다(성공·실패 모두)
export function recordCall(model, t = clock()) {
  recent(model, t).push(t);
  setDayCount(model, dayUsed(model, t) + 1, t);
}
// 일일 한도 429: 오늘 카운터를 상한으로 + 다시 쓸 수 있는 절대 시각 저장(retryDelay가 있으면 지금 + retryDelay, 없으면 다음 자정)
export function markDayExhausted(model, t = clock(), retryDelayMs = null) {
  setDayCount(model, Math.max(dayUsed(model, t), dayCapFor(model)), t);
  const until = Number.isFinite(retryDelayMs) && retryDelayMs > 0 ? t + retryDelayMs : nextResetAt(t);
  const o = readJSON(UNTIL_KEY, {});
  for (const [m, u] of Object.entries(o)) if (!Number.isFinite(u) || u <= t) delete o[m]; // 지난 시각은 지운다
  o[model] = Math.max(o[model] ?? 0, until);
  writeJSON(UNTIL_KEY, o);
}
// 분당 한도 429: 지난 1분 카운터를 상한까지 채운다(60초 동안 이 모델을 부르지 않음)
export function markMinuteExhausted(model, t = clock()) {
  const list = recent(model, t);
  while (list.length < minuteCapFor(model)) list.push(t);
}
// 한도 0(무료 등급에서 쓸 수 없는 모델): 영구 제외
export function excludeModel(model) {
  const a = readJSON(EXCLUDED_KEY, []);
  if (!a.includes(model)) { a.push(model); writeJSON(EXCLUDED_KEY, a); }
}
export const isExcluded = (model) => readJSON(EXCLUDED_KEY, []).includes(model);
// 응답(성공·429)을 한 번이라도 받아 한도가 확인된 모델
export function markSeen(model) {
  const a = readJSON(SEEN_KEY, []);
  if (!a.includes(model)) { a.push(model); writeJSON(SEEN_KEY, a); }
}
export const isSeen = (model) => readJSON(SEEN_KEY, []).includes(model);

// 지금 이 모델에 보내도 되는지. reason: 'excluded' | 'day' | 'minute' | null
export function budgetCheck(model, t = clock(), inputTokens = 0) {
  if (isExcluded(model)) return { ok: false, reason: 'excluded', waitMs: Infinity, until: null };
  const until = dayBlockedUntil(model, t);
  if (until !== null) return { ok: false, reason: 'day', waitMs: until - t, until };
  const waitMs = minuteWaitMs(model, t, inputTokens);
  if (waitMs > 0) return { ok: false, reason: 'minute', waitMs, until: t + waitMs };
  return { ok: true, reason: null, waitMs: 0, until: null };
}
export const remainingFor = (model, t = clock()) => Math.max(0, dayCapFor(model) - dayUsed(model, t));

/* ---------- 토글 기억 (새로고침해도 유지) ---------- */
function loadFlag(key) { try { return storage?.getItem(key) === '1'; } catch { return false; } }
function storeFlag(key, on) { try { storage?.setItem(key, on ? '1' : '0'); } catch { /* 이번 탭에서는 동작 */ } }
export const loadSaveMode = () => loadFlag(SAVE_MODE_KEY);
export const storeSaveMode = (on) => storeFlag(SAVE_MODE_KEY, on);
export const loadQualityMode = () => loadFlag(QUALITY_KEY);
export const storeQualityMode = (on) => storeFlag(QUALITY_KEY, on);

/* ---------- 표시용: "약 HH:MM 이후" (사용자 PC 시각, 날짜가 다르면 "내일") ---------- */
export function clockText(ms, t = clock()) {
  const d = new Date(ms);
  const now = new Date(t);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? `약 ${hm}` : `내일 약 ${hm}`;
}
