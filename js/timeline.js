// 마음 일지 (PLAN 3.7 Affective Loop: 인식 → 표현 → 반응 → 다시 인식)
// ① 1초마다 state를 읽어 로그 한 줄을 남긴다 ② 이벤트(불일치·대화·답변·도구·날씨 전환·기준선)를 기록한다
// ③ 구름이 답변·도구 종료 전후 10초의 쾌(V) 평균을 비교해 Δ를 붙인다 ④ 마음 일지 탭에 차트·요약·표를 그린다
// ⑤ CSV 내보내기·전체 삭제 ⑥ 개발용 데모 로그
// 모든 기록은 이 탭의 메모리(배열)에만 있다. 서버로 보내지 않고, sessionStorage·localStorage에도 쓰지 않는다. 새로고침하면 사라진다.
// 대화 글 내용은 저장하지 않는다. 대화 이벤트에는 글의 감정 이름과 V만 남긴다.
import { state } from './state.js';
import { WEATHER_NAMES, EMOTION_NAMES } from './emotion.js';
import { PERSONAS } from './persona.js';
import { STAGE_NAMES, TONE_NAMES, RISK_PART_NAMES } from './risk.js';

/* ==================== 설정 상수 ==================== */
export const LOG_INTERVAL_MS = 1000;   // 로그 간격: 1초에 한 줄
export const MAX_ROWS = 10800;         // 최대 3시간(= 10800줄). 넘으면 오래된 줄부터 지운다
export const LOOP_WINDOW_S = 10;       // Affective Loop: 반응 시점 T의 직전 10초 vs 직후 10초
export const LOOP_MIN_SAMPLES = 5;     // 각 구간에 표정 V가 있는 줄이 5개 미만이면 "측정 불가"
export const LOOP_SAME_BAND = 0.05;    // |Δ| ≤ 0.05면 "비슷해요"
const LOOP_WAIT_MS = (LOOP_WINDOW_S + 1.5) * 1000; // 직후 10초 줄이 다 쌓인 뒤 계산
const VIEW_REFRESH_MS = 2000;          // 화면 갱신은 2초에 한 번, 마음 일지 탭이 보일 때만
const RECENT_RANGE_S = 300;            // "최근 5분" 보기
const MAX_CHART_POINTS = 1200;         // 선 하나에 그리는 점 수 상한(3시간 전체 보기에서 평균으로 줄인다)
const DEMO_SECONDS = 300;              // 데모 로그 길이: 5분
const CHART_JS_MISSING = '그래프 라이브러리(Chart.js)를 불러오지 못했어요. 인터넷 연결을 확인해 주세요. 요약·표·CSV는 그대로 쓸 수 있어요.';
/* ================================================== */

// 이벤트 종류 (8~10단계 도구는 recordEvent(EVENT.TOOL, { name, phase: 'start' | 'end' })로 부른다)
export const EVENT = Object.freeze({
  INCONGRUENCE: 'incongruence', // data: { type: masking|calm|reverse|weak, gap, faceV, textV }
  CHAT: 'chat',                 // data: { textEmotion, textV, source } — 글 내용은 넣지 않는다
  REPLY: 'reply',               // data: { persona, mode: online|offline } → Δ 측정
  TOOL: 'tool',                 // data: { name, phase: start|end } → end에서 Δ 측정
  WEATHER_CHANGE: 'weatherChange', // data: { from, to }
  BASELINE: 'baseline',         // data: { reason }
  CONFUSION: 'confusion',       // data: { heldS, count5m, source } — 혼란 신호(표정 신호일 뿐, 이해도가 아님)
  POMODORO: 'pomodoro',         // data: { action: start|end|breakStart, round, ... } — end에는 집중 시간 요약 숫자
  INTERVENTION: 'intervention', // data: { action: show|dismiss|open, stage(1~3), kind, tone, cause, score, sim } — show에서 Δ 측정 (9-3)
});
const EVENT_TYPES = new Set(Object.values(EVENT));
const EVENT_ICONS = { incongruence: '🎭', chat: '💬', tool: '🔧', confusion: '🤔' }; // 차트에 표시하는 이벤트
const POMODORO_ACTIONS = { start: { name: '뽀모도로 시작', icon: '🍅' }, end: { name: '뽀모도로 종료', icon: '🏁' }, breakStart: { name: '휴식 시작', icon: '☕' } };
const INTERVENTION_ICON = '☁️';
const iconOf = (ev) => {
  if (ev.type === 'pomodoro') return POMODORO_ACTIONS[ev.data.action]?.icon;
  if (ev.type === 'intervention') return ev.data.action === 'show' ? INTERVENTION_ICON : undefined; // 닫기·열기는 차트에 그리지 않는다
  return EVENT_ICONS[ev.type];
};
const nameOf = (ev) => (ev.type === 'pomodoro' ? POMODORO_ACTIONS[ev.data.action]?.name ?? '뽀모도로' : EVENT_NAMES[ev.type]);
const INTERVENTION_ACTIONS = { show: '보여 줌', dismiss: '사용자가 닫음(같은 단계 15분 쉬기)', open: '감정 사전 열기 누름' };
function interventionDetail(d) {
  const parts = [`${d.stage}단계 ${STAGE_NAMES[d.stage] ?? ''}`.trim(), INTERVENTION_ACTIONS[d.action] ?? d.action];
  if (d.action === 'show') {
    if (d.stage >= 2 && d.tone) parts.push(`말투: ${TONE_NAMES[d.tone] ?? d.tone}`);
    if (d.cause) parts.push(`주원인: ${RISK_PART_NAMES[d.cause] ?? d.cause}`);
    if (typeof d.score === 'number') parts.push(`위험 점수 ${d.score}`);
  }
  if (d.sim) parts.push('시뮬레이션');
  return parts;
}
const POMODORO_END = { done: '끝까지 마침', skip: '건너뜀', reset: '초기화' };
function pomodoroDetail(d) {
  if (d.action === 'start') return `집중 ${d.round}회차; ${d.minutes}분`;
  if (d.action === 'breakStart') return `${d.long ? '긴 휴식' : '짧은 휴식'}; ${d.minutes}분`;
  const head = `집중 ${d.round}회차; ${POMODORO_END[d.reason] ?? d.reason}; 실제 ${Math.round((d.elapsedMs ?? 0) / 1000)}초`;
  if (d.focusRatio === null || d.focusRatio === undefined) return `${head}; 집중 상태 측정 안 함`;
  return `${head}; 집중 상태 ${d.focusRatio}%; 졸림 ${d.drowsyCount}회; 자리 비움 ${d.awayCount}회; 측정 안 함 ${Math.round(d.unmeasuredMs / 1000)}초${d.simulated ? '; 시뮬레이션' : ''}`;
}
const EVENT_NAMES = {
  incongruence: '불일치 감지', chat: '대화', reply: '구름이 답변', tool: '도구',
  weatherChange: '날씨 전환', baseline: '기준선 보정', confusion: '혼란 신호', intervention: '구름이 개입',
};
const INCONGRUENCE_NAMES = { masking: '밝은 표정 + 힘든 말', calm: '잔잔한 표정 + 힘든 말', reverse: '무거운 표정 + 괜찮다는 말', weak: '조금 다름' };

