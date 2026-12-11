// 블렌드셰이프 → FACS AU 그룹 → 기준선 보정 → 6감정 점수 → softmax → 확신도 (PLAN.md 3.1)
// → 감정 좌표 가중합 → (valence, arousal) → EMA → 사분면 날씨 + 히스테리시스 (PLAN.md 3.2)
//
// AU 규칙의 출처 구분 (기획서 2장 표와 notes/ai_usage.md에 같은 내용)
//   [수업]  9주차 강의자료 「FACS」: 기쁨 AU6+AU12(p.7·8), 슬픔 AU1+AU4+AU15(p.8),
//           AU4 = 분노·집중(p.7), AU1 = 놀람·슬픔(p.7)
//   [외부]  수업 자료에 없는 조합. Ekman & Friesen의 FACS 문헌(감정별 AU 원형, EMFACS)에 근거:
//           분노의 AU23/24, 놀람의 AU2·AU5·AU26, 두려움 전체(AU1+2+4+5+20)
//   [설계]  평온(다른 점수가 모두 낮을 때), 슬픔 AU4의 조건부 반영, 증폭 계수, softmax 온도, 확신도 기준
import { state } from './state.js';

/* ================= 조정용 상수 (실제 얼굴로 시험하며 바꾸는 값은 모두 여기) =================
   아래 숫자는 AI가 정한 출발값이다. 실제 얼굴로 확인하며 조정한다(notes/ai_usage.md 참고). */

// 감정별 증폭 계수(GAIN). MediaPipe 블렌드셰이프는 표정을 지어도 0.1~0.4 정도로 작게 나오고,
// 감정 점수는 AU 여러 개의 평균이라 더 작아진다. 그래서 감정마다 곱해 0~1 범위를 고르게 쓰게 한다.
// - 값을 올리면 그 감정이 더 쉽게, 더 크게 잡힌다(너무 올리면 무표정에서도 튄다).
// - 슬픔은 입꼬리 내림·눈썹 안쪽 올림 값이 특히 작게 나와 가장 크게 잡았다.
// - 계산 결과는 1을 넘지 않게 자른다. 평온에는 곱하지 않는다.
// - 기쁨은 실제 얼굴 시험에서 금방 100%에 붙어(포화) 2.5 → 1.5(약 60%)로 낮추고, 아래 JOY_CEILING 곡선을 함께 쓴다.
export const GAIN = {
  joy: 1.5,
  sad: 3.5,
  angry: 3.0,
  surprise: 2.5,
  fear: 3.0,
};

// 평온 = NEUTRAL_BASE − (다른 감정 점수 중 최댓값), 0 미만은 0.
// 무표정이면 평온이 이 값 근처로 높고, 어떤 표정이든 생기면 그만큼 바로 떨어진다.
// 다른 감정 점수가 이 값의 절반을 넘으면 그 감정이 평온을 이긴다. 올리면 평온이 더 오래 버틴다.
const NEUTRAL_BASE = 0.6;

// 기쁨 포화 곡선: 기쁨 = JOY_CEILING × (1 − e^(−GAIN×민감도×AU평균 / JOY_CEILING))
// 작은 웃음에서는 거의 직선(기울기 = GAIN)으로 오르고, 클수록 완만해져 JOY_CEILING에 천천히 다가간다.
// 0.55일 때 기준선 뺀 AU 평균(뺨 올림·입꼬리 올림) 0.25 → 확률 약 31%, 0.5 → 91%, 0.6 → 95%, 0.95 → 98%.
// 올리면 활짝 웃음이 더 빨리 100%에 가까워지고, 내리면 기쁨이 덜 극적으로 된다.
const JOY_CEILING = 0.55;

// 화남은 AU4(눈썹 내림)가 필수다. 실제 얼굴 시험에서 입만 다물어도(AU23/24) 화남이 올라 오탐이 났다.
// - AU4(기준선 뺀 값)가 ANGRY_AU4_MIN 이상: 화남 = AU4와 AU23/24의 평균(입술 다묾은 보조)
// - ANGRY_AU4_MIN − ANGRY_AU4_SOFT 미만: 화남 점수 × ANGRY_NO_AU4_FACTOR, 입술 다묾은 더하지 않음
// - 그 사이(0.10~0.15): 깜빡이지 않게 두 경우를 이어 준다
const ANGRY_AU4_MIN = 0.15;
const ANGRY_AU4_SOFT = 0.05;
const ANGRY_NO_AU4_FACTOR = 0.2;

