// 감정 사전 (PLAN 5.1, 8단계 · 8단계 보정에서 "마음 이름 붙이기"와 "감정 단어 둘러보기"를 한 화면으로 합침)
// 한 화면: 검색·사분면 필터 → 단어 카드(누르면 선택, 최대 6개) → 오른쪽 작은 마음 지도(◇ 단어, ◆ 평균, ● 표정)와 선택 트레이
//   → [이 감정들로 마음 이름 붙이기 →] → ② 상황 떠올리기 → ③ 생각과 감정 연결 → 구름이 정리 카드 (① 감정 고르기는 사전에서 한 것으로 본다)
// 아이디어 출처: "감정에 이름을 붙이면 거리 두기에 도움이 된다"는 생각과 3단계 흐름만 참고했다. 단어 36개·정의는 사용자가 직접 썼고, 36개는 AI 초안을 사용자가 검토해 통과시켰다(72개 모두 reviewed: true).
// 개인정보: 사용자가 쓴 글(상황·생각)은 이 모듈의 변수에만 있고 어디에도 저장하지 않는다. 닫으면 지운다(입력칸·숨은 정리 영역까지).
//   저장은 사용자가 "복사"를 눌러 클립보드로 옮길 때뿐이다. 마음 일지에는 고른 감정 이름만 남긴다(글은 제외).
//   AI(Gemini)에는 "구름이에게 정리 받기"를 눌렀을 때만 상황·생각 글과 감정 이름을 보낸다. 표정 영상·좌표는 보내지 않는다.
import { state } from './state.js';
import { EMOTION_WORDS, WORDS_BY_NAME, QUADRANTS } from './emotionwords.js';
import { snapshotFace } from './textemotion.js';
import { recordEvent, EVENT, loopVerdict } from './timeline.js';
import { requestGeminiOnce, isOfflineForced, isSaveMode, loadApiKey, isBudgetLow, budgetSummary } from './chat.js';
import { hasCrisisSignal, CRISIS_MESSAGE } from './crisis.js';

/* ==================== 설정 상수 ==================== */
export const TOOL_NAME = '마음 이름 붙이기';
export const MAX_WORDS = 6;
const SUMMARY_TIMEOUT_MS = 20000;  // Gemini 요약 대기 20초 (chat.js의 메시지 예산과 같음: 첫 시도 12초 + 두 번째 8초)
const TEXT_MAX = 300;              // 상황·생각 글 최대 글자 수
const FACE_TYPE_V = 0.3;           // 표정이 밝음/잔잔함/무거움인지 나누는 문턱 (불일치 유형 INCONGRUENCE_TYPE_V와 같은 값)
const AROUSAL_GAP = 0.5;           // 고른 감정과 표정의 각성 차이가 이만큼이면 한 줄 덧붙임
const DELTA_POLL_MS = 1000;
// AI 답에 이런 말이 있으면 쓰지 않고 템플릿으로 바꾼다 (진단·판정 금지)
const DIAGNOSIS_RE = /진단|우울증|공황장애|장애|질환|증후군|치료가\s*필요|정신과|병원에|약을\s*먹|틀림없/;
/* ================================================== */

const VERDICT_TEXT = { up: '올랐어요', same: '비슷해요', down: '내렸어요' };
const QUAD_BY_KEY = Object.fromEntries(QUADRANTS.map((q) => [q.key, q]));

// 템플릿 정리 (AI 없이, 실패·키 없음·오프라인 강제일 때). 고른 감정의 평균 사분면에 따라 고른다
const TEMPLATE_WARM = {
  storm: '마음이 바쁘게 움직였던 순간이었네요. 그 마음에 이름을 붙인 것만으로도 한 걸음 떨어져서 볼 수 있어요.',
  rain: '마음이 무겁게 가라앉았던 순간이었네요. 그 마음을 알아봐 준 것만으로도 충분히 잘하셨어요.',
  breeze: '편안한 마음을 알아차리셨네요. 이 느낌을 기억해 두면 힘들 때 돌아올 곳이 될 수 있어요.',
  sunny: '좋은 마음이 환하게 켜진 순간이었네요. 그 기분에 이름을 붙여 두면 더 오래 기억할 수 있어요.',
  mixed: '여러 마음이 함께 있었네요. 한 가지로 정리되지 않아도 괜찮아요.',
};
const TEMPLATE_STEP = {
  storm: '4초 들이쉬고, 7초 멈추고, 8초 내쉬는 호흡을 한 번 해 볼까요?',
  rain: '물 한 잔 마시고 어깨를 한 번 쭉 펴 볼까요?',
  breeze: '창문을 열고 1분만 바람을 쐬어 볼까요?',
  sunny: '3분만 가볍게 걸으면서 이 기분을 느껴 볼까요?',
  mixed: '물 한 잔 마시면서 잠깐 숨을 골라 볼까요?',
};