// 날씨 팔레트 (css/style.css 하늘색에서 고름). 띠는 연하게, 도넛은 진하게
const WEATHER_ORDER = ['sunny', 'breeze', 'rain', 'storm', 'fog'];
const WEATHER_COLORS = {
  sunny: '#f5b82e',
  breeze: '#35bfc0',
  rain: '#546a7e',
  storm: '#27325f',
  fog: '#aab4be',
};
const BAND_ALPHA = 0.2;
const ICON_TOP_V = 0.9;     // 첫째 줄 아이콘의 높이(y축 값)
const LANE_STEP_V = 0.16;   // 가까운 이벤트가 겹칠 때 한 칸 아래로 내리는 간격(y축 값, 약 18px)
const MAX_LANES = 4;
const ICON_GAP_PX = 22;     // 이 거리보다 가까우면 같은 줄에 두지 않고 엇갈린다
const V_COLOR = '#e8743b';
const A_COLOR = '#3f7fd0';
const RISK_COLOR = '#8a5cc4';

// CSV는 한국어 머리글·값으로 낸다 (엑셀에서 바로 읽을 수 있게). 내부 로그 필드 이름(t, valence 등)은 그대로.
// 위험점수 = 실제 신호 점수(판단 보류·카메라 꺼짐이면 빈칸), 위험점수(시뮬레이션) = 개발용 시뮬레이션 값(실제와 섞지 않으려고 열을 나눔)
export const CSV_HEADERS = ['측정시각', '경과초', '감정', '쾌', '각성', '확신도', '날씨', '집중상태', '집중점수', '위험점수', '위험점수(시뮬레이션)', '모드', '이벤트', '이벤트상세'];
const CSV_WEATHER = { sunny: '햇살', breeze: '산들바람', rain: '비', storm: '폭풍', fog: '안개' };
const CSV_FOCUS = { focused: '집중', drowsy: '졸림', away: '자리 비움', restless: '산만', unknown: '알 수 없음' };
const CSV_MODE = { weather: '마음 날씨', focus: '집중 모드', dictionary: '감정 사전', timeline: '마음 일지' };
const CSV_SOURCE = { dict: '사전', gemini: 'Gemini', demo: '데모' };
const CSV_BASELINE = { cameraStart: '카메라 시작', manual: '직접 다시 맞춤' };

/* ---------- 1. 기록 (메모리만) ---------- */
const log = [];      // { t, emotion, valence, arousal, confidence, weather, focusState, focusScore, riskScore, riskSim, mode, event, events, demo }
const events = [];   // { id, t, type, data, weather, v, a, demo, loop }
let pendingEvents = []; // 다음 로그 줄에 붙일 이벤트
let startAt = performance.now();
let generation = 0;  // "모두 지우기"를 하면 올라간다. 그 전에 걸어 둔 Δ 측정 타이머는 무시된다
let nextEventId = 1;
let lastWeather = null;
let logTimer = 0;

const r2 = (x) => (x === null || x === undefined || Number.isNaN(x) ? null : Math.round(x * 100) / 100);
const elapsed = () => (performance.now() - startAt) / 1000;

// 표정 값이 믿을 만한가: 카메라가 꺼졌거나 얼굴이 없거나 기준선을 맞추는 중이면 false → valence를 null로 남겨 그래프가 끊긴다
function faceUsable() {
  const em = state.emotion;
  if (em.source === null || em.valence === null || em.arousal === null) return false;
  if (state.app.simulate) return true; // 개발용 시뮬레이션은 카메라 없이도 값이 있다
  return state.app.cameraOn && state.vision.faceDetected !== false;
}

function recordTick() {
  const t = Math.round(elapsed());
  const last = log[log.length - 1];
  if (last && t <= last.t) return; // 타이머가 밀려 같은 초가 두 번 오면 건너뛴다

  const em = state.emotion;
  if (lastWeather !== null && em.weather !== lastWeather) {
    recordEvent(EVENT.WEATHER_CHANGE, { from: lastWeather, to: em.weather });
  }
  lastWeather = em.weather;

  const ok = faceUsable();
  // 집중 판정(focus.js): 카메라가 꺼졌거나 정보가 부족하면 상태 'unknown'(알 수 없음), 점수는 빈칸
  const focusState = em.focusState ?? null;
  const focusScore = typeof em.focusScore === 'number' ? em.focusScore : null;
  const row = {
    t,
    ts: Date.now(), // 실제 시각(ms). 표시할 때 브라우저 로컬 시간대로 바꾼다
    emotion: ok ? em.currentEmotion : null,
    valence: ok ? r2(em.valence) : null,
    arousal: ok ? r2(em.arousal) : null,
    confidence: ok ? r2(em.confidence) : null,
    weather: em.weather,
    focusState,
    focusScore,
    riskScore: typeof em.riskScore === 'number' ? em.riskScore : null, // 실제 신호 점수만 (9-3)
    riskSim: typeof state.risk.sim?.score === 'number' ? state.risk.sim.score : null, // 개발용 시뮬레이션 값은 따로
    mode: state.app.mode,
    event: pendingEvents.length ? pendingEvents.map((e) => e.type).join('|') : null,
    events: pendingEvents,
    demo: false,
  };
  pendingEvents = [];
  pushRow(row);
}

function pushRow(row) {
  log.push(row);
  if (log.length > MAX_ROWS) {
    log.splice(0, log.length - MAX_ROWS);
    const first = log[0].t;
    while (events.length && events[0].t < first) events.shift();
  }
}

/* 이벤트 기록: 채팅 흐름(ui.js), 기준선(vision.js), 도구(8~10단계)에서 부른다.
   반환한 이벤트 객체의 loop에 10초 뒤 Δ가 채워진다. */
