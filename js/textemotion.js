// 텍스트 감정(OCC 인지 평가) + 표정-텍스트 불일치 판정 (PLAN 3.4, 3.5)
// 두 경로: (a) 사전 방식 — 즉시, 인터넷 없이 / (b) Gemini 방식 — 글만 보내 JSON을 받고, 오면 (a)를 덮어쓴다.
// Gemini에는 사용자가 쓴 글만 보낸다. 표정 숫자·영상·랜드마크는 이 요청에 넣지 않는다.
import { state } from './state.js';
import { LOW_CONFIDENCE, VA_COORDS, getFaceHistory, getRawWeatherCause } from './emotion.js';
import { requestGeminiOnce, isOfflineForced, loadApiKey } from './chat.js';
import {
  LEXICON, INTENSIFIERS, PRE_NEGATION, WEAK_NEGATORS, POST_NEGATION, SELF_NEGATED, NEGATOR_WORDS,
  EMOTICONS, OCC_RULES, OCC_TYPES, TEXT_EMOTIONS,
  NEGATION_FACTOR, INTENSIFIER_GAIN, EMOTICON_WEIGHT, PRE_WINDOW, POST_WINDOW,
} from './textlex.js';

/* ==================== 불일치 판정 상수 (사용자 설계: 3조건) ====================
   isIncongruent = 확신도 ≥ INCONGRUENCE_MIN_CONFIDENCE
                 && 부호(faceV) ≠ 부호(textV)
                 && |faceV − textV| ≥ INCONGRUENCE_GAP                                  */
export const INCONGRUENCE_GAP = 0.6;                     // 표정 V와 말 V의 차이 문턱
export const INCONGRUENCE_MIN_CONFIDENCE = LOW_CONFIDENCE; // 확신도 문턱(표정 카드 "아직 확실하지 않아요"와 같은 0.5)
export const FACE_WINDOW_MS = 3000;                      // 전송 직전 몇 초의 표정 V(EMA 값)를 평균할지
const FACE_MIN_SAMPLES = 5;                              // 3초 안에 표정 표본이 이보다 적으면(약 0.5초) "표정 정보 없음"
const TEXT_MIN_ABS_V = 0.2;                              // 말의 |V|가 이보다 작으면(중립·놀람) 부호를 정할 수 없어 판정하지 않음 [AI 추가]
const SURPRISE_DIRECTION_V = 0.2;                        // 놀람 모호일 때 말 V가 이만큼 넘으면 그 방향으로 본다
const GEMINI_TEXT_TIMEOUT_MS = 8000;                     // Gemini 텍스트 감정 대기 시간(재시도 없음)

/* ---- 불일치 유형 (사용자 설계: 공식은 그대로, 불일치일 때만 표정 쪽 모양으로 나눔) ----
   masking : 표정 V ≥ +TYPE_V 이고 말이 불쾌 (웃는데 힘든 말 — "웃고 있어도"를 쓸 수 있는 유일한 유형)
   calm    : |표정 V| < TYPE_V 이고 말이 불쾌 (잔잔한 표정인데 힘든 말)
   reverse : 표정 V ≤ −TYPE_V 이고 말이 쾌 (무거운 표정인데 괜찮다는 말)
   weak    : 그 밖의 불일치 (예: 잔잔한 표정 + 쾌한 말)
   일치하거나 판정하지 않았으면 null */
export const INCONGRUENCE_TYPE_V = 0.3;
/* ================================================================================ */

export function incongruenceType(faceV, textV) {
  if (faceV >= INCONGRUENCE_TYPE_V && textV < 0) return 'masking';
  if (Math.abs(faceV) < INCONGRUENCE_TYPE_V && textV < 0) return 'calm';
  if (faceV <= -INCONGRUENCE_TYPE_V && textV > 0) return 'reverse';
  return 'weak';
}