// 화면에 보여 줄 확률의 범위. 0%/100%에 딱 붙어 보이지 않게 [1%, 97%]로 선형 압축한다.
// 내부 계산(state.emotion.probs, 확신도)은 그대로이고, 표시할 때만 쓴다.
const DISPLAY_MIN = 0.01;
const DISPLAY_MAX = 0.97;

// softmax 온도. 작을수록 1등 감정에 확률이 몰려 막대가 뚜렷하게 갈린다(0.15 → 0.08).
const SOFTMAX_TEMPERATURE = 0.08;

// 확신도(0~1)가 이보다 낮으면 "아직 확실하지 않아요". 온도를 낮추면 확신도가 전체적으로 오르므로 함께 올렸다(0.4 → 0.5).
export const LOW_CONFIDENCE = 0.5;

/* ---- V-A 좌표와 날씨 (PLAN 3.2) ---- */
// 감정별 Russell 원형 모델 기준 좌표 {v: 쾌(valence), a: 각성(arousal)} — PLAN 3.2 값, 놀람의 v만 보정 [설계: 사용자]
export const VA_COORDS = {
  joy: { v: 0.8, a: 0.5 },       // 기쁨
  // 놀람: 러셀 모델에서 놀람은 각성은 높지만 쾌/불쾌 방향이 모호하다(좋은 놀람도, 나쁜 놀람도 있음). 그래서 v = 0 (이전 0.2)
  surprise: { v: 0.0, a: 0.8 },  // 놀람
  fear: { v: -0.6, a: 0.7 },     // 두려움
  angry: { v: -0.7, a: 0.6 },    // 화남
  sad: { v: -0.7, a: -0.4 },     // 슬픔
  neutral: { v: 0.1, a: -0.3 },  // 평온
};

// V·A 계산 주기(ms). 카메라든 시뮬레이션이든 이 주기로 state.emotion.probs를 읽어 V·A·날씨를 갱신한다.
const VA_TICK_MS = 100;

// V·A 지수 이동 평균 계수(주기마다 새 값을 따라가는 비율). 0.25 @ 100ms ≈ 시간 상수 0.35초.
// 올리면 점이 빨리 따라가지만 더 떨리고, 내리면 부드럽지만 늦게 반응한다.
const VA_EMA_ALPHA = 0.25;

// 원점에서 이 거리 안이면 감정이 뚜렷하지 않다고 보고 안개.
const FOG_RADIUS = 0.15;

// 확신도가 이보다 낮으면 안개 (표정 카드의 "아직 확실하지 않아요"와 같은 기준).
const FOG_CONFIDENCE = LOW_CONFIDENCE;

// 놀람이 1등이고 |V|가 이보다 작으면 좋은 놀람인지 알 수 없다고 보고 햇살/폭풍 대신 안개.
const SURPRISE_AMBIGUOUS_V = 0.15;

// 히스테리시스: 새 날씨 판정이 이 시간 동안 계속 같아야 실제 날씨를 바꾼다(깜빡임 방지).
const WEATHER_HOLD_MS = 2000;

// 슬픔에 AU4를 다 반영하려면 AU1이나 AU15가 이만큼 있어야 한다(0~이 값 사이는 서서히 반영).
const SAD_AU4_GATE = 0.15;

// 민감도: GAIN 전체에 한 번 더 곱하는 값. 개발용 패널 슬라이더로 바꾸고 sessionStorage에 저장한다.
export const SENSITIVITY_MIN = 0.5;
export const SENSITIVITY_MAX = 2.0;
const SENSITIVITY_KEY = 'mw_sensitivity';
/* ======================================================================================== */

export const EMOTIONS = ['joy', 'sad', 'angry', 'surprise', 'fear', 'neutral'];

export const EMOTION_NAMES = {
  joy: '기쁨',
  sad: '슬픔',
  angry: '화남',
  surprise: '놀람',
  fear: '두려움',
  neutral: '평온',
};

export const WEATHER_NAMES = {
  sunny: '햇살',
  breeze: '산들바람',
  rain: '비',
  storm: '폭풍',
  fog: '옅은 안개',
};

export const BASELINE_MS = 2000;      // 기준선: 무표정 2초 평균 (PLAN 3.1)

/* ---------- 민감도 ---------- */
let sensitivity = loadSensitivity();

function clampSensitivity(x) {
  return Number.isFinite(x) ? Math.min(SENSITIVITY_MAX, Math.max(SENSITIVITY_MIN, x)) : 1;
}

function loadSensitivity() {
  try {
    const saved = sessionStorage.getItem(SENSITIVITY_KEY);
    return saved === null ? 1 : clampSensitivity(Number(saved));
  } catch {
    return 1;
  }
}