/* ---------- 흐름 상태 (메모리에만) ---------- */
function newFlow() {
  return {
    step: 1,           // 1 사전에서 감정 고르기, 2 상황, 3 생각, 4 정리 카드
    started: false,    // [이 감정들로 마음 이름 붙이기 →]를 눌러 도구를 시작했는지 (마음 일지 시작 기록)
    words: [],         // 고른 단어 이름 (최대 6개, 고른 순서)
    situation: '',
    thought: '',
    linked: [],        // ③에서 "생각과 가장 이어지는" 감정
    face: null,        // 시작 직전 3초 표정 평균 { v, a } 또는 null (시작 전에는 지금 표정을 계속 보여 준다)
    faceWhy: '',       // 표정이 없을 때 이유
    startEv: null,
    endEv: null,
    result: null,      // { kind: 'ai'|'template'|'crisis', summary, warmLine, smallStep, note }
    busy: false,
  };
}
let flow = newFlow();
let deltaTimer = 0;
let notice = '';       // 트레이의 "6개까지" 같은 안내

const $ = (id) => document.getElementById(id);
const clip = (s, n = 80) => (s.length > n ? `${s.slice(0, n)}…` : s);
const fmtSigned = (x) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(2)}`;

/* ---------- 계산 ---------- */
export function averageVA(names) {
  const list = names.map((n) => WORDS_BY_NAME[n]).filter(Boolean);
  if (!list.length) return null;
  return {
    v: list.reduce((s, w) => s + w.valence, 0) / list.length,
    a: list.reduce((s, w) => s + w.arousal, 0) / list.length,
  };
}

// 고른 감정이 어느 쪽인지: 쾌·불쾌가 섞이면 mixed, 아니면 평균 위치의 사분면
export function dominantQuadrant(names) {
  const list = names.map((n) => WORDS_BY_NAME[n]).filter(Boolean);
  if (!list.length) return null;
  if (list.some((w) => w.valence < 0) && list.some((w) => w.valence > 0)) return 'mixed';
  const avg = averageVA(names);
  if (avg.v >= 0) return avg.a >= 0 ? 'sunny' : 'breeze';
  return avg.a >= 0 ? 'storm' : 'rain';
}

// 고른 감정(◆)과 시작 직전 표정(●)의 차이를 한 줄로. 진단 금지, 가능성으로만 말한다.
export function describeGap(names, face) {
  const avg = averageVA(names);
  if (!avg) return '감정을 고르면 여기에서 표정과 나란히 보여 드려요.';
  if (!face) return '시작할 때 표정 정보가 없어서(카메라 꺼짐·얼굴 없음) 고른 감정의 위치만 보여요.';
  const q = dominantQuadrant(names);
  const fv = face.v;
  const faceDesc = fv >= FACE_TYPE_V ? '밝은 편' : fv <= -FACE_TYPE_V ? '무거운 편' : '잔잔한 편';
  const sameSide = (avg.v < 0 && fv <= -FACE_TYPE_V) || (avg.v > 0 && fv >= FACE_TYPE_V);
  let line;
  if (q === 'mixed') line = `쾌와 불쾌가 섞인 감정을 골랐고, 표정은 ${faceDesc}이었어요. 마음이 한쪽으로만 정리되지 않을 때도 있어요.`;
  else if (sameSide) line = `고른 감정과 표정이 비슷한 쪽(${avg.v < 0 ? '불쾌' : '쾌'})에 있었어요.`;
  else if (avg.v < 0 && fv >= FACE_TYPE_V) line = '고른 감정은 불쾌 쪽인데 표정은 밝은 편이었어요. 겉으로 보이는 것과 속마음이 다를 수 있어요.';
  else if (avg.v < 0) line = '고른 감정은 불쾌 쪽인데 표정은 잔잔했어요. 표정에 잘 안 드러나는 마음일 수 있어요.';
  else if (fv <= -FACE_TYPE_V) line = '고른 감정은 쾌 쪽인데 표정은 무거운 편이었어요. 마음보다 몸이 먼저 지쳤을 수도 있어요.';
  else line = '고른 감정은 쾌 쪽인데 표정은 잔잔했어요. 차분하게 느끼는 좋은 마음일 수 있어요.';
  const da = avg.a - face.a;
  if (q !== 'mixed' && Math.abs(da) >= AROUSAL_GAP) {
    line += da > 0 ? ' 고른 감정이 표정보다 더 들뜬(각성이 높은) 쪽이에요.' : ' 고른 감정이 표정보다 더 가라앉은(각성이 낮은) 쪽이에요.';
  }
  const dist = Math.hypot(avg.v - face.v, avg.a - face.a);
  return `${line} (두 위치의 거리 ${dist.toFixed(2)})`;
}

export function templateSummary(f) {
  const q = dominantQuadrant(f.words) ?? 'mixed';
  const parts = [
    `상황: ${f.situation ? clip(f.situation) : '(적지 않음)'}`,
    `생각: ${f.thought ? clip(f.thought) : '(적지 않음)'}`,
    `감정: ${f.words.join(', ')}`,
  ];
  let summary = parts.join(' → ');
  if (f.linked.length) summary += ` — 그 생각과 가장 이어진 감정은 "${f.linked.join(', ')}"이었어요.`;
  return { summary, warmLine: TEMPLATE_WARM[q], smallStep: TEMPLATE_STEP[q] };
}

/* ---------- Gemini 요약 (JSON {summary, warmLine, smallStep}, 대기 10초) ---------- */
export const SUMMARY_PROMPT = [
  '[역할] 너는 시험기간 대학생의 공부 메이트 "구름이"다. 전문 상담가가 아니다.',
  '사용자가 방금 "마음 이름 붙이기"를 마쳤다: 감정 단어를 고르고, 그때의 상황과 생각을 적었다.',
  '[할 일] 아래 JSON 하나만 출력한다. 다른 글, 마크다운, 코드 블록은 쓰지 않는다.',
  '{"summary": "...", "warmLine": "...", "smallStep": "..."}',
  '- summary: "상황 → 생각 → 감정" 흐름을 한두 문장(80자 안팎)으로 정리한다. 사용자의 말과 고른 감정 이름을 그대로 살리고, 새로운 사실을 덧붙이지 않는다.',
  '- warmLine: 따뜻한 한 줄(40자 안팎). 감정에 이름을 붙여 본 것을 알아봐 준다.',
  '- smallStep: 지금 바로 할 수 있는 아주 작은 행동 하나(30자 안팎). 예: 물 한 잔 마시기, 3분 산책, 4-7-8 호흡 한 번, 어깨 스트레칭, 창문 열고 바람 쐬기.',
  '[규칙]',
  '1. 존댓말(해요체)만 쓴다.',
  '2. 진단·판정·의학적 판단을 하지 않는다. "우울증", "불안 장애", "번아웃이에요", "~가 틀림없어요" 같은 말을 쓰지 않는다.',
  '3. 마음 상태를 단정하지 않고 "~로 보여요", "~일 수 있어요"처럼 가능성으로 말한다.',
  '4. 고른 감정을 바꾸거나 맞다·틀리다 평가하지 않는다. 사용자를 탓하거나 훈계하지 않는다. "~해야 해요" 대신 "~해 볼까요?"를 쓴다.',
  '5. 자해·자살·극단적 표현이 보이면 summary에 공감과 함께 자살예방상담전화 109, 정신건강위기상담전화 1577-0199(24시간) 안내를 넣는다.',
  '6. 목소리, 말투의 억양, 어조, 말하는 속도처럼 이 앱이 받지 않는 정보는 말하지 마. 사용자가 쓴 글의 내용과 표정 신호로만 말해.',
].join('\n');

function parseSummaryJSON(text) {
  const raw = String(text).replace(/```(?:json)?/gi, '').trim();
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]);
    const pick = (k, n) => (typeof o[k] === 'string' && o[k].trim() ? o[k].trim().slice(0, n) : null);
    const out = { summary: pick('summary', 240), warmLine: pick('warmLine', 140), smallStep: pick('smallStep', 120) };
    return out.summary && out.warmLine && out.smallStep ? out : null;
  } catch {
    return null;
  }
}