export function recordEvent(type, data = {}) {
  if (!EVENT_TYPES.has(type)) {
    console.warn('[마음 일지] 모르는 이벤트 종류:', type);
    return null;
  }
  const em = state.emotion;
  const ok = faceUsable();
  const ev = {
    id: nextEventId++,
    t: Math.round(elapsed() * 10) / 10,
    ts: Date.now(),
    type,
    data: { ...data },
    weather: em.weather,
    v: ok ? r2(em.valence) : null,
    a: ok ? r2(em.arousal) : null,
    demo: false,
    loop: null,
  };
  events.push(ev);
  pendingEvents.push(ev);
  if (measuresLoop(ev)) {
    ev.loop = { status: 'pending', before: null, after: null, delta: null, nBefore: 0, nAfter: 0 };
    const gen = generation;
    setTimeout(() => {
      if (gen !== generation) return;
      computeLoop(ev);
      if (isJournalVisible()) renderJournal();
    }, LOOP_WAIT_MS);
  }
  return ev;
}

/* ---------- 2. Affective Loop Δ ---------- */
function measuresLoop(ev) {
  return ev.type === EVENT.REPLY || (ev.type === EVENT.TOOL && ev.data.phase === 'end')
    || (ev.type === EVENT.INTERVENTION && ev.data.action === 'show');
}

// 직전 구간의 끝(B): 답변은 답이 나온 시점 T. 도구는 같은 이름의 시작 시점(PLAN 3.7 "사용 전 10초"),
// 시작 기록이 없으면 T. 직후 구간은 (T, T+10].
function beforeAnchor(ev) {
  if (ev.type !== EVENT.TOOL) return ev.t;
  for (let i = events.indexOf(ev) - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === EVENT.TOOL && e.data.name === ev.data.name && e.demo === ev.demo) {
      return e.data.phase === 'start' ? e.t : ev.t;
    }
  }
  return ev.t;
}

function meanOf(values) {
  return values.length ? values.reduce((s, x) => s + x, 0) / values.length : null;
}

function computeLoop(ev) {
  const B = beforeAnchor(ev);
  const T = ev.t;
  const W = LOOP_WINDOW_S;
  const before = [];
  const after = [];
  for (const r of log) {
    if (r.demo !== ev.demo || r.valence === null) continue;
    if (r.t >= B - W && r.t < B) before.push(r.valence);
    else if (r.t > T && r.t <= T + W) after.push(r.valence);
  }
  const b = meanOf(before);
  const a = meanOf(after);
  const enough = before.length >= LOOP_MIN_SAMPLES && after.length >= LOOP_MIN_SAMPLES;
  ev.loop = {
    status: enough ? 'ok' : 'insufficient',
    before: r2(b),
    after: r2(a),
    delta: enough ? r2(a - b) : null,
    nBefore: before.length,
    nAfter: after.length,
  };
}

export function loopVerdict(delta) {
  if (delta === null || delta === undefined) return null;
  if (Math.abs(delta) <= LOOP_SAME_BAND) return 'same';
  return delta > 0 ? 'up' : 'down';
}
const VERDICT_TEXT = { up: '올랐어요', same: '비슷해요', down: '내렸어요' };

/* ---------- 3. 요약 ---------- */
function fmtDuration(sec) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h) return `${h}시간 ${m}분`;
  if (m) return `${m}분 ${r}초`;
  return `${r}초`;
}
const p2 = (n) => String(n).padStart(2, '0');
export function fmtTimeOfDay(ts) { // HH:mm:ss (브라우저 로컬 시간대)
  const d = new Date(ts);
  return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}
export function fmtDateTime(ts) { // YYYY-MM-DD HH:mm:ss
  const d = new Date(ts);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${fmtTimeOfDay(ts)}`;
}
// 경과 초(t) → 실제 시각(ms): 가장 가까운 로그 줄의 시각에서 차이만큼 더한다 (차트 가로축·툴팁용)
function tsAtT(t) {
  if (!log.length) return null;
  let lo = 0;
  let hi = log.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (log[mid].t < t) lo = mid + 1; else hi = mid;
  }
  const a = log[lo];
  const b = log[lo - 1];
  const row = b && Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a;
  return row.ts + (t - row.t) * 1000;
}
function fmtClock(t) {
  const s = Math.max(0, Math.round(t));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}
const fmtSigned = (x) => (x === null || x === undefined ? '—' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(2)}`);

function weatherSeconds(rows) {
  const sec = Object.fromEntries(WEATHER_ORDER.map((w) => [w, 0]));
  for (const r of rows) if (r.valence !== null && r.weather in sec) sec[r.weather] += 1;
  return sec;
}

export function summarize(rows = log, evs = events) {
  const valid = rows.filter((r) => r.valence !== null);
  const span = rows.length ? rows[rows.length - 1].t - rows[0].t + 1 : 0;
  const avgV = meanOf(valid.map((r) => r.valence));
  const avgA = meanOf(valid.map((r) => r.arousal));
  const sec = weatherSeconds(rows);
  const totalValid = valid.length;
  let topWeather = null;
  for (const w of WEATHER_ORDER) if (sec[w] > 0 && (!topWeather || sec[w] > sec[topWeather])) topWeather = w;

  // 쾌 추세: 처음 5분 vs 마지막 5분. 10분이 안 되면 처음 절반 vs 나중 절반
  let trend = { text: '아직 비교할 만큼 기록이 쌓이지 않았어요.', delta: null };
  if (valid.length >= 20) {
    const t0 = valid[0].t;
    const t1 = valid[valid.length - 1].t;
    const long = t1 - t0 >= RECENT_RANGE_S * 2;
    const cut = long ? RECENT_RANGE_S : (t1 - t0) / 2;
    const first = meanOf(valid.filter((r) => r.t < t0 + cut).map((r) => r.valence));
    const lastPart = meanOf(valid.filter((r) => r.t > t1 - cut).map((r) => r.valence));
    if (first !== null && lastPart !== null) {
      const d = r2(lastPart - first);
      const label = long ? '처음 5분보다 마지막 5분의' : '처음 절반보다 나중 절반의';
      const v = loopVerdict(d);
      trend = {
        delta: d,
        text: v === 'same' ? `${label} 쾌가 비슷했어요 (${fmtSigned(d)}).`
          : `${label} 쾌가 ${Math.abs(d).toFixed(2)} ${v === 'up' ? '올랐어요' : '내렸어요'}.`,
      };
    }
  }
  let startTs = null;
  let endTs = null;
  for (const r of rows) {
    if (startTs === null || r.ts < startTs) startTs = r.ts;
    if (endTs === null || r.ts > endTs) endTs = r.ts;
  }
  return {
    startTs, endTs,
    span, totalValid, avgV: r2(avgV), avgA: r2(avgA), sec, topWeather, trend,
    incongruences: evs.filter((e) => e.type === EVENT.INCONGRUENCE).length,
    hasDemo: rows.some((r) => r.demo),
  };
}