const sign = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/* ---------- (a) 사전 방식 ---------- */
function findHits(text) {
  // 모든 어간 위치를 찾고, 긴 것부터 겹치지 않게 고른다("안 좋" > "좋아")
  const raw = [];
  LEXICON.forEach(([stems, v, emotion]) => {
    for (const stem of stems) {
      let i = text.indexOf(stem);
      while (i !== -1) {
        raw.push({ start: i, end: i + stem.length, stem, v, emotion });
        i = text.indexOf(stem, i + 1);
      }
    }
  });
  raw.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const taken = [];
  for (const h of raw) {
    if (!taken.some((t) => h.start < t.end && t.start < h.end)) taken.push(h);
  }
  taken.sort((a, b) => a.start - b.start);
  // "별로 기쁘지 않아"처럼 뒤에 다른 감정 단어가 오면 "별로"는 부정어 역할만 한다
  return taken.filter((h, i) => !(NEGATOR_WORDS.includes(h.stem) && taken[i + 1] && taken[i + 1].start - h.end <= 6));
}

export function analyzeTextDict(text = '') {
  const t = String(text);
  const hits = findHits(t).map((h) => {
    const before = t.slice(Math.max(0, h.start - PRE_WINDOW), h.start);
    const after = t.slice(h.end, h.end + POST_WINDOW);
    let flips = 0;
    const notes = [];
    if (!SELF_NEGATED.test(h.stem)) {
      if (PRE_NEGATION.test(before) || WEAK_NEGATORS.test(before)) { flips += 1; notes.push('앞 부정어'); }
      if (POST_NEGATION.test(after)) { flips += 1; notes.push('뒤 부정어'); }
    }
    let v = h.v;
    let emotion = h.emotion;
    if (flips % 2 === 1 && v !== 0) {
      v = -v * NEGATION_FACTOR;
      emotion = v > 0 ? '평온' : '슬픔'; // "안 슬퍼" → 평온 쪽, "기쁘지 않아" → 가라앉은 쪽
    }
    if (INTENSIFIERS.some((w) => before.includes(w))) { v = clamp(v * INTENSIFIER_GAIN, -1, 1); notes.push('강조'); }
    return { ...h, v, emotion, notes };
  });

  const marks = EMOTICONS.filter(([re]) => re.test(t)).map(([, v, emotion]) => ({ v, emotion }));

  // 단어는 가중치 |v|(놀람 0은 0.3), 이모티콘은 EMOTICON_WEIGHT배로 섞는다
  let sum = 0;
  let wsum = 0;
  for (const h of hits) { const w = Math.max(Math.abs(h.v), 0.3); sum += h.v * w; wsum += w; }
  for (const m of marks) { const w = Math.max(Math.abs(m.v), 0.3) * EMOTICON_WEIGHT; sum += m.v * w; wsum += w; }
  const valence = wsum ? clamp(sum / wsum, -1, 1) : 0;

  // 대표 감정: |v|가 가장 큰 단어(없으면 이모티콘), 다 0이면 놀람/중립
  const all = [...hits, ...marks];
  let emotion = '중립';
  if (all.length) {
    const top = all.reduce((a, b) => (Math.abs(b.v) > Math.abs(a.v) ? b : a));
    emotion = top.emotion;
  }

  const occType = occFromRules(t, valence, emotion);
  const words = hits.map((h) => `"${h.stem}"${h.notes.length ? `(${h.notes.join('·')})` : ''}`);
  const reason = all.length
    ? `사전: ${[...words, ...(marks.length ? ['이모티콘'] : [])].join(', ')}`
    : '사전: 감정 단어 없음';
  return { emotion, valence: round2(valence), occType, source: 'dict', reason };
}

function occFromRules(text, valence, emotion) {
  for (const rule of OCC_RULES) if (rule.re.test(text)) return rule.type(valence);
  // 규칙에 안 걸리면: 두려움은 미래 전망, 기쁨·슬픔은 일어난 일에 대한 감정(사건의 결과)으로 본다
  if (emotion === '두려움') return '미래 전망: 두려움';
  if (emotion === '기쁨') return '사건의 결과: 기쁨';
  if (emotion === '슬픔') return '사건의 결과: 슬픔';
  return '해당 없음';
}

const round2 = (x) => Math.round(x * 100) / 100;