async function summarizeWithAI(f) {
  const userText = [
    `상황: ${f.situation || '(적지 않음)'}`,
    `생각: ${f.thought || '(적지 않음)'}`,
    `고른 감정: ${f.words.join(', ')}`,
    `생각과 가장 이어진 감정: ${f.linked.length ? f.linked.join(', ') : '(고르지 않음)'}`,
  ].join('\n');
  try {
    const text = await requestGeminiOnce(SUMMARY_PROMPT, userText, { timeoutMs: SUMMARY_TIMEOUT_MS, json: true, label: '마음 이름 붙이기 요약' });
    const parsed = parseSummaryJSON(text);
    if (!parsed) return { ...templateSummary(f), kind: 'template', note: '구름이의 답을 읽지 못해서 AI 없이 정리했어요.' };
    if (DIAGNOSIS_RE.test(`${parsed.summary} ${parsed.warmLine} ${parsed.smallStep}`)) {
      return { ...templateSummary(f), kind: 'template', note: '구름이의 답에 진단처럼 들리는 말이 있어서 AI 없이 정리했어요.' };
    }
    return { ...parsed, kind: 'ai', note: '구름이(Gemini)가 정리했어요.' };
  } catch (err) {
    const why = err?.kind === 'timeout' ? `${SUMMARY_TIMEOUT_MS / 1000}초 안에 답이 없어서` : '구름이와 연결되지 않아서';
    return { ...templateSummary(f), kind: 'template', note: `${why} AI 없이 정리했어요.` };
  }
}

/* ---------- 흐름 제어 ---------- */
// 지금 날씨의 사분면(안개면 null) — 필터 칩의 "지금" 표시와 카드 순서에 쓴다
function currentQuadrant() {
  return QUAD_BY_KEY[state.emotion.weather] ? state.emotion.weather : null;
}