export function getSensitivity() { return sensitivity; }

export function setSensitivity(value) {
  sensitivity = clampSensitivity(Number(value));
  try { sessionStorage.setItem(SENSITIVITY_KEY, String(sensitivity)); } catch { /* 저장 못 해도 이번 화면에서는 적용 */ }
  return sensitivity;
}

/* ---------- 1. 블렌드셰이프 → AU 그룹 ---------- */
// 좌우가 나뉜 블렌드셰이프는 평균을 낸다. 값은 모두 0~1.
export function blendshapesToAU(categories) {
  const b = {};
  for (const c of categories) b[c.categoryName] = c.score;
  const pair = (name) => ((b[`${name}Left`] ?? 0) + (b[`${name}Right`] ?? 0)) / 2;

  return {
    AU1: b.browInnerUp ?? 0,   // 안쪽 눈썹 올리기
    AU2: pair('browOuterUp'),  // 바깥 눈썹 올리기
    AU4: pair('browDown'),     // 눈썹 내리기
    AU5: pair('eyeWide'),      // 위 눈꺼풀 올리기(눈 크게)
    AU6: pair('cheekSquint'),  // 뺨 올리기
    AU12: pair('mouthSmile'),  // 입꼬리 올리기
    AU15: pair('mouthFrown'),  // 입꼬리 내리기
    AU20: pair('mouthStretch'), // 입술 옆으로 당기기
    AU23_24: pair('mouthPress'), // 입술 조이기·누르기
    AU26: b.jawOpen ?? 0,      // 턱 내리기(입 벌림)
  };
}

/* ---------- 2. 기준선 보정 ---------- */
// 얼굴이 보이는 동안의 시간만 세서 2초 동안 AU를 평균 낸다.
export class Calibrator {
  constructor(durationMs = BASELINE_MS) {
    this.durationMs = durationMs;
    this.reset();
  }

  reset() {
    this.elapsed = 0;
    this.sum = null;
    this.frames = 0;
    this.baseline = null;
  }

  get ready() { return this.baseline !== null; }

  get progress() { return Math.min(1, this.elapsed / this.durationMs); }

  add(au, dtMs) {
    if (this.ready) return;
    this.sum ??= Object.fromEntries(Object.keys(au).map((k) => [k, 0]));
    for (const k in au) this.sum[k] += au[k];
    this.frames += 1;
    this.elapsed += dtMs;
    if (this.elapsed >= this.durationMs) {
      this.baseline = Object.fromEntries(Object.entries(this.sum).map(([k, v]) => [k, v / this.frames]));
    }
  }
}

// 무표정 평균을 빼고, 음수는 0으로 자른다(기본 얼굴보다 덜 움직인 것은 신호로 보지 않음).
export function correctAU(au, baseline) {
  const out = {};
  for (const k in au) out[k] = Math.max(0, au[k] - (baseline?.[k] ?? 0));
  return out;
}

// 프레임마다 튀는 값을 줄이는 지수 이동 평균. alpha가 클수록 새 값을 많이 따른다.
export function smoothAU(prev, next, alpha) {
  if (!prev) return { ...next };
  const out = {};
  for (const k in next) out[k] = prev[k] + (next[k] - prev[k]) * alpha;
  return out;
}

/* ---------- 3. AU → 6감정 점수 (PLAN 3.1의 AU 조합, 각 감정 안에서는 같은 가중치의 평균 × GAIN × 민감도) ---------- */
const mean = (...xs) => xs.reduce((a, x) => a + x, 0) / xs.length;
const clamp01 = (x) => Math.min(1, Math.max(0, x));