/* ---------- (b) Gemini 방식 ---------- */
const TEXT_PROMPT = [
  '너는 한국어 문장의 감정을 OCC 인지 평가 모델로 분류하는 분석기다. 사용자 글 하나만 보고 JSON 하나만 출력한다.',
  '형식: {"textEmotion": "...", "textValence": 숫자, "occType": "...", "reason": "..."}',
  `- textEmotion: ${TEXT_EMOTIONS.join(' | ')} 중 하나`,
  '- textValence: -1(매우 불쾌) ~ +1(매우 쾌). 부정어("안 슬퍼", "기쁘지 않아"), 강조어, 반어, 이모티콘(ㅠㅠ, ㅋㅋ)을 고려한다.',
  `- occType: 다음 중 하나를 글자 그대로: ${OCC_TYPES.join(' | ')}`,
  '  (사건의 결과 = 일어난 일에 대한 기쁨/슬픔, 행위자의 행동 = 나 또는 남의 행동에 대한 자부심/수치/칭찬/비난, 대상의 속성 = 사물·사람에 대한 호감/혐오, 미래 전망 = 앞으로 일어날 일에 대한 희망/두려움)',
  '- reason: 판단 근거를 25자 이내 한국어로. 진단하거나 상태를 단정하지 않는다.',
].join('\n');

function parseGeminiJSON(text) {
  try {
    const clean = String(text).replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
    const o = JSON.parse(clean);
    const v = Number(o.textValence);
    if (!Number.isFinite(v) || !TEXT_EMOTIONS.includes(o.textEmotion)) return null;
    return {
      emotion: o.textEmotion,
      valence: round2(clamp(v, -1, 1)),
      occType: OCC_TYPES.includes(o.occType) ? o.occType : '해당 없음',
      source: 'gemini',
      reason: String(o.reason ?? '').slice(0, 60),
    };
  } catch {
    return null;
  }
}

async function analyzeTextGemini(text) {
  try {
    const out = await requestGeminiOnce(TEXT_PROMPT, text, { timeoutMs: GEMINI_TEXT_TIMEOUT_MS, json: true });
    const parsed = parseGeminiJSON(out);
    return parsed ? { result: parsed, note: 'Gemini 응답으로 덮어씀' } : { result: null, note: 'Gemini JSON 해석 실패 → 사전 결과 유지' };
  } catch (err) {
    return { result: null, note: `Gemini 사용 안 함 (${err?.message ?? '알 수 없는 오류'}) → 사전 결과 유지` };
  }
}

/* ---------- 전송 순간의 표정 (직전 3초 평균) ---------- */
const FOG_NO_INFO = {
  noData: '카메라 꺼짐',
  noFace: '얼굴 없음',
  lowConfidence: '안개: 확신도 낮음',
  center: '안개: 감정이 중심 근처',
};

export function snapshotFace(now = performance.now()) {
  const recent = getFaceHistory().filter((s) => now - s.t <= FACE_WINDOW_MS);
  const valid = recent.filter((s) => s.v !== null);
  const cause = getRawWeatherCause();
  const last = recent[recent.length - 1];
  const mean = (k) => valid.reduce((a, s) => a + s[k], 0) / (valid.length || 1);
  const snap = {
    available: false,
    why: '',
    faceV: valid.length ? round2(mean('v')) : null,
    faceA: valid.length ? round2(mean('a')) : null,
    confidence: valid.length ? round2(mean('conf')) : null,
    ambiguous: cause === 'ambiguousSurprise',
    samples: valid.length,
  };
  if (FOG_NO_INFO[cause]) snap.why = FOG_NO_INFO[cause];
  else if (!last || last.v === null) snap.why = '얼굴 없음';
  else if (valid.length < FACE_MIN_SAMPLES) snap.why = '표정 표본 부족';
  else snap.available = true;
  return snap;
}