// 화면에 남은 글(입력칸, 숨겨진 정리 영역)까지 지운다. 카드를 닫거나 새로 시작할 때.
function wipeTexts() {
  for (const id of ['label-situation', 'label-thought']) { const el = $(id); if (el) el.value = ''; }
  for (const id of ['label-sum-text', 'label-sum-warm', 'label-sum-step', 'label-sum-words', 'label-mine-situation', 'label-mine-thought', 'label-copy-status', 'label-delta', 'label-sum-source']) {
    const el = $(id);
    if (el) el.textContent = '';
  }
}

// [이 감정들로 마음 이름 붙이기 →]: 처음 누르면 도구 시작(표정 스냅샷 고정 + 마음 일지 시작 기록), 이미 시작했으면 이어서
function startOrContinue() {
  if (!flow.words.length) return;
  if (!flow.started) {
    const snap = snapshotFace(); // 시작 직전 3초 표정 평균 (마음 지도 ●)
    flow.face = snap.available ? { v: snap.faceV, a: snap.faceA } : null;
    flow.faceWhy = snap.available ? '' : (snap.why || '표정 정보 없음');
    flow.started = true;
    // 마음 일지: 도구 시작 (고른 감정 이름만, 글 내용은 넣지 않는다)
    flow.startEv = recordEvent(EVENT.TOOL, { name: TOOL_NAME, phase: 'start', words: [...flow.words] });
  }
  go(2);
}

function endEvent(completed) {
  if (!flow.startEv || flow.endEv) return null;
  flow.endEv = recordEvent(EVENT.TOOL, { name: TOOL_NAME, phase: 'end', words: [...flow.words], completed });
  return flow.endEv;
}

function quit() {
  readInputs(); // 지금 쓰고 있는 글도 "쓴 글"로 본다
  const typed = flow.situation || flow.thought;
  if (flow.started && flow.step <= 3 && typed
    && !window.confirm('그만둘까요? 쓴 글은 저장되지 않고 사라져요.')) return;
  if (flow.started && flow.step <= 3) endEvent(false);
  close();
}

// 닫기·그만두기: 글과 고른 감정을 모두 지우고 사전 화면으로
function close() {
  clearInterval(deltaTimer);
  deltaTimer = 0;
  flow = newFlow();
  wipeTexts();
  notice = '';
  render();
}

function go(step) {
  readInputs();
  flow.step = step;
  notice = '';
  render();
  focusFirst();
}

// 지금 보이는 단계의 입력칸만 읽는다 (다른 단계 칸의 값으로 덮어쓰지 않게)
function readInputs() {
  if (flow.step === 2) flow.situation = ($('label-situation')?.value ?? '').trim().slice(0, TEXT_MAX);
  if (flow.step === 3) flow.thought = ($('label-thought')?.value ?? '').trim().slice(0, TEXT_MAX);
}

function toggleWord(name) {
  const i = flow.words.indexOf(name);
  if (i >= 0) {
    flow.words.splice(i, 1);
    flow.linked = flow.linked.filter((n) => n !== name);
    notice = '';
  } else if (flow.words.length >= MAX_WORDS) {
    notice = `감정은 ${MAX_WORDS}개까지 고를 수 있어요. 다른 감정을 빼고 골라 주세요.`;
  } else {
    flow.words.push(name);
    notice = '';
  }
  syncPressed();
  renderTray();
  renderMap();
}

function toggleLinked(name) {
  readInputs();
  const i = flow.linked.indexOf(name);
  if (i >= 0) flow.linked.splice(i, 1); else flow.linked.push(name);
  render();
}

export async function _finish(useAI) { return finish(useAI); } // 테스트용
async function finish(useAI) {
  readInputs();
  if (flow.busy) return;
  const crisis = hasCrisisSignal(`${flow.situation} ${flow.thought}`);
  endEvent(true);
  flow.step = 4;
  if (crisis) {
    // 위기 표현이 있으면 요약 대신 전문 기관 안내만 (AI에도 보내지 않는다)
    flow.result = { kind: 'crisis', note: '' };
  } else if (!useAI) {
    flow.result = { ...templateSummary(flow), kind: 'template', note: 'AI 없이 정리했어요. 아무것도 전송하지 않았어요.' };
  } else if (isSaveMode()) {
    flow.result = { ...templateSummary(flow), kind: 'template', note: 'AI 호출 절약 모드라 AI 없이 정리했어요. 아무것도 전송하지 않았어요.' };
  } else if (isOfflineForced()) {
    flow.result = { ...templateSummary(flow), kind: 'template', note: '오프라인 강제(개발용)라 AI 없이 정리했어요. 아무것도 전송하지 않았어요.' };
  } else if (!loadApiKey()) {
    flow.result = { ...templateSummary(flow), kind: 'template', note: 'API 키가 없어서 AI 없이 정리했어요. 아무것도 전송하지 않았어요.' };
  } else {
    flow.busy = true;
    flow.result = null;
    render();
    const f = flow;
    const result = await summarizeWithAI(f);
    if (flow !== f) return; // 기다리는 동안 카드를 닫았다
    flow.busy = false;
    flow.result = result;
  }
  render();
  startDeltaWatch();
  $('label-result')?.focus();
}