/* ---------- 4. CSV 내보내기 (실제 기록만, 데모 제외) ---------- */
const num2 = (x) => (x === null || x === undefined ? '없음' : `${x > 0 ? '+' : ''}${x.toFixed(2)}`);
function loopCsv(ev) {
  const L = ev.loop;
  if (!L) return '';
  if (L.status === 'ok') return `쾌 변화(Δ) ${num2(L.delta)} ${VERDICT_TEXT[loopVerdict(L.delta)]}`;
  return L.status === 'pending' ? '쾌 변화 측정 중' : '쾌 변화 측정 불가';
}

// 이벤트 상세: 글 내용은 넣지 않는다. 유형·도구 이름·수치만.
function eventDetail(ev) {
  const d = ev.data;
  switch (ev.type) {
    case EVENT.INCONGRUENCE:
      return `유형: ${INCONGRUENCE_NAMES[d.type] ?? d.type ?? '알 수 없음'}; 표정 쾌 ${num2(d.faceV)}; 말 쾌 ${num2(d.textV)}; 차이 ${d.gap === null || d.gap === undefined ? '없음' : d.gap.toFixed(2)}`;
    case EVENT.CHAT:
      return `글 감정: ${d.textEmotion ?? '없음'}; 글 쾌 ${num2(d.textV)}; 분석: ${CSV_SOURCE[d.source] ?? d.source ?? '없음'}`;
    case EVENT.REPLY:
      return `페르소나: ${PERSONAS[d.persona]?.name ?? '알 수 없음'}; ${d.mode === 'online' ? '온라인 답변' : d.mode === 'offline' ? '오프라인 답변' : '데모 답변'}; ${loopCsv(ev)}`;
    case EVENT.TOOL:
      return `도구: ${d.name ?? '이름 없음'}; ${d.phase === 'start' ? '시작' : '종료'}${d.completed === false ? '(중간에 그만둠)' : ''}${d.words?.length ? `; 고른 감정: ${d.words.join('·')}` : ''}${d.detail ? `; ${String(d.detail).replace(/[;\n]/g, ',')}` : ''}${ev.loop ? `; ${loopCsv(ev)}` : ''}`;
    case EVENT.WEATHER_CHANGE:
      return `${CSV_WEATHER[d.from] ?? d.from} → ${CSV_WEATHER[d.to] ?? d.to}`;
    case EVENT.BASELINE:
      return `이유: ${CSV_BASELINE[d.reason] ?? d.reason ?? '알 수 없음'}`;
    case EVENT.CONFUSION:
      return `혼란 신호(눈썹 찌푸림+눈 가늘게, 이해도 아님); ${d.heldS ?? '?'}초 유지; 최근 5분 ${d.count5m ?? '?'}회${d.source === 'sim' ? '; 시뮬레이션' : ''}`;
    case EVENT.POMODORO:
      return pomodoroDetail(d);
    case EVENT.INTERVENTION:
      return [...interventionDetail(d), ...(ev.loop ? [loopCsv(ev)] : [])].join('; ');
    default:
      return '';
  }
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvRow(r) {
  const evs = r.events;
  return [
    fmtDateTime(r.ts), r.t,
    r.emotion ? (EMOTION_NAMES[r.emotion] ?? r.emotion) : '',
    r.valence, r.arousal, r.confidence,
    CSV_WEATHER[r.weather] ?? r.weather,
    r.focusState ? (CSV_FOCUS[r.focusState] ?? r.focusState) : '',
    r.focusScore, r.riskScore, r.riskSim ?? null,
    CSV_MODE[r.mode] ?? r.mode,
    evs.map(nameOf).join(' | '),
    evs.map(eventDetail).join(' | '),
  ];
}

export function buildCsv(rows) {
  const lines = [CSV_HEADERS.join(',')];
  for (const r of rows) lines.push(csvRow(r).map(csvCell).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`; // UTF-8 BOM: 한국어 엑셀에서 글자가 깨지지 않게
}

function todayStamp() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function exportCsv() {
  const real = log.filter((r) => !r.demo);
  const demoCount = log.length - real.length;
  if (!real.length) {
    setStatus(demoCount ? '내보낼 실제 기록이 없어요. 데모 기록은 CSV에 넣지 않아요.' : '아직 기록이 없어요.');
    return;
  }
  const blob = new Blob([buildCsv(real)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mind-weather-log-${todayStamp()}.csv`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus(demoCount
    ? `실제 기록 ${real.length}줄을 내보냈어요. 데모 기록 ${demoCount}줄은 빼고 내보냈어요.`
    : `기록 ${real.length}줄을 내보냈어요.`);
}

/* ---------- 5. 모두 지우기 ---------- */
export function clearLog() {
  log.length = 0;
  events.length = 0;
  pendingEvents = [];
  generation += 1;
  startAt = performance.now();
  lastWeather = null;
  clearListeners.forEach((fn) => fn());
}

// 기록을 지울 때 함께 지울 것(집중 모드의 집중 시간 요약)
const clearListeners = [];
export function onJournalClear(fn) { clearListeners.push(fn); }

/* ---------- 6. 데모 로그 (개발용: 인터넷·카메라 없이 그래프 확인·캡처) ----------
   지금까지의 기록 뒤에 5분을 이어 붙이고, 실제 기록 시계는 5분 앞으로 민다(시간이 겹치지 않게).
   날씨: 햇살 → 산들바람 → 비 → 폭풍 → 안개. 불일치 2번, 대화 3번, 답변 3번(Δ 오름·비슷·내림), 도구 1번(Δ 오름), 혼란 신호 1번, 비 구간은 졸림. */
function demoRandom(seed) { // 매번 같은 그림이 나오게 고정 씨앗
  let x = seed;
  return () => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    return x / 4294967296;
  };
}

export function fillDemo() {
  const base = log.length ? log[log.length - 1].t + 1 : Math.max(0, Math.round(elapsed()));
  startAt -= DEMO_SECONDS * 1000;
  const rand = demoRandom(7);
  const SEG = [ // [시작 초, 날씨, 목표 V, 목표 A, 대표 감정]
    [0, 'sunny', 0.55, 0.4, 'joy'],
    [60, 'breeze', 0.4, -0.35, 'neutral'],
    [120, 'rain', -0.5, -0.35, 'sad'],
    [180, 'storm', -0.55, 0.5, 'fear'],
    [240, 'fog', 0.05, 0.05, 'neutral'],
  ];
  const bump = (s) => { // 반응 효과가 보이게 V 목표를 잠깐 올리거나 내린다
    if (s > 44 && s <= 58) return 0.22;    // 답변 ① 뒤 오름
    if (s > 154 && s <= 170) return -0.2;  // 답변 ③ 뒤 내림
    if (s > 232 && s <= 239) return 0.35;  // 호흡 도구 뒤 오름
    return 0;
  };
  const gap = (s) => s >= 262 && s <= 276; // 카메라가 꺼진 구간 → null로 끊김
  // 데모 위험 점수: 비(졸림) 구간에서 50을 넘었다가 개입 뒤 천천히 내려간다(그림 확인용 가짜 값)
  const demoRisk = (s) => Math.round(Math.max(0, Math.min(100,
    s < 100 ? 8 + s * 0.1 : s < 150 ? 18 + (s - 100) * 0.8 : s < 200 ? 58 - (s - 150) * 0.3 : 43 - (s - 200) * 0.25)));

  const nowTs = Date.now(); // 데모의 마지막 줄이 지금, 첫 줄이 5분 전이 되게
  const rows = [];
  let v = SEG[0][2];
  let a = SEG[0][3];
  for (let s = 0; s < DEMO_SECONDS; s++) {
    const seg = [...SEG].reverse().find((g) => s >= g[0]);
    const [, weather, tv, ta, emotion] = seg;
    v += (tv + bump(s) + Math.sin(s / 7) * 0.05 + (rand() - 0.5) * 0.06 - v) * 0.3;
    a += (ta + Math.cos(s / 9) * 0.05 + (rand() - 0.5) * 0.06 - a) * 0.3;
    const off = gap(s);
    rows.push({
      t: base + s,
      ts: nowTs - (DEMO_SECONDS - 1 - s) * 1000,
      emotion: off ? null : emotion,
      valence: off ? null : r2(v),
      arousal: off ? null : r2(a),
      confidence: off ? null : r2(0.6 + rand() * 0.3),
      weather: off ? 'fog' : weather,
      focusState: off ? 'unknown' : s >= 120 && s < 180 ? 'drowsy' : 'focused',
      focusScore: off ? null : Math.round((s >= 120 && s < 180 ? 60 : 90) + 5 * Math.sin(s / 6)),
      riskScore: off ? null : demoRisk(s), riskSim: null,
      mode: s >= 210 && s < 233 ? 'dictionary' : 'weather',
      event: null, events: [], demo: true,
    });
  }

  const demoEvents = [
    [40, EVENT.CHAT, { textEmotion: '기쁨', textV: 0.6, source: 'demo' }],
    [44, EVENT.REPLY, { persona: 'energy', mode: 'demo' }],
    [60, EVENT.WEATHER_CHANGE, { from: 'sunny', to: 'breeze' }],
    [95, EVENT.CHAT, { textEmotion: '슬픔', textV: -0.6, source: 'demo' }],
    [95, EVENT.INCONGRUENCE, { type: 'masking', gap: 1.0, faceV: 0.4, textV: -0.6 }],
    [99, EVENT.REPLY, { persona: 'deep', mode: 'demo' }],
    [120, EVENT.WEATHER_CHANGE, { from: 'breeze', to: 'rain' }],
    [150, EVENT.CHAT, { textEmotion: '평온', textV: 0.5, source: 'demo' }],
    [150, EVENT.INCONGRUENCE, { type: 'reverse', gap: 1.0, faceV: -0.5, textV: 0.5 }],
    [154, EVENT.REPLY, { persona: 'deep', mode: 'demo' }],
    [138, EVENT.INTERVENTION, { action: 'show', stage: 1, kind: 'face', tone: 'wake', cause: 'drowsy', score: 48 }],
    [150, EVENT.INTERVENTION, { action: 'show', stage: 2, kind: 'bubble', tone: 'wake', cause: 'drowsy', score: 58 }],
    [180, EVENT.WEATHER_CHANGE, { from: 'rain', to: 'storm' }],
    [196, EVENT.CONFUSION, { heldS: 3.0, count5m: 1, source: 'demo' }],
    [212, EVENT.TOOL, { name: '호흡 가이드', phase: 'start' }],
    [232, EVENT.TOOL, { name: '호흡 가이드', phase: 'end' }],
    [240, EVENT.WEATHER_CHANGE, { from: 'storm', to: 'fog' }],
  ];
  for (const r of rows) pushRow(r);
  const made = [];
  for (const [s, type, data] of demoEvents) {
    const row = rows[s];
    const ev = {
      id: nextEventId++, t: base + s, ts: row.ts, type, data, weather: row.weather,
      v: row.valence, a: row.arousal, demo: true, loop: null,
    };
    row.events.push(ev);
    row.event = row.events.map((e) => e.type).join('|');
    events.push(ev);
    made.push(ev);
  }
  events.sort((x, y) => x.t - y.t || x.id - y.id);
  for (const ev of made) if (measuresLoop(ev)) computeLoop(ev);
  range = 'all';
  setStatus('데모 로그 5분을 채웠어요. "데모" 표시가 붙은 기록은 CSV로 내보내지 않아요.');
  renderJournal();
}

/* ---------- 7. 화면 (마음 일지 탭) ---------- */
const $ = (id) => document.getElementById(id);
let range = 'recent'; // recent | all
let lineChart = null;
let donutChart = null;

export function isJournalVisible() {
  return state.app.mode === 'timeline' && document.visibilityState === 'visible';
}

function setStatus(text) {
  const el = $('journal-status');
  if (el) el.textContent = text;
}

function cssVar(name, fallback) {
  return getComputedStyle(document.body).getPropertyValue(name).trim() || fallback;
}
function withAlpha(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// 보기 범위의 줄을 점으로: 줄이 많으면 구간 평균으로 줄이고(값이 모두 null이면 null), 시간 간격이 비면 null을 끼워 선을 끊는다
function buildSeries(rows, key) {
  const step = Math.max(1, Math.ceil(rows.length / MAX_CHART_POINTS));
  const out = [];
  let prevT = null;
  for (let i = 0; i < rows.length; i += step) {
    const chunk = rows.slice(i, i + step);
    const t = chunk[0].t;
    if (prevT !== null && t - prevT > step * 2) out.push({ x: prevT + 1, y: null });
    const vals = chunk.map((r) => r[key]).filter((x) => typeof x === 'number');
    out.push({ x: t, y: vals.length ? meanOf(vals) : null });
    prevT = chunk[chunk.length - 1].t;
  }
  return out;
}

// 날씨 띠: 표정 값이 있는 줄 중 같은 날씨가 이어지는 구간
function buildBands(rows) {
  const bands = [];
  let cur = null;
  for (const r of rows) {
    if (r.valence === null) { cur = null; continue; }
    if (cur && cur.weather === r.weather && r.t - cur.to <= 2) cur.to = r.t;
    else { cur = { weather: r.weather, from: r.t, to: r.t }; bands.push(cur); }
  }
  return bands;
}
function buildDemoSpans(rows) {
  const spans = [];
  let cur = null;
  for (const r of rows) {
    if (!r.demo) { cur = null; continue; }
    if (cur) cur.to = r.t; else { cur = { from: r.t, to: r.t }; spans.push(cur); }
  }
  return spans;
}

// 차트 위 그림: 뒤에는 날씨 띠·데모 구간, 앞에는 이벤트 세로 점선과 아이콘
const journalPlugin = {
  id: 'mwJournal',
  beforeDatasetsDraw(chart) {
    const extra = chart.$mw;
    if (!extra) return;
    const { ctx, chartArea: area, scales: { x } } = chart;
    ctx.save();
    ctx.beginPath();
    ctx.rect(area.left, area.top, area.width, area.height);
    ctx.clip();
    for (const b of extra.bands) {
      const x0 = x.getPixelForValue(b.from - 0.5);
      const x1 = x.getPixelForValue(b.to + 0.5);
      ctx.fillStyle = withAlpha(WEATHER_COLORS[b.weather] || WEATHER_COLORS.fog, BAND_ALPHA);
      ctx.fillRect(x0, area.top, x1 - x0, area.height);
    }
    for (const d of extra.demoSpans) {
      const x0 = Math.max(area.left, x.getPixelForValue(d.from - 0.5));
      const x1 = Math.min(area.right, x.getPixelForValue(d.to + 0.5));
      if (x1 <= x0) continue;
      ctx.fillStyle = withAlpha('#7a5cc4', 0.55);
      ctx.fillRect(x0, area.bottom - 4, x1 - x0, 4);
      ctx.fillStyle = extra.ink;
      ctx.font = '600 11px "Noto Sans KR", sans-serif';
      ctx.textBaseline = 'bottom';
      ctx.fillText('데모', x0 + 4, area.bottom - 6);
    }
    ctx.restore();
  },
  afterDatasetsDraw(chart) {
    const extra = chart.$mw;
    if (!extra) return;
    const { ctx, chartArea: area, scales: { x, y } } = chart;
    ctx.save();
    for (const { ev, lane } of extra.events) {
      const px = x.getPixelForValue(ev.t);
      if (px < area.left || px > area.right) continue;
      const iconY = y.getPixelForValue(ICON_TOP_V - lane * LANE_STEP_V);
      ctx.strokeStyle = withAlpha('#5a6b80', 0.7);
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, iconY + 9);
      ctx.lineTo(px, area.bottom);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '15px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(iconOf(ev), px, iconY);
    }
    ctx.restore();
  },
};

function eventLines(ev) {
  const lines = [`${iconOf(ev) || ''} ${nameOf(ev)}${ev.demo ? ' (데모)' : ''} · ${fmtTimeOfDay(ev.ts)}`];
  const d = ev.data;
  if (ev.type === EVENT.INCONGRUENCE) lines.push(`유형: ${INCONGRUENCE_NAMES[d.type] || d.type || '—'}`);
  if (ev.type === EVENT.CHAT) lines.push(`글 감정: ${d.textEmotion ?? '—'} (V ${fmtSigned(d.textV)})`);
  if (ev.type === EVENT.CONFUSION) lines.push(`표정 신호일 뿐 이해도가 아니에요 · 최근 5분 ${d.count5m ?? '—'}회`);
  if (ev.type === EVENT.POMODORO) lines.push(...pomodoroDetail(d).split('; '));
  if (ev.type === EVENT.INTERVENTION) lines.push(...interventionDetail(d));
  if (ev.type === EVENT.TOOL) {
    lines.push(`${d.name ?? '도구'} ${d.phase === 'start' ? '시작' : '종료'}${d.completed === false ? ' (중간에 그만둠)' : ''}`);
    if (d.words?.length) lines.push(`고른 감정: ${d.words.join(', ')}`);
    if (d.detail) lines.push(String(d.detail));
  }
  lines.push(`날씨: ${WEATHER_NAMES[ev.weather] ?? '—'}`);
  lines.push(`표정 V ${fmtSigned(ev.v)} · A ${fmtSigned(ev.a)}`);
  return lines;
}
// 마커 하나에 마우스를 올리면, 같은 자리에 겹친 이벤트(group)를 모두 보여 준다
function eventTooltip(point) {
  const out = [];
  point.group.forEach((ev, i) => {
    if (i > 0) out.push('');
    out.push(...eventLines(ev));
  });
  return out;
}

function ensureCharts() {
  if (lineChart || !window.Chart) return !!lineChart;
  const Chart = window.Chart;
  lineChart = new Chart($('journal-line'), {
    type: 'line',
    data: {
      datasets: [
        { label: '쾌(V)', data: [], borderColor: V_COLOR, backgroundColor: V_COLOR, borderWidth: 2, pointRadius: 0, pointHoverRadius: 3, tension: 0.35, spanGaps: false },
        { label: '각성(A)', data: [], borderColor: A_COLOR, backgroundColor: A_COLOR, borderWidth: 2, pointRadius: 0, pointHoverRadius: 3, tension: 0.35, spanGaps: false },
        { label: '이벤트', data: [], showLine: false, pointRadius: 10, pointHoverRadius: 11, pointBackgroundColor: 'rgba(0,0,0,0)', pointBorderColor: 'rgba(0,0,0,0)', pointHoverBackgroundColor: 'rgba(120,130,150,0.18)' },
        // 9-3: 위험 점수(0~100, 오른쪽 축). 실제 신호와 시뮬레이션은 선을 나눈다
        { label: '위험 점수(추정, 오른쪽 축)', data: [], yAxisID: 'y2', borderColor: RISK_COLOR, backgroundColor: RISK_COLOR, borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 3, tension: 0.25, spanGaps: false },
        { label: '위험 점수 시뮬레이션', data: [], yAxisID: 'y2', borderColor: RISK_COLOR, backgroundColor: RISK_COLOR, borderWidth: 1.5, borderDash: [5, 4], pointRadius: 0, pointHoverRadius: 3, tension: 0, spanGaps: false },
      ],
    },
    options: {
      animation: false,
      responsive: true,
      maintainAspectRatio: false,
      parsing: true,
      normalized: true,
      interaction: { mode: 'nearest', intersect: false, axis: 'xy' },
      scales: {
        x: { type: 'linear', ticks: { maxTicksLimit: 7, callback: (v) => { const ts = tsAtT(v); return ts ? fmtTimeOfDay(ts) : fmtClock(v); } }, grid: { display: false } },
        y: {
          min: -1, max: 1,
          ticks: { stepSize: 0.5 },
          grid: {
            color: (c) => (c.tick.value === 0 ? 'rgba(90,107,128,0.75)' : 'rgba(90,107,128,0.15)'),
            lineWidth: (c) => (c.tick.value === 0 ? 2 : 1),
          },
        },
        y2: { position: 'right', min: 0, max: 100, display: 'auto', ticks: { stepSize: 25 }, grid: { display: false }, title: { display: true, text: '위험 점수' } },
      },
      plugins: {
        legend: { labels: { filter: (item) => item.datasetIndex !== 2 && !(item.datasetIndex === 4 && !lineChart?.$hasSim), usePointStyle: true, pointStyle: 'line' } },
        tooltip: {
          callbacks: {
            title: (items) => {
              if (!items.length) return '';
              const it = items[0];
              const isEvent = it.datasetIndex === 2;
              const t = isEvent ? it.raw.ev.t : it.parsed.x;
              const ts = isEvent ? it.raw.ev.ts : tsAtT(t);
              return `${ts ? fmtTimeOfDay(ts) : '—'} (경과 ${fmtClock(t)})`;
            },
            label: (c) => (c.datasetIndex === 2 ? eventTooltip(c.raw)
              : c.datasetIndex >= 3 ? `${c.dataset.label} ${Math.round(c.parsed.y)}` : `${c.dataset.label} ${fmtSigned(c.parsed.y)}`),
          },
        },
      },
    },
    plugins: [journalPlugin],
  });
  donutChart = new Chart($('journal-donut'), {
    type: 'doughnut',
    data: {
      labels: WEATHER_ORDER.map((w) => WEATHER_NAMES[w]),
      datasets: [{ data: WEATHER_ORDER.map(() => 0), backgroundColor: WEATHER_ORDER.map((w) => WEATHER_COLORS[w]), borderWidth: 1 }],
    },
    options: {
      animation: false,
      responsive: true,
      maintainAspectRatio: false,
      cutout: '58%',
      plugins: {
        legend: { position: 'bottom', labels: { boxWidth: 12 } },
        tooltip: { callbacks: { label: (c) => ` ${c.label} ${c.parsed}% (${fmtDuration(donutChart.$secs?.[c.dataIndex] ?? 0)})` } },
      },
    },
  });
  return true;
}

function styleRiskAxis(chart, color) {
  const y2 = chart.options.scales.y2;
  y2.ticks.color = color;
  y2.title.color = color;
}

function updateCharts(rows, viewEvents, summary) {
  if (!ensureCharts()) {
    $('journal-chart-error').hidden = false;
    $('journal-chart-error').textContent = CHART_JS_MISSING;
    return;
  }
  $('journal-chart-error').hidden = true;
  const ink = cssVar('--ink', '#17263a');
  const inkSoft = cssVar('--ink-soft', '#3b4b61');

  const last = log.length ? log[log.length - 1].t : 0;
  const xMin = range === 'recent' ? Math.max(rows.length ? rows[0].t : 0, last - RECENT_RANGE_S) : (rows.length ? rows[0].t : 0);
  const xMax = Math.max(xMin + 10, last);
  const marks = viewEvents.filter((e) => iconOf(e));

  // 가까운 이벤트끼리 겹치지 않게 줄(lane)을 나눈다: 1초 안에 같이 기록되는 대화·불일치가 대표적
  const areaW = Math.max(200, (lineChart.chartArea ? lineChart.chartArea.width : (lineChart.width || 0) - 60));
  const gapSec = ((xMax - xMin) * ICON_GAP_PX) / areaW;
  const sorted = marks.slice().sort((p, q) => p.t - q.t || p.id - q.id);
  const laneLast = [];
  const placed = sorted.map((ev) => {
    let lane = laneLast.findIndex((lastT) => ev.t - lastT >= gapSec);
    if (lane === -1) lane = laneLast.length < MAX_LANES ? laneLast.length : MAX_LANES - 1;
    laneLast[lane] = ev.t;
    return { ev, lane, group: sorted.filter((o) => Math.abs(o.t - ev.t) < gapSec || o === ev) };
  });

  lineChart.$mw = { bands: buildBands(rows), demoSpans: buildDemoSpans(rows), events: placed, ink };
  lineChart.data.datasets[0].data = buildSeries(rows, 'valence');
  lineChart.data.datasets[1].data = buildSeries(rows, 'arousal');
  lineChart.data.datasets[2].data = placed.map(({ ev, lane, group }) => ({ x: ev.t, y: ICON_TOP_V - lane * LANE_STEP_V, ev, group }));
  const showRisk = $('journal-risk')?.checked ?? true; // "위험 점수 선 보기" 토글
  const hasSim = rows.some((r) => typeof r.riskSim === 'number');
  lineChart.$hasSim = hasSim;
  lineChart.data.datasets[3].data = buildSeries(rows, 'riskScore');
  lineChart.data.datasets[4].data = hasSim ? buildSeries(rows, 'riskSim') : [];
  lineChart.data.datasets[3].hidden = !showRisk;
  lineChart.data.datasets[4].hidden = !showRisk || !hasSim;
  styleRiskAxis(lineChart, inkSoft);
  const o = lineChart.options;
  o.color = ink;
  o.scales.x.min = xMin;
  o.scales.x.max = xMax;
  o.scales.x.ticks.color = inkSoft;
  o.scales.y.ticks.color = inkSoft;
  lineChart.update('none');

  const total = summary.totalValid;
  donutChart.$secs = WEATHER_ORDER.map((w) => summary.sec[w]);
  donutChart.data.datasets[0].data = WEATHER_ORDER.map((w) => (total ? Math.round((summary.sec[w] / total) * 1000) / 10 : 0));
  donutChart.options.color = ink;
  donutChart.update('none');
  $('journal-donut-empty').hidden = total > 0;
}

function renderSummary(s) {
  $('sum-span').textContent = s.span ? fmtDuration(s.span) : '—';
  $('sum-span-note').textContent = s.startTs ? `시작 ${fmtDateTime(s.startTs)}\n종료 ${fmtDateTime(s.endTs)}` : '아직 기록이 없어요.';
  $('sum-va').textContent = s.avgV === null ? '—' : `쾌 ${fmtSigned(s.avgV)} · 각성 ${fmtSigned(s.avgA)}`;
  $('sum-va-note').textContent = s.totalValid ? `표정이 기록된 ${fmtDuration(s.totalValid)} 동안의 평균이에요.` : '표정 기록이 아직 없어요.';
  $('sum-weather').textContent = s.topWeather ? WEATHER_NAMES[s.topWeather] : '—';
  $('sum-weather-note').textContent = s.topWeather
    ? `${fmtDuration(s.sec[s.topWeather])} 동안 이 날씨였어요 (${Math.round((s.sec[s.topWeather] / s.totalValid) * 100)}%).`
    : '표정이 기록되면 보여요.';
  $('sum-trend').textContent = s.trend.delta === null ? '—' : fmtSigned(s.trend.delta);
  $('sum-trend-note').textContent = s.trend.text;
  $('sum-incong').textContent = `${s.incongruences}번`;
  $('sum-incong-note').textContent = s.incongruences ? '말과 표정이 다르게 보인 순간이 있었어요.' : '말과 표정이 다르게 보인 순간은 없었어요.';
  $('journal-demo-badge').hidden = !s.hasDemo;
}

function reactionName(ev) {
  if (ev.type === EVENT.REPLY) return `${EVENT_ICONS.chat} 구름이 대화`;
  if (ev.type === EVENT.INTERVENTION) {
    return `${INTERVENTION_ICON} 구름이 개입 · ${ev.data.stage}단계 ${STAGE_NAMES[ev.data.stage] ?? ''}${ev.data.sim ? ' (시뮬레이션)' : ''}`;
  }
  return `${EVENT_ICONS.tool} ${ev.data.name ?? '이름 없음'}${ev.data.completed === false ? ' (중간에 그만둠)' : ''}`;
}

function renderEffects() {
  const body = $('effect-body');
  const list = events.filter((e) => e.loop).slice().reverse();
  $('effect-empty').hidden = list.length > 0;
  const rows = list.map((ev) => {
    const tr = document.createElement('tr');
    const L = ev.loop;
    const verdict = L.status === 'ok' ? loopVerdict(L.delta) : null;
    const cells = [
      fmtClock(ev.t),
      reactionName(ev) + (ev.demo ? ' (데모)' : ''),
      fmtSigned(L.before),
      fmtSigned(L.after),
      L.status === 'ok' ? fmtSigned(L.delta) : L.status === 'pending' ? '측정 중…' : '측정 불가',
      L.status === 'ok' ? VERDICT_TEXT[verdict] : L.status === 'pending' ? `${LOOP_WINDOW_S}초 뒤에 채워져요` : '표정 정보가 부족해요',
    ];
    cells.forEach((text, i) => {
      const td = document.createElement('td');
      td.textContent = text;
      if (i === 1 && ev.type === EVENT.REPLY) td.title = `페르소나: ${PERSONAS[ev.data.persona]?.name ?? '알 수 없음'}`;
      if (i === 1 && ev.type === EVENT.INTERVENTION) td.title = interventionDetail(ev.data).join(' · ');
      if (i === 5 && verdict) td.className = `effect-${verdict}`;
      tr.append(td);
    });
    if (ev.demo) tr.className = 'is-demo';
    return tr;
  });
  body.replaceChildren(...rows);
}

export function renderJournal() {
  if (!$('mode-timeline')) return;
  const last = log.length ? log[log.length - 1].t : 0;
  const from = range === 'recent' ? last - RECENT_RANGE_S : -Infinity;
  const rows = log.filter((r) => r.t >= from);
  const viewEvents = events.filter((e) => e.t >= from);
  const summary = summarize();
  renderSummary(summary);
  const cnt = (type) => viewEvents.filter((e) => e.type === type).length;
  $('journal-legend').textContent = `${EVENT_ICONS.incongruence} ${cnt(EVENT.INCONGRUENCE)} · ${EVENT_ICONS.chat} ${cnt(EVENT.CHAT)} · ${EVENT_ICONS.tool} ${cnt(EVENT.TOOL)} · ${EVENT_ICONS.confusion} ${cnt(EVENT.CONFUSION)} · 🍅 ${viewEvents.filter((e) => e.type === EVENT.POMODORO && e.data.action === 'start').length} · ${INTERVENTION_ICON} ${viewEvents.filter((e) => e.type === EVENT.INTERVENTION && e.data.action === 'show').length} · 배경색 = 날씨`;
  updateCharts(rows, viewEvents, summary);
  renderEffects();
  document.querySelectorAll('#journal-range [data-range]').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.range === range));
  });
}

