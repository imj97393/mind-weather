// 위험 점수 계산과 구름이 개입 실행 (9-3단계). 계산 규칙은 risk.js(순수 함수), 화면은 riskview.js.
// 1초마다 마음 일지의 최근 5분 숫자(로그 줄·이벤트 수)로 점수를 내고, 개입할지 정해 state.risk에 쓴다.
// 영상·이미지·좌표는 다루지 않는다. 점수와 개입은 이 브라우저 안에서만 계산하고 외부(Gemini 포함)로 보내지 않는다.
// 위기 안내(109)는 crisis.js가 글로만 판단한다. 점수가 높아도 위기 안내를 띄우지 않는다(서로 섞지 않음).
import { state } from './state.js';
import { computeRisk, InterventionPolicy, faceForIntervention, FACE_SHOW_MS, BUBBLE_SHOW_MS, RISK_WINDOW_S } from './risk.js';
import { getLog, getEvents, recordEvent, EVENT } from './timeline.js';
import { labelCooldownOk, markLabelSuggested } from './persona.js';
import { getFocusSim } from './focus.js';

/* ==================== 설정 상수 ==================== */
const TICK_MS = 1000;
const OFF_KEY = 'mw_intervention_off'; // "구름이 개입 끄기" 기억(값 '1'만 저장)
/* =================================================== */

const policy = new InterventionPolicy();
const listeners = [];
let timer = 0;

export function onRiskChange(fn) { listeners.push(fn); }
const notify = () => listeners.forEach((fn) => fn());

// 실제 신호 점수. 개발용 시뮬레이션(감정·집중)이 켜져 있으면 가짜 값이 섞이므로 보류한다
function realRisk() {
  if (state.app.cameraOn && (getFocusSim() || state.app.simulate)) {
    return { status: 'hold', score: null, faceRatio: null, parts: null, cause: null, reason: '판단 보류 — 감정·집중 시뮬레이션이 켜져 있어 실제 점수는 계산하지 않아요' };
  }
  const rows = getLog().filter((r) => !r.demo);
  const nowT = rows.length ? rows[rows.length - 1].t : 0;
  const since = Date.now() - RISK_WINDOW_S * 1000;
  const fromCamera = state.focus.source === 'camera';
  return computeRisk({
    rows: rows.slice(-(RISK_WINDOW_S + 5)),
    nowT,
    cameraOn: state.app.cameraOn,
    awayCount: fromCamera ? state.focus.awayCount5m : 0,
    confusionCount: fromCamera ? state.focus.confusion?.count5m ?? 0 : 0,
    incongruenceCount: getEvents().filter((e) => !e.demo && e.type === EVENT.INCONGRUENCE && e.ts > since).length,
  });
}

function tick() {
  const now = Date.now();
  const r = realRisk();
  Object.assign(state.risk, { status: r.status, score: r.score, parts: r.parts, cause: r.cause, reason: r.reason, faceRatio: r.faceRatio });
  state.emotion.riskScore = r.status === 'ok' ? r.score : null; // 1초 로그의 위험점수 열(실제 신호만)

  if (state.risk.face && now >= state.risk.face.until) state.risk.face = null;
  if (state.risk.bubble && now >= state.risk.bubble.until) state.risk.bubble = null; // 시간이 지나 접힘(닫기로 세지 않음)

  const sim = state.risk.sim;
  const src = sim ? { status: 'ok', score: sim.score, cause: sim.cause } : r;
  const mode = state.app.mode;
  const d = policy.decide({
    now,
    status: src.status,
    score: src.score,
    cause: src.cause,
    enabled: !state.app.interventionOff,
    onBreak: state.app.onBreak,
    visible: (mode === 'focus' || mode === 'weather') && document.visibilityState === 'visible', // 구름이가 보이는 탭에서만
    present: sim ? true : state.focus.state !== 'away', // 자리에 없을 때 말풍선을 띄우지 않는다
    labelCooldownOk: labelCooldownOk(now),
  });
  state.risk.lastBlock = policy.lastBlock ?? null;
  if (d) apply(d, !!sim, now);
  notify();
}

function apply(d, sim, now) {
  if (d.kind === 'suggest') markLabelSuggested(now); // 대화 속 감정 사전 제안과 3분 쿨다운 공유
  const ev = recordEvent(EVENT.INTERVENTION, {
    action: 'show', stage: d.stage, kind: d.kind, tone: d.tone, cause: d.cause, score: d.score, sim, message: d.message,
  });
  state.risk.face = { expression: faceForIntervention(d), stage: d.stage, until: now + FACE_SHOW_MS };
  state.risk.bubble = d.message
    ? { stage: d.stage, kind: d.kind, tone: d.tone, message: d.message, until: now + BUBBLE_SHOW_MS, eventId: ev?.id ?? null, sim }
    : null;
}

/* ---------- 화면(riskview.js)에서 부르는 것 ---------- */
// 말풍선 × : 이 세션에서 같은 단계를 15분 쉰다
export function dismissBubble() {
  const b = state.risk.bubble;
  if (!b) return;
  policy.dismiss(b.stage, Date.now());
  recordEvent(EVENT.INTERVENTION, { action: 'dismiss', stage: b.stage, kind: b.kind, sim: b.sim });
  state.risk.bubble = null;
  state.risk.face = null;
  notify();
}

// 3단계 "감정 사전 열기"를 눌렀을 때 (탭 이동은 부르는 쪽이 한다)
export function acceptSuggestion() {
  const b = state.risk.bubble;
  if (!b) return;
  recordEvent(EVENT.INTERVENTION, { action: 'open', stage: b.stage, kind: b.kind, sim: b.sim });
  state.risk.bubble = null;
  notify();
}

export function setInterventionOff(off) {
  state.app.interventionOff = !!off;
  try { if (off) localStorage.setItem(OFF_KEY, '1'); else localStorage.removeItem(OFF_KEY); } catch { /* 저장이 막혀도 이번 탭에서는 적용 */ }
  if (off) { state.risk.bubble = null; state.risk.face = null; }
  notify();
}

// 뽀모도로 집중 시간이 시작될 때(focusview.js): 말풍선 횟수·닫기 쉬기를 새로
export function startInterventionSession(id) { policy.startSession(id); }

/* ---------- 개발용 시뮬레이션 ---------- */
export function setRiskSim(score, cause = 'drowsy') {
  state.risk.sim = typeof score === 'number' ? { score, cause } : null;
  tick();
}
export function resetInterventionLimits() {
  const id = policy.sessionId;
  Object.assign(policy, new InterventionPolicy());
  policy.startSession(id);
  state.risk.bubble = null;
  state.risk.face = null;
  notify();
}
export function getPolicy() { return policy; } // 콘솔·개발용 패널 확인용

export function initIntervention() {
  if (timer) return;
  try { state.app.interventionOff = localStorage.getItem(OFF_KEY) === '1'; } catch { state.app.interventionOff = false; }
  tick();
  timer = setInterval(tick, TICK_MS);
}