/* ---------- 전후 쾌(V) 변화: 마음 일지의 10초 전후 Δ를 그대로 읽는다 ---------- */
function faceNow() {
  const em = state.emotion;
  return em.valence !== null && em.source !== null
    && (state.app.simulate || (state.app.cameraOn && state.vision.faceDetected !== false));
}

export function deltaText(ev, faceAvailableNow = true) {
  if (!ev) return '이 활동 전후 쾌(V) 변화: 기록이 없어요.';
  const L = ev.loop;
  if (!L || L.status === 'pending') {
    if (!faceAvailableNow) return '이 활동 전후 쾌(V) 변화: 표정 정보 없음 (카메라가 꺼져 있거나 얼굴이 보이지 않아요)';
    return '이 활동 전후 쾌(V) 변화: 10초 뒤에 계산돼요…';
  }
  if (L.status === 'ok') return `이 활동 전후 쾌(V) 변화: ${fmtSigned(L.delta)} (${VERDICT_TEXT[loopVerdict(L.delta)]})`;
  if (L.nBefore === 0 && L.nAfter === 0) return '이 활동 전후 쾌(V) 변화: 표정 정보 없음';
  return '이 활동 전후 쾌(V) 변화: 측정 불가 (표정 정보가 부족해요)';
}

function startDeltaWatch() {
  clearInterval(deltaTimer);
  const ev = flow.endEv;
  const camAtEnd = faceNow();
  const paint = () => { const el = $('label-delta'); if (el) el.textContent = deltaText(ev, camAtEnd); };
  paint();
  if (!camAtEnd) return; // 카메라가 꺼져 있으면 기다리지 않고 "표정 정보 없음"
  deltaTimer = setInterval(() => {
    paint();
    if (!ev?.loop || ev.loop.status !== 'pending') { clearInterval(deltaTimer); deltaTimer = 0; }
  }, DELTA_POLL_MS);
}

/* ---------- 복사 (저장은 이것뿐) ---------- */
function resultText() {
  const r = flow.result;
  const lines = ['[마음 이름 붙이기]', `고른 감정: ${flow.words.join(', ')}`];
  if (flow.linked.length) lines.push(`생각과 이어진 감정: ${flow.linked.join(', ')}`);
  lines.push(`상황: ${flow.situation || '(적지 않음)'}`, `생각: ${flow.thought || '(적지 않음)'}`);
  if (r?.kind === 'crisis') lines.push('', CRISIS_MESSAGE);
  else if (r) lines.push('', `정리: ${r.summary}`, `한 줄: ${r.warmLine}`, `작은 다음 행동: ${r.smallStep}`);
  return lines.join('\n');
}

async function copyResult() {
  const out = $('label-copy-status');
  try {
    await navigator.clipboard.writeText(resultText());
    out.textContent = '복사했어요. 기록은 이 복사로만 남아요.';
  } catch {
    out.textContent = '복사하지 못했어요. 브라우저가 클립보드 사용을 막았을 수 있어요.';
  }
}

/* ---------- 화면 ---------- */
const MAP_C = 100;
const MAP_R = 90;
const toMap = (v, a) => ({ x: MAP_C + v * MAP_R, y: MAP_C - a * MAP_R });
const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

/* ---------- 작은 지도의 단어 마커(◇)와 라벨 (감정 단어 둘러보기도 같이 쓴다) ----------
   라벨은 마커 오른쪽에 흰 반투명 배경으로 두고, 원 밖으로 나가면 왼쪽으로 옮긴다. 라벨끼리 겹치면 아래로 비킨다.
   라벨이 사분면 이름(햇살·산들바람·비·폭풍)과 겹치면 그 사분면 이름을 옅게(is-dim) 한다. 글자 폭은 글자 수로 어림한다. */
const LABEL_FONT = 7.5;
const QUAD_FONT = 11;
const QUAD_TEXT = { sunny: [150, 58, '햇살'], breeze: [150, 150, '산들바람'], rain: [50, 150, '비'], storm: [50, 58, '폭풍'] };
const overlaps = (p, q) => p.x1 < q.x2 && q.x1 < p.x2 && p.y1 < q.y2 && q.y1 < p.y2;
function quadBox([x, y, text]) {
  const w = text.length * QUAD_FONT;
  return { x1: x - w / 2 - 2, x2: x + w / 2 + 2, y1: y - QUAD_FONT, y2: y + 3 };
}