export function scoreEmotions(au) {
  // 슬픔의 AU4는 분노·혼란 신호와 겹치므로 AU1이나 AU15가 함께 있을 때만 반영한다.
  // 갑자기 튀지 않도록 0~1 사이로 서서히 열리는 문(gate)으로 만든다.
  const sadGate = clamp01(Math.max(au.AU1, au.AU15) / SAD_AU4_GATE);

  // 화남의 AU4 필수 조건 [설계]: 0(AU4 없음) ~ 1(AU4가 문턱 이상)
  const angryGate = clamp01((au.AU4 - (ANGRY_AU4_MIN - ANGRY_AU4_SOFT)) / ANGRY_AU4_SOFT);
  const angryFactor = ANGRY_NO_AU4_FACTOR + (1 - ANGRY_NO_AU4_FACTOR) * angryGate;

  const scores = {
    joy: mean(au.AU6, au.AU12),                              // [수업] p.7·8
    sad: mean(au.AU1, au.AU4 * sadGate, au.AU15),             // [수업] p.8 (AU4 조건부는 [설계])
    angry: mean(au.AU4, au.AU23_24 * angryGate) * angryFactor, // AU4 [수업] p.7, AU23/24 [외부] (AU4 있을 때만 보조)
    surprise: mean(au.AU1, au.AU2, au.AU5, au.AU26),         // AU1 [수업] p.7, AU2·5·26 [외부]
    fear: mean(au.AU1, au.AU2, au.AU4, au.AU5, au.AU20),     // 전부 [외부]: 수업 자료에 두려움 AU 설명 없음
  };
  for (const k in scores) {
    const g = GAIN[k] * sensitivity;
    scores[k] = k === 'joy'
      ? JOY_CEILING * (1 - Math.exp((-g * scores[k]) / JOY_CEILING)) // 기쁨: 완만한 포화 곡선
      : clamp01(scores[k] * g);
  }

  // 평온: 다른 감정과 같은 방식(AU 평균)으로 경쟁하지 않고, 다른 감정 중 가장 큰 점수가 작을수록 높다 [설계]
  scores.neutral = Math.max(0, NEUTRAL_BASE - Math.max(...Object.values(scores)));
  return scores;
}

/* ---------- 4. softmax 확률 + 섀넌 엔트로피 확신도 ---------- */
export function softmax(scores, temperature = SOFTMAX_TEMPERATURE) {
  const logits = EMOTIONS.map((e) => (scores[e] ?? 0) / temperature);
  const max = Math.max(...logits);
  const exps = logits.map((l) => Math.exp(l - max));
  const sum = exps.reduce((a, x) => a + x, 0);
  return Object.fromEntries(EMOTIONS.map((e, i) => [e, exps[i] / sum]));
}

// H = −Σ p log p 를 최대 엔트로피 log 6으로 나눠 0~1로 만든 뒤 뒤집는다.
// 1 = 한 감정이 뚜렷함, 0 = 여섯 감정이 똑같이 애매함.
export function confidenceFromProbs(probs) {
  let h = 0;
  for (const e of EMOTIONS) {
    const p = probs[e];
    if (p > 0) h -= p * Math.log(p);
  }
  return clamp01(1 - h / Math.log(EMOTIONS.length));
}

export function analyzeScores(scores) {
  const probs = softmax(scores);
  const currentEmotion = EMOTIONS.reduce((best, e) => (probs[e] > probs[best] ? e : best), EMOTIONS[0]);
  return { currentEmotion, probs, confidence: confidenceFromProbs(probs), scores };
}

// 화면 표시용 확률: [0, 1] → [DISPLAY_MIN, DISPLAY_MAX]. 순서와 차이는 그대로 두고 양 끝만 띄운다.
export function toDisplayProb(p) {
  return DISPLAY_MIN + (DISPLAY_MAX - DISPLAY_MIN) * clamp01(p);
}

/* ---------- 5. state.emotion에 쓰기 (표정 감정을 쓰는 곳은 여기 하나뿐) ---------- */
// source: 'camera'(웹캠) | 'sim'(개발용 시뮬레이션)
export function setEmotion({ currentEmotion, probs, confidence, scores }, source) {
  const em = state.emotion;
  em.currentEmotion = currentEmotion;
  for (const e of EMOTIONS) {
    em.probs[e] = probs[e];
    em.scores[e] = scores?.[e] ?? 0;
  }
  em.confidence = confidence;
  em.source = source;
  em.updatedAt = Date.now();
  // valence·arousal·날씨는 updateAffect()가 주기마다 probs를 읽어 갱신한다.
}

// 카메라를 끄거나 기준선을 다시 맞출 때: 표정 정보 없음으로 되돌린다.
export function clearEmotion() {
  const em = state.emotion;
  em.currentEmotion = null;
  for (const e of EMOTIONS) {
    em.probs[e] = 0;
    em.scores[e] = 0;
  }
  em.confidence = 0;
  em.source = null;
  em.updatedAt = Date.now();
  em.valence = null;
  em.arousal = null;
  em.ambiguousValence = false;
}

/* ---------- 6. 6감정 확률 → Valence/Arousal (PLAN 3.2, Russell 원형 모델) ---------- */
// 내부 확률(state.emotion.probs, 표시용 1~97% 압축 전 값)로 감정 좌표를 가중합한다. 확률 합이 1이므로 결과도 원 안에 있다.
export function probsToVA(probs) {
  let v = 0;
  let a = 0;
  for (const e of EMOTIONS) {
    const p = probs[e] ?? 0;
    v += p * VA_COORDS[e].v;
    a += p * VA_COORDS[e].a;
  }
  return { v, a };
}