// ui.js의 setMode()가 마음 일지 탭을 열 때 부른다 (패널이 보인 뒤라 차트 크기가 맞게 잡힌다)
export function showJournal() {
  renderJournal();
}

// 동의 철회 등에서: 기록을 모두 지우고 화면을 새로 그린다 (확인 창은 부르는 쪽에서 이미 띄웠다)
export function resetJournal(message) {
  clearLog();
  setStatus(message);
  renderJournal();
}

export function initTimeline() {
  if (logTimer) return;
  recordTick();
  logTimer = setInterval(recordTick, LOG_INTERVAL_MS);
  setInterval(() => { if (isJournalVisible()) renderJournal(); }, VIEW_REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (isJournalVisible()) renderJournal(); });

  $('journal-range')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-range]');
    if (!btn) return;
    range = btn.dataset.range;
    renderJournal();
  });
  $('journal-risk')?.addEventListener('change', renderJournal);
  $('journal-export')?.addEventListener('click', exportCsv);
  $('journal-clear')?.addEventListener('click', () => {
    if (!window.confirm('마음 일지 기록을 모두 지울까요? 지운 기록은 되돌릴 수 없어요.')) return;
    clearLog();
    setStatus('기록을 모두 지웠어요. 지금부터 새로 기록해요.');
    renderJournal();
  });
  $('journal-demo')?.addEventListener('click', fillDemo);
}

// 개발·테스트용 읽기 (콘솔에서 확인할 때)
export function getLog() { return log; }
export function getEvents() { return events; }