// group: 마커를 넣을 <g>, names: 고른 단어(진하게), quadPrefix: 사분면 이름 <text>의 id 앞부분(예: 'label-qt-'),
// preview: 마우스를 올리거나 포커스한 단어(고르지 않았으면 옅게 하나 더)
// 반환: 옅게 만든 사분면 키 목록 (테스트용)
export function drawWordMarkers(group, names, quadPrefix, preview = null) {
  const placed = [];
  const dim = new Set();
  const list = preview && !names.includes(preview) ? [...names, preview] : names;
  const nodes = list.map((n) => {
    const w = WORDS_BY_NAME[n];
    const p = toMap(w.valence, w.arousal);
    const width = n.length * LABEL_FONT + 4;
    const h = LABEL_FONT + 4;
    const lx = p.x + 6 + width > 196 ? p.x - 6 - width : p.x + 6;
    let ly = p.y - h / 2;
    for (let k = 0; k < 4 && placed.some((b) => overlaps(b, { x1: lx, x2: lx + width, y1: ly, y2: ly + h })); k += 1) ly += h + 1;
    const box = { x1: lx, x2: lx + width, y1: ly, y2: ly + h };
    placed.push(box);
    for (const [q, t] of Object.entries(QUAD_TEXT)) if (overlaps(box, quadBox(t))) dim.add(q);
    const g = svgEl('g', { class: `label-map-word ${names.includes(n) ? 'is-picked' : 'is-preview'}${n === preview ? ' is-hover' : ''}` });
    g.append(svgEl('rect', { class: 'label-map-word-mark', x: -3.5, y: -3.5, width: 7, height: 7, transform: `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) rotate(45)` }));
    g.append(svgEl('rect', { class: 'label-map-word-bg', x: lx.toFixed(1), y: ly.toFixed(1), width: width.toFixed(1), height: h, rx: 2 }));
    const t = svgEl('text', { x: (lx + 2).toFixed(1), y: (ly + h - 3).toFixed(1) });
    t.textContent = n;
    g.append(t);
    return g;
  });
  group.replaceChildren(...nodes);
  for (const q of Object.keys(QUAD_TEXT)) document.getElementById(`${quadPrefix}${q}`)?.classList.toggle('is-dim', dim.has(q));
  return [...dim];
}

/* ==================== 감정 사전 화면 ==================== */
const SEARCH_DEBOUNCE_MS = 150;
const LIVE_FACE_MS = 2000; // 시작 전에는 지금 표정(●)을 2초마다 다시 그린다(탭이 보일 때만)
const FILTERS = [{ key: 'all', name: '전체', emoji: '📖' }, ...QUADRANTS];
let filter = 'all';
let query = '';
let preview = null;
let searchTimer = 0;
const cardByWord = new Map();

// 검색: 공백을 무시한 한글 부분 일치. 단어와 정의 모두 대상
const compact = (s) => String(s).replace(/\s+/g, '');
export function matchRanges(text, q) {
  const needle = compact(q);
  if (!needle) return [];
  const pos = [];
  let flat = '';
  for (let i = 0; i < text.length; i += 1) if (!/\s/.test(text[i])) { pos.push(i); flat += text[i]; }
  const out = [];
  for (let k = flat.indexOf(needle); k >= 0; k = flat.indexOf(needle, k + needle.length)) out.push([pos[k], pos[k + needle.length - 1] + 1]);
  return out;
}
function orderedWords() { // 전체 보기에서는 지금 날씨의 단어를 앞에
  const cur = currentQuadrant();
  return cur ? [...EMOTION_WORDS.filter((w) => w.quadrant === cur), ...EMOTION_WORDS.filter((w) => w.quadrant !== cur)] : EMOTION_WORDS;
}
export function searchWords(q = query, f = filter) {
  const n = compact(q);
  return orderedWords().filter((w) => (f === 'all' || w.quadrant === f)
    && (!n || compact(w.word).includes(n) || compact(w.definition).includes(n)));
}
// 일치한 글자를 <mark>로 감싼 노드 목록 (innerHTML을 쓰지 않는다)
function highlight(text, q) {
  const ranges = matchRanges(text, q);
  if (!ranges.length) return [document.createTextNode(text)];
  const nodes = [];
  let at = 0;
  for (const [s0, e0] of ranges) {
    if (s0 > at) nodes.push(document.createTextNode(text.slice(at, s0)));
    const m = document.createElement('mark');
    m.textContent = text.slice(s0, e0);
    nodes.push(m);
    at = e0;
  }
  if (at < text.length) nodes.push(document.createTextNode(text.slice(at)));
  return nodes;
}

function renderFilters() {
  const cur = currentQuadrant();
  $('dict-filters').replaceChildren(...FILTERS.map((f) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `label-quad${f.key === 'all' ? '' : ` label-quad--${f.key}`}`;
    b.setAttribute('aria-pressed', String(filter === f.key));
    b.textContent = `${f.emoji} ${f.name}`;
    if (f.key === cur) {
      const now = document.createElement('span');
      now.className = 'quad-now';
      now.textContent = '지금';
      b.append(now);
      b.title = '지금 마음 날씨예요';
    }
    b.addEventListener('click', () => { filter = f.key; renderList(); });
    return b;
  }));
}

function setPreview(word) {
  if (preview === word) return;
  preview = word;
  renderMap();
}