/* ---------- 7. 날씨 판정 (사분면 규칙, PLAN 3.2) ----------
   cause: 'quadrant'(사분면) | 'ambiguousSurprise'(놀람, 쾌/불쾌 방향 미정) | 'center'(원점 근처) | 'lowConfidence'(확신도 낮음) | 'noFace'(얼굴 없음) | 'noData'(표정 정보 없음) */
export function classifyWeather(em, faceMissing) {
  if (faceMissing) return { weather: 'fog', cause: 'noFace' };
  if (em.valence === null || em.arousal === null) return { weather: 'fog', cause: 'noData' };
  if (em.currentEmotion === 'surprise' && Math.abs(em.valence) < SURPRISE_AMBIGUOUS_V) {
    return { weather: 'fog', cause: 'ambiguousSurprise' };
  }
  if (em.confidence < FOG_CONFIDENCE) return { weather: 'fog', cause: 'lowConfidence' };
  if (Math.hypot(em.valence, em.arousal) < FOG_RADIUS) return { weather: 'fog', cause: 'center' };
  const pos = em.valence >= 0;
  const high = em.arousal >= 0;
  const weather = pos ? (high ? 'sunny' : 'breeze') : (high ? 'storm' : 'rain');
  return { weather, cause: 'quadrant' };
}

/* ---------- 8. 주기 갱신: V·A EMA → 날씨 후보 → 히스테리시스 → state.emotion ---------- */
let pendingWeather = null;
let pendingSince = 0;
let affectTimer = 0;
let rawCause = 'noData'; // 히스테리시스 전, 지금 순간의 날씨 판정 이유 (불일치 판정에서 "표정 정보 있음"을 볼 때 쓴다)

// 최근 표정 V 기록: 주기(100ms)마다 EMA된 valence·arousal·확신도를 남긴다. 표정 정보가 없으면 v = null.
// textemotion.js가 메시지를 보내는 순간 "직전 3초 평균(faceV)"을 구할 때 읽는다.
const FACE_HISTORY_MS = 5000;
const faceHistory = []; // { t, v, a, conf }

export function getFaceHistory() { return faceHistory; }
export function getRawWeatherCause() { return rawCause; }

export function updateAffect(now = performance.now()) {
  const em = state.emotion;
  const has = em.source !== null && em.currentEmotion !== null;

  if (has) {
    const target = probsToVA(em.probs);
    if (em.valence === null || em.arousal === null) { // 처음 값은 바로 놓는다(원점에서 미끄러져 오지 않게)
      em.valence = target.v;
      em.arousal = target.a;
    } else {
      em.valence += (target.v - em.valence) * VA_EMA_ALPHA;
      em.arousal += (target.a - em.arousal) * VA_EMA_ALPHA;
    }
  } else {
    em.valence = null;
    em.arousal = null;
  }

  // 얼굴 없음: 카메라 표정을 쓰는 중인데 얼굴이 사라졌을 때 (시뮬레이션 중에는 보지 않는다)
  const faceMissing = state.app.cameraOn && !state.app.simulate && state.vision.faceDetected === false;
  const { weather, cause } = classifyWeather(em, faceMissing);
  em.ambiguousValence = cause === 'ambiguousSurprise'; // 지금 판정 기준(히스테리시스를 기다리지 않음)
  rawCause = cause;

  const usable = has && !faceMissing;
  faceHistory.push({ t: now, v: usable ? em.valence : null, a: usable ? em.arousal : null, conf: usable ? em.confidence : null });
  while (faceHistory.length && now - faceHistory[0].t > FACE_HISTORY_MS) faceHistory.shift();

  if (weather === em.weather) {
    pendingWeather = null;
    em.weatherCause = cause; // 같은 날씨 안에서 이유만 바뀐 경우(예: 안개 원인)는 바로 반영
  } else {
    if (weather !== pendingWeather) {
      pendingWeather = weather;
      pendingSince = now;
    }
    if (now - pendingSince >= WEATHER_HOLD_MS) {
      em.weather = weather;
      em.weatherCause = cause;
      pendingWeather = null;
    }
  }
  em.weatherPending = pendingWeather;
}

export function startAffectLoop() {
  if (affectTimer) return;
  updateAffect();
  affectTimer = setInterval(() => updateAffect(performance.now()), VA_TICK_MS);
}

export const WEATHER_HOLD_SECONDS = WEATHER_HOLD_MS / 1000;