/* ---------- 불일치 판정 (사용자 설계 3조건) ---------- */
export function judgeIncongruence(face, text) {
  const textV = text?.valence ?? null;
  const out = {
    isIncongruent: false,
    incongruenceType: null,
    incongruenceGap: null,
    faceVAtSend: face.faceV,
    faceAAtSend: face.faceA,
    textV,
    conditions: null,       // { conf, sign, gap } 각 조건 통과 여부 (패널 표시용)
    reason: '',
    surpriseDirection: null, // 놀람 모호일 때 말로 정한 방향: positive | negative | null
  };

  if (!face.available) {
    out.reason = `표정 정보 없음 (${face.why})`;
    return out;
  }
  out.incongruenceGap = textV === null ? null : round2(Math.abs(face.faceV - textV));

  if (face.ambiguous) { // 놀람 모호: 말로 방향을 정하는 기회로 보고 불일치로 보지 않는다
    if (textV !== null && Math.abs(textV) >= SURPRISE_DIRECTION_V) out.surpriseDirection = textV > 0 ? 'positive' : 'negative';
    out.reason = out.surpriseDirection
      ? `놀람 모호 → 말로 방향 결정(${out.surpriseDirection === 'positive' ? '좋은 놀람' : '당황스러운 놀람'}), 불일치 아님`
      : '놀람 모호 → 말에도 방향이 없어 판정 안 함';
    return out;
  }
  if (textV === null || Math.abs(textV) < TEXT_MIN_ABS_V) {
    out.reason = `말의 감정이 뚜렷하지 않음(|textV| < ${TEXT_MIN_ABS_V}) → 판정 안 함`;
    return out;
  }

  const conf = face.confidence >= INCONGRUENCE_MIN_CONFIDENCE;
  const signDiff = sign(face.faceV) !== sign(textV);
  const gap = out.incongruenceGap >= INCONGRUENCE_GAP;
  out.conditions = { conf, sign: signDiff, gap };
  out.isIncongruent = conf && signDiff && gap;
  if (out.isIncongruent) out.incongruenceType = incongruenceType(face.faceV, textV);

  const mark = (ok) => (ok ? '✓' : '✗');
  out.reason = `확신도 ${face.confidence.toFixed(2)}≥${INCONGRUENCE_MIN_CONFIDENCE} ${mark(conf)} · 부호 다름 ${mark(signDiff)} · 차이 ${out.incongruenceGap.toFixed(2)}≥${INCONGRUENCE_GAP} ${mark(gap)}`
    + (out.isIncongruent ? ` → 불일치(${out.incongruenceType})` : ' → 불일치 아님');
  return out;
}

/* ---------- state에 쓰기 ---------- */
function writeText(result, note) {
  state.text = { ...result, note };
  const em = state.emotion;
  em.textEmotion = result.emotion;
  em.textValence = result.valence;
  em.occType = result.occType;
}

function writeJudgement(j) {
  const em = state.emotion;
  em.isIncongruent = j.isIncongruent;
  em.incongruenceType = j.incongruenceType;
  em.incongruenceGap = j.incongruenceGap;
  em.faceVAtSend = j.faceVAtSend;
  em.faceAAtSend = j.faceAAtSend;
  em.textV = j.textV;
  em.incongruenceReason = j.reason;
  em.incongruenceConditions = j.conditions;
  em.surpriseDirection = j.surpriseDirection;
  em.textMarkerAt = Date.now(); // 마음 지도의 ◆ 마커를 이 시각부터 보여 준다
}

// 말 감정의 지도 위치: 가로 = textV, 세로 = 그 감정의 기준 각성(Russell 좌표, 중립 0)
const TEXT_TO_COORD = { 기쁨: 'joy', 슬픔: 'sad', 화남: 'angry', 놀람: 'surprise', 두려움: 'fear', 평온: 'neutral' };
export function textArousal(emotion) {
  const k = TEXT_TO_COORD[emotion];
  return k ? VA_COORDS[k].a : 0;
}

/* ---------- 바깥에서 부르는 함수 ----------
   메시지를 보내는 순간 부른다: ① 표정 스냅샷(직전 3초) ② 사전 결과로 바로 판정 ③ Gemini가 오면 덮어쓰고 다시 판정.
   onUpdate: 중간 결과가 나올 때마다 화면을 다시 그리게 부르는 함수 */
export async function analyzeMessage(text, onUpdate = () => {}) {
  const face = snapshotFace(); // await 전에 찍어야 "전송하는 순간"의 표정이다

  const dict = analyzeTextDict(text);
  const useGemini = !isOfflineForced() && !!loadApiKey();
  writeText(dict, useGemini ? 'Gemini 응답 기다리는 중(최대 8초)' : (isOfflineForced() ? '오프라인 강제 → 사전 결과' : '키 없음 → 사전 결과'));
  writeJudgement(judgeIncongruence(face, dict));
  onUpdate();

  if (useGemini) {
    const { result, note } = await analyzeTextGemini(text);
    if (result) {
      writeText(result, note);
      writeJudgement(judgeIncongruence(face, result));
    } else {
      state.text.note = note;
    }
    onUpdate();
  }
  return { face, text: state.text };
}