function renderList() {
  renderFilters();
  const list = searchWords();
  cardByWord.clear();
  $('dict-words').replaceChildren(...list.map((w) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `label-word label-word--${w.quadrant}`;
    b.setAttribute('aria-pressed', String(flow.words.includes(w.word)));
    const name = document.createElement('b');
    name.append(...highlight(w.word, query));
    const def = document.createElement('span');
    def.append(...highlight(w.definition, query));
    const tag = document.createElement('small');
    tag.className = 'browse-tag';
    tag.textContent = `${QUAD_BY_KEY[w.quadrant].emoji} ${QUAD_BY_KEY[w.quadrant].name}`;
    b.append(name, def, tag);
    b.addEventListener('click', () => { toggleWord(w.word); setPreview(w.word); });
    b.addEventListener('mouseenter', () => setPreview(w.word));
    b.addEventListener('mouseleave', () => setPreview(null));
    b.addEventListener('focus', () => setPreview(w.word));
    b.addEventListener('blur', () => setPreview(null));
    cardByWord.set(w.word, b);
    return b;
  }));
  $('dict-empty').hidden = list.length > 0;
  $('dict-count').textContent = `${list.length}개 / ${EMOTION_WORDS.length}개${query.trim() ? ` · "${query.trim()}" 검색` : ''}`;
}

function syncPressed() {
  for (const [word, b] of cardByWord) b.setAttribute('aria-pressed', String(flow.words.includes(word)));
}

function chip(name, { pressed = null, onClick, removable = false } = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `label-chip label-chip--${WORDS_BY_NAME[name].quadrant}`;
  b.textContent = removable ? `${name} ×` : name;
  if (pressed !== null) b.setAttribute('aria-pressed', String(pressed));
  if (removable) b.setAttribute('aria-label', `${name} 빼기`);
  b.addEventListener('click', onClick);
  return b;
}

function renderTray() {
  $('label-count').textContent = `${flow.words.length}/${MAX_WORDS}`;
  $('label-chips').replaceChildren(...flow.words.map((n) => chip(n, { removable: true, onClick: () => toggleWord(n) })));
  $('label-chips-empty').hidden = flow.words.length > 0;
  $('label-notice').textContent = notice;
  const go = $('label-go');
  go.disabled = flow.words.length === 0;
  go.textContent = flow.started ? '이어서 하기 →' : '이 감정들로 마음 이름 붙이기 →';
  go.hidden = flow.step !== 1;
  $('label-tray-quit').hidden = !(flow.started && flow.step === 1);
  $('label-link-chips').replaceChildren(...flow.words.map((n) => chip(n, { pressed: flow.linked.includes(n), onClick: () => toggleLinked(n) })));
}

// 시작 전에는 "지금 표정(최근 3초)", 시작한 뒤에는 "시작 직전 표정"
function shownFace() {
  if (flow.started) return { face: flow.face, why: flow.faceWhy, label: '시작 직전 표정(3초 평균)' };
  const snap = snapshotFace();
  return snap.available
    ? { face: { v: snap.faceV, a: snap.faceA }, why: '', label: '지금 표정(최근 3초)' }
    : { face: null, why: snap.why || '표정 정보 없음', label: '지금 표정' };
}

function renderMap() {
  drawWordMarkers($('label-map-words'), flow.words, 'label-qt-', preview);
  const { face, why, label } = shownFace();
  const avg = averageVA(flow.words);
  const avgEl = $('label-map-avg');
  const faceEl = $('label-map-face');
  const line = $('label-map-gap');
  avgEl.style.display = avg ? '' : 'none';
  faceEl.style.display = face ? '' : 'none';
  line.style.display = avg && face ? '' : 'none';
  if (avg) {
    const p = toMap(avg.v, avg.a);
    avgEl.setAttribute('transform', `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) rotate(45)`);
  }
  if (face) {
    const p = toMap(face.v, face.a);
    faceEl.setAttribute('cx', p.x.toFixed(1));
    faceEl.setAttribute('cy', p.y.toFixed(1));
  }
  if (avg && face) {
    const a = toMap(avg.v, avg.a);
    const f = toMap(face.v, face.a);
    line.setAttribute('x1', f.x.toFixed(1)); line.setAttribute('y1', f.y.toFixed(1));
    line.setAttribute('x2', a.x.toFixed(1)); line.setAttribute('y2', a.y.toFixed(1));
  }
  const pv = preview ? WORDS_BY_NAME[preview] : null;
  $('label-map-readout').textContent = [
    pv ? `◇ ${pv.word}: 쾌 ${fmtSigned(pv.valence)} · 각성 ${fmtSigned(pv.arousal)} (${QUAD_BY_KEY[pv.quadrant].name})` : '◇ 카드에 마우스를 올리면 위치가 보여요',
    avg ? `◆ 고른 감정 평균: 쾌 ${fmtSigned(avg.v)} · 각성 ${fmtSigned(avg.a)}` : '◆ 고른 감정: 아직 없음',
    face ? `● ${label}: 쾌 ${fmtSigned(face.v)} · 각성 ${fmtSigned(face.a)}` : `● ${label}: ${why}`,
  ].join('\n');
  $('label-compare').textContent = flow.words.length ? describeGap(flow.words, face) : '';
}

function renderSteps() {
  document.querySelectorAll('#label-steps [data-step]').forEach((li) => {
    const n = Number(li.dataset.step);
    li.classList.toggle('is-current', n === flow.step);
    li.classList.toggle('is-done', flow.step > n);
    if (n === flow.step) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
  });
  $('label-steps').hidden = !flow.started && flow.step === 1;
}

function renderResult() {
  const r = flow.result;
  $('label-loading').hidden = !flow.busy;
  $('label-summary').hidden = !r || r.kind === 'crisis';
  $('label-crisis').hidden = r?.kind !== 'crisis';
  if (r?.kind === 'crisis') $('label-crisis-text').textContent = CRISIS_MESSAGE;
  if (r && r.kind !== 'crisis') {
    $('label-sum-text').textContent = r.summary;
    $('label-sum-warm').textContent = r.warmLine;
    $('label-sum-step').textContent = r.smallStep;
  }
  $('label-sum-source').textContent = r?.note ?? '';
  $('label-sum-words').textContent = flow.words.join(', ') + (flow.linked.length ? ` (생각과 이어진 감정: ${flow.linked.join(', ')})` : '');
  $('label-mine-situation').textContent = flow.situation || '(적지 않음)';
  $('label-mine-thought').textContent = flow.thought || '(적지 않음)';
  $('label-copy').disabled = !r;
  $('label-copy-status').textContent = '';
}

function render() {
  if (!$('label-card')) return;
  $('dict-browse').hidden = flow.step !== 1;
  $('dict-tools').hidden = flow.step !== 1; // 단계 화면에서는 검색·필터 대신 단계 내용만
  ['label-step2', 'label-step3', 'label-result'].forEach((id, i) => { $(id).hidden = flow.step !== i + 2; });
  renderSteps();
  if (flow.step === 1) renderList();
  renderTray();
  renderMap();
  if (flow.step === 2) $('label-situation').value = flow.situation;
  if (flow.step === 3) { $('label-thought').value = flow.thought; renderAiButtons(); }
  if (flow.step === 4) renderResult();
}

// ③의 정리 버튼: "구름이에게 정리 받기" 옆에 남은 AI 호출(구름이 카드와 같은 문구, 현재 우선 모델 기준).
// 쓸 수 있는 모델의 남은 호출 합이 3회 이하이거나 절약 모드면 "AI 없이 정리하기"를 기본 버튼으로
function renderAiButtons() {
  const ai = $('label-finish-ai');
  const local = $('label-finish-local');
  const note = $('label-ai-budget');
  if (!ai || !local) return;
  const save = isSaveMode();
  const localFirst = save || isBudgetLow();
  ai.classList.toggle('btn--primary', !localFirst);
  ai.classList.toggle('btn--ghost', localFirst);
  local.classList.toggle('btn--primary', localFirst);
  local.classList.toggle('btn--ghost', !localFirst);
  if (note) {
    note.textContent = save ? 'AI 호출 절약 모드라 AI 없이 정리돼요' : budgetSummary().text;
  }
}

function focusFirst() {
  const target = {
    1: () => $('dict-search'),
    2: () => $('label-situation'),
    3: () => $('label-thought'),
  }[flow.step];
  target?.()?.focus();
}

// 구름이 제안 버튼·날씨 카드 바로가기: 탭 전환은 ui.js가 하고, 여기서는 검색창(단계 진행 중이면 그 단계)에 포커스
export function focusDictionary() {
  const card = $('label-card');
  if (!card) return;
  card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (flow.step === 1) $('dict-search').focus({ preventScroll: true });
  else (flow.step === 4 ? $('label-result') : card).focus({ preventScroll: true });
}

export function initDictionary() {
  if (!$('label-card')) return;
  $('dict-search').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    const v = e.target.value;
    searchTimer = setTimeout(() => { query = v; renderList(); }, SEARCH_DEBOUNCE_MS); // 입력 즉시, 가볍게(디바운스)
  });
  $('label-go').addEventListener('click', startOrContinue);
  $('label-next2').addEventListener('click', () => go(3));
  $('label-prev3').addEventListener('click', () => go(2));
  document.querySelectorAll('[data-label-back]').forEach((b) => b.addEventListener('click', () => go(1)));
  $('label-finish-ai').addEventListener('click', () => finish(true));
  $('label-finish-local').addEventListener('click', () => finish(false));
  document.querySelectorAll('[data-label-quit]').forEach((b) => b.addEventListener('click', quit));
  $('label-copy').addEventListener('click', copyResult);
  $('label-again').addEventListener('click', close);
  $('label-close').addEventListener('click', close);
  $('label-situation').maxLength = TEXT_MAX;
  $('label-thought').maxLength = TEXT_MAX;
  setInterval(() => { if (state.app.mode === 'dictionary' && flow.step === 1 && !flow.started) renderMap(); }, LIVE_FACE_MS);
  render();
}

// 테스트용
export function _getFlow() { return flow; }
export function _setQuery(q) { query = q; renderList(); }
export function _setFilter(f) { filter = f; renderList(); }
export function _renderAiButtons() { renderAiButtons(); }
