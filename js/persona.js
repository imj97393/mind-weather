// 페르소나 규칙과 동적 System Prompt (PLAN 3.6, PLAN 4)
// state.emotion만 읽는다. 표정 영상·이미지·랜드마크는 여기서 다루지 않는다(숫자 변수와 사용자 글만 프롬프트에 들어간다).
import { state } from './state.js';
import { EMOTION_NAMES, WEATHER_NAMES, LOW_CONFIDENCE } from './emotion.js';
import { TEXT_EMOTIONS, OCC_TYPES } from './textlex.js';
import { FOCUS_NAMES } from './focus.js';

/* ==================== 조정용 상수 ==================== */
const TREND_WINDOW_MS = 30000;   // 추세를 보는 구간: 최근 30초
const TREND_SAMPLE_MS = 1000;    // 1초마다 V 표본
const TREND_MIN_SAMPLES = 10;    // 표본이 10개(약 10초)보다 적으면 "알 수 없음"
const TREND_DELTA = 0.15;        // 30초 동안 V가 이만큼 이상 바뀌면 오름/내림으로 본다(회귀 기울기 × 30초)
const UNKNOWN = '알 수 없음';

const MODE_NAMES = { weather: '마음 날씨', focus: '집중 모드', dictionary: '감정 사전', timeline: '마음 일지' };

/* ---------- 마음 이름 붙이기 제안 조건 (8단계) ----------
   ① 감정을 말로 표현하기 어려워할 때("그냥 힘들어", "모르겠어" 등) ② 같은 날씨가 오래 이어질 때.
   같은 제안은 3분 안에 다시 하지 않는다. 위기 표현이 있으면 제안하지 않는다. */
export const LABEL_COOLDOWN_MS = 3 * 60 * 1000;
export const LONG_WEATHER_MS = 5 * 60 * 1000;   // 안개가 아닌 같은 날씨가 5분 이상
const VAGUE_RE = /그냥\s*(힘들|그래|싫|별로|우울|짜증)|모르겠|잘\s*모르|뭔지\s*모르|어떤\s*기분인지|말로\s*(못|잘\s*못|표현)|설명(을|하기)?\s*(못|어렵|힘들)|복잡해|뒤죽박죽|머리가\s*복잡|애매해|이상한\s*기분|기분이\s*이상/;
let lastLabelSuggestAt = -Infinity;
export function markLabelSuggested(now = Date.now()) { lastLabelSuggestAt = now; }
// 9-3: 구름이 개입 3단계(감정 사전 제안)도 같은 3분 쿨다운을 쓴다(대화 제안과 연달아 나오지 않게)
export function labelCooldownOk(now = Date.now()) { return now - lastLabelSuggestAt >= LABEL_COOLDOWN_MS; }
export function isVagueFeeling(text = '') { return VAGUE_RE.test(text); }
// 반환: 'vague' | 'longWeather' | null (null이면 제안하지 않음)
export function labelSuggestReason(lastText, crisis, em = state.emotion, now = Date.now()) {
  if (crisis || now - lastLabelSuggestAt < LABEL_COOLDOWN_MS) return null;
  if (isVagueFeeling(lastText)) return 'vague';
  if (em.weather !== 'fog' && em.weatherSince && now - em.weatherSince >= LONG_WEATHER_MS) return 'longWeather';
  return null;
}
let trackedWeather = null;
// 깨우는 친구형: 집중 상태가 "졸림"으로 확정된 뒤(이미 3초 히스테리시스) 5초 더 이어지면 쓴다
export const WAKE_MIN_MS = 5000;
/* ===================================================== */

/* ---------- 페르소나 표 (사용자 설계: 날씨 → 말투와 속도만) ----------
   페르소나는 "어떻게 말할지"만 정한다. 무엇을 말할지(공부로 이끌지 등)는 대화 단계 규칙이 정한다. */
export const PERSONAS = {
  // 불일치(isIncongruent)일 때 날씨 페르소나보다 먼저 쓴다 (사용자 설계: 다름을 지적하지 않고 먼저 안아 주기)
  deep: {
    name: '깊은 공감형',
    weather: null,
    tone: '천천히, 부드럽게 말한다. 먼저 사용자의 말을 그대로 받아 안아 준 뒤, 표정과 다른 점은 "~해 보이기도 해요"처럼 단정 없이 살짝만 언급하고, 둘 다 진짜일 수 있다고 인정한다. 마지막에 어떤 마음이 더 큰지 묻는다. 표정 묘사는 아래 [불일치 유형]이 허용하는 표현만 쓴다.',
    avoid: '"표정이랑 말이 다르네요", "거짓말", "솔직하게 말해 보세요", "사실은 ~하시죠?"처럼 다름을 지적·추궁하는 말, 억지로 "괜찮아요"라고 하기, 진단',
  },
  // 졸림(focusState = drowsy)이 이어질 때 날씨 페르소나보다 먼저, 깊은 공감형보다는 나중 (9-1단계, PLAN 3.6)
  wake: {
    name: '깨우는 친구형',
    weather: null,
    tone: '옆자리 친구처럼 짧고 가볍게 말한다. 한 문장 25자 안팎. 사용자의 말에 먼저 짧게 반응한 뒤, 스트레칭·물 마시기·자세 바꾸기·잠깐(1분) 눈 감고 쉬기 중 딱 하나만 가볍게 권한다.',
    avoid: '"졸지 마세요", "정신 차려요", "또 졸았어요?"처럼 야단치거나 자책하게 하는 말, 제안 여러 개 한꺼번에, 수면 부족·피로 같은 진단, 표정·눈 감김 수치 언급',
  },
  coach: {
    name: '차분한 코치형',
    weather: 'storm',
    tone: '차분하고 짧게 말한다. 한 문장 20~25자 안팎, 서두르지 않는 느낌.',
    avoid: '"진정하세요", "화내지 마세요", "별거 아니에요", "빨리", "얼른", 느낌표',
  },
  comfort: {
    name: '따뜻한 위로형',
    weather: 'rain',
    tone: '따뜻하고 천천히 말한다. 부드러운 말끝(~겠어요, ~해도 괜찮아요), 한 문장 40자 안팎.',
    avoid: '"힘내세요!", "기운 내요", "다들 그래요", 남과 비교하기',
  },
  focus: {
    name: '집중 안내형',
    weather: 'breeze',
    tone: '편안한 친구처럼 담백하게 말한다. 한 문장 30자 안팎.',
    avoid: '과장된 칭찬, 딱딱한 안내문 말투, 압박하는 말',
  },
  energy: {
    name: '활력 유지형',
    weather: 'sunny',
    tone: '밝고 가볍게 말한다. 한 문장 30자 안팎, 느낌표는 많아야 1개.',
    avoid: '"완벽해요", 과한 들뜸, 기분을 깎아내리는 말',
  },
  explorer: {
    name: '질문으로 확인하는 탐색형',
    weather: 'fog',
    tone: '질문 위주로 말한다. 짧게 받아 주고 열린 질문으로 마음을 확인한다.',
    avoid: '감정을 단정하는 말, 한 번에 질문 여러 개 하기',
  },
};

const WEATHER_TO_PERSONA = { storm: 'coach', rain: 'comfort', breeze: 'focus', sunny: 'energy', fog: 'explorer' };

// 날씨(히스테리시스를 거친 확정 날씨)로 페르소나를 고른다. 안개는 원인과 상관없이 탐색형.
// 불일치(메시지를 보낼 때 판정)면 깊은 공감형이 날씨보다 우선한다.
// 우선순위: 불일치(깊은 공감형) > 졸림이 이어짐(깨우는 친구형) > 날씨
export function isDrowsySustained(focus = state.focus, now = performance.now()) {
  return focus?.state === 'drowsy' && focus.since !== null && focus.since !== undefined && now - focus.since >= WAKE_MIN_MS;
}

export function choosePersona(em = state.emotion, focus = state.focus, now = performance.now()) {
  if (em.isIncongruent) return 'deep';
  if (isDrowsySustained(focus, now)) return 'wake';
  return WEATHER_TO_PERSONA[em.weather] ?? 'explorer';
}

/* ---------- 사용자 글 간이 분류 (한국어 키워드, 오프라인 답변과 대화 단계에 같이 쓴다) ----------
   순서가 우선순위다(예: "시험 망쳐서 슬퍼"는 망침보다 슬픔을 먼저 본다). */
export const TEXT_CATEGORIES = [
  { key: 'sad', name: '슬픔', negative: true, re: /슬퍼|슬프|우울|눈물|울었|울고|울 것|속상|서러|외로|안\s*좋|별로|최악/ },
  { key: 'tired', name: '지침', negative: true, re: /힘들|힘드|지쳐|지친|지침|피곤|졸려|졸리|기운\s*없|녹초|번아웃/ },
  { key: 'angry', name: '화남', negative: true, re: /화나|화가|화났|짜증|열받|빡치|억울|싫어/ },
  { key: 'anxious', name: '불안', negative: true, re: /불안|걱정|떨려|떨리|긴장|무서|두려|초조|막막/ },
  { key: 'failed', name: '아쉬움', negative: true, re: /망쳤|망했|망침|못\s*봤|못봤|실수|떨어졌|틀렸|못\s*했/ },
  { key: 'happy', name: '기쁨', negative: false, re: /기뻐|기쁘|기뻤|좋아|좋았|좋다|좋네|좋은데|좋더라|좋은\s*(소식|일)(?!.{0,8}(없|아니))|기쁜|기쁨|행복|신나|신난|신났|즐거|즐겁|재밌|재미있|잘\s*(봤|했|됐|돼|나왔|끝났)|잘봤|잘했|잘됐|합격|붙었|성공|해냈|당첨|뽑혔|다행|칭찬\s*(을\s*)?(받|들)(았|었)|(장학금|선물|상을)\s*받(았|게)|뿌듯|설레/ },
  { key: 'greeting', name: '인사', negative: false, re: /^(안녕|하이|hi|hello|반가|ㅎㅇ)|안녕하세요/i },
];
const OTHER_CATEGORY = { key: 'other', name: '기타', negative: false };

const STUDY_RE = /공부|과제|시험|숙제|레포트|리포트|발표|강의|수업|복습|예습|중간고사|기말|퀴즈|문제\s*풀|진도|자격증/;
const HELP_RE = /어떻게|도와|도움|방법|추천|뭐\s*하지|뭘\s*해|할까|알려\s*줘|알려줘|조언/;

export function classifyText(text = '') {
  return TEXT_CATEGORIES.find((c) => c.re.test(text)) ?? OTHER_CATEGORY;
}

const STAGE_NAMES = { greeting: '첫 인사', listening: '이야기 듣기', suggest: '정리·제안' };
const NEGATIVE_LISTEN_TURNS = 2; // 부정 표현이 나온 첫 1~2턴은 공부 제안 금지
const STABLE_TURNS = 3;          // 3턴 이상 지나고 감정이 안정되면 제안 가능

// userTexts: 이번 메시지까지 포함한 사용자 글 목록(오래된 것 → 최신)
export function analyzeConversation(userTexts = [], crisis = false) {
  const turns = userTexts.length;
  const last = userTexts[turns - 1] ?? '';
  const category = classifyText(last);
  let negStreak = 0; // 최근부터 거꾸로 센 연속 부정 턴 수
  for (let i = turns - 1; i >= 0 && classifyText(userTexts[i]).negative; i -= 1) negStreak += 1;
  const studyTalk = STUDY_RE.test(last);
  const helpAsked = HELP_RE.test(last);

  const earlyNegative = category.negative && negStreak <= NEGATIVE_LISTEN_TURNS;
  // 안정 조건만으로는 연달아 제안하지 않는다(바로 앞 턴이 이미 제안 단계였다면 이번엔 듣기)
  const prevStage = turns > 1 ? analyzeConversation(userTexts.slice(0, -1)).stage : null;
  const stable = turns >= STABLE_TURNS && !category.negative && prevStage !== 'suggest';
  const suggestionAllowed = !crisis && !earlyNegative && (studyTalk || helpAsked || stable);

  let stage = 'listening';
  if (suggestionAllowed) stage = 'suggest';
  else if (!crisis && turns <= 1 && !category.negative) stage = 'greeting';

  return { turns, category, studyTalk, helpAsked, suggestionAllowed, stage, stageName: STAGE_NAMES[stage], lastText: last, crisis };
}

/* ---------- 최근 30초 쾌(V) 추세 ---------- */
const vSamples = []; // { t, v }
let trendTimer = 0;

function sampleTrend() {
  const now = performance.now();
  const v = state.emotion.valence;
  if (v !== null && Number.isFinite(v)) vSamples.push({ t: now, v });
  while (vSamples.length && now - vSamples[0].t > TREND_WINDOW_MS) vSamples.shift();
  state.emotion.trend = computeTrend(vSamples);
  state.emotion.persona = choosePersona();
  if (state.emotion.weather !== trackedWeather) {
    trackedWeather = state.emotion.weather;
    state.emotion.weatherSince = Date.now();
  }
}

// 최소제곱 기울기(V/초) × 30초 = 구간 동안의 변화량
export function computeTrend(samples) {
  if (samples.length < TREND_MIN_SAMPLES) return null;
  const t0 = samples[0].t;
  const n = samples.length;
  let sx = 0; let sy = 0; let sxx = 0; let sxy = 0;
  for (const { t, v } of samples) {
    const x = (t - t0) / 1000;
    sx += x; sy += v; sxx += x * x; sxy += x * v;
  }
  const den = n * sxx - sx * sx;
  if (den === 0) return 'flat';
  const change = ((n * sxy - sx * sy) / den) * (TREND_WINDOW_MS / 1000);
  if (change >= TREND_DELTA) return 'up';
  if (change <= -TREND_DELTA) return 'down';
  return 'flat';
}

const TREND_NAMES = { up: '오르는 중', down: '내리는 중', flat: '비슷함' };

export function startTrendTracker() {
  if (trendTimer) return;
  sampleTrend();
  trendTimer = setInterval(sampleTrend, TREND_SAMPLE_MS);
}

/* ---------- 프롬프트에 넣을 변수 묶음 (패널 표시와 프롬프트가 같은 값을 쓰게 한 번에 만든다) ---------- */
const TEXT_SOURCE_NAMES = { dict: '사전', gemini: 'Gemini' };

/* ---------- 불일치 유형별 이름과 지침 (사용자 설계: 실제 표정과 모순되는 표현 금지) ---------- */
export const INCONGRUENCE_TYPES = {
  masking: {
    name: '밝은 표정 + 힘든 말',
    guide: 'masking: 표정은 밝은데(웃음) 말은 힘들다. "웃고 있어도 속은 다를 수 있어요"처럼 웃음을 언급해도 된다. 예: "말씀에는 무거운 마음이 담겨 있는데 표정은 조금 밝아 보이기도 해요. 둘 다 진짜일 수 있어요."',
  },
  calm: {
    name: '잔잔한 표정 + 힘든 말',
    guide: 'calm: 표정은 잔잔한(무표정에 가까운)데 말은 힘들다. "표정에는 잘 안 드러나도 안에서는 무거울 수 있어요"처럼 말한다. 웃음·밝음·미소는 절대 언급하지 않는다.',
  },
  reverse: {
    name: '무거운 표정 + 괜찮다는 말',
    guide: 'reverse: 표정은 무거운데 말은 괜찮다고 한다. "괜찮다고 하셨지만 표정은 조금 지쳐 보이기도 해요"처럼 말하고, 억지로 괜찮다고 맞장구치지 않는다. 웃음·밝음은 언급하지 않는다.',
  },
  weak: {
    name: '약한 불일치',
    guide: 'weak: 차이가 뚜렷한 모양은 아니다. 표정을 구체적으로 묘사하지 말고 "말씀과 표정에서 조금 다른 마음이 느껴지기도 해요" 정도로만 말한다.',
  },
};

const fmtSigned = (x) => {
  if (x === null || x === undefined || !Number.isFinite(x)) return UNKNOWN;
  const r = Math.round(x * 100) / 100; // −0.00이 나오지 않게 반올림 후 부호를 정한다
  if (r === 0) return '0.00';
  return `${r > 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}`;
};

// 집중 상태 → 프롬프트 문구 (숫자만, "추정"임을 함께 적는다)
export function focusSignals(f = state.focus) {
  const known = f && f.state !== 'unknown';
  const conf = f?.confusion ?? { active: false, count5m: 0 };
  return {
    focusState: known ? FOCUS_NAMES[f.state] : UNKNOWN,
    focusStateKey: f?.state ?? 'unknown',
    focusScore: known && typeof f.score === 'number' ? `${f.score} (0~100, 추정)` : UNKNOWN,
    confusion: known
      ? `${conf.active ? '지금 보임' : '지금은 없음'}, 최근 5분 ${conf.count5m}회 (눈썹 찌푸림+눈 가늘게 뜸이 3초 이상 이어진 표정 신호일 뿐, 이해도가 아님)`
      : UNKNOWN,
    confusionActive: known && !!conf.active,
    confusionCount: known ? conf.count5m : 0,
  };
}

export function collectSignals(em = state.emotion, convo = analyzeConversation()) {
  const hasFace = em.currentEmotion !== null && em.source !== null;
  const personaKey = choosePersona(em);
  const fs = focusSignals();
  return {
    currentEmotion: hasFace ? EMOTION_NAMES[em.currentEmotion] : UNKNOWN,
    confidence: hasFace ? em.confidence.toFixed(2) : UNKNOWN,
    lowConfidence: !hasFace || em.confidence < LOW_CONFIDENCE,
    valence: fmtSigned(em.valence),
    arousal: fmtSigned(em.arousal),
    weather: WEATHER_NAMES[em.weather] ?? UNKNOWN,
    ambiguousValence: !!em.ambiguousValence,
    trend: em.trend ? TREND_NAMES[em.trend] : UNKNOWN,
    personaKey,
    persona: PERSONAS[personaKey].name,
    mode: MODE_NAMES[state.app.mode] ?? UNKNOWN,
    conversationStage: convo.stageName,
    stageKey: convo.stage,
    userTurns: convo.turns,
    textCategory: convo.category.name,
    textCategoryKey: convo.category.key,
    suggestionAllowed: convo.suggestionAllowed,
    helpAsked: !!convo.helpAsked,
    saidOkay: /괜찮/.test(convo.lastText ?? ''),
    labelReason: labelSuggestReason(convo.lastText ?? '', !!convo.crisis, em),
    // 텍스트 감정과 불일치 (textemotion.js가 메시지를 보낼 때 채움)
    textEmotion: em.textEmotion ?? UNKNOWN,
    textValence: fmtSigned(em.textValence),
    occType: em.occType ?? UNKNOWN,
    textSource: TEXT_SOURCE_NAMES[state.text?.source] ?? UNKNOWN,
    textReason: state.text?.reason ?? UNKNOWN,
    textNote: state.text?.note ?? '',
    isIncongruent: em.isIncongruent ? 'true' : 'false',
    incongruent: !!em.isIncongruent,
    incongruenceType: em.incongruenceType ?? '없음',
    incongruenceTypeKey: em.incongruenceType,
    incongruenceTypeName: INCONGRUENCE_TYPES[em.incongruenceType]?.name ?? '없음',
    incongruenceGap: em.incongruenceGap === null || em.incongruenceGap === undefined ? UNKNOWN : em.incongruenceGap.toFixed(2),
    faceVAtSend: fmtSigned(em.faceVAtSend),
    textV: fmtSigned(em.textV),
    textVNum: em.textV,
    incongruenceReason: em.incongruenceReason ?? UNKNOWN,
    surpriseDirection: em.surpriseDirection,
    // 집중 상태 (focus.js, 9-1단계). 카메라가 꺼졌거나 정보가 부족하면 "알 수 없음"
    ...fs,
    // 포기 위험 점수는 9-3단계에서 연결
    riskScore: UNKNOWN,
  };
}

/* ---------- 동적 System Prompt (PLAN 4 템플릿 + 공감 우선 규칙) ---------- */
const STAGE_GUIDE = {
  greeting: '첫 인사: 반갑게 받아 주고, 오늘 하루나 지금 기분을 묻는 열린 질문을 한다. 공부·휴식 제안은 하지 않는다.',
  listening: '이야기 듣기: 사용자의 말에 공감하고, 감정의 이름을 묻거나 이야기를 더 들으려는 질문을 한다. 공부·과제·휴식 제안은 하지 않는다.',
  suggest: '정리·제안: 사용자의 말에 먼저 반응한 뒤, 상황에 맞는 공부 또는 휴식 제안을 딱 한 가지만 한다(예: 25분 타이머로 한 가지만 하기, 가장 작은 할 일 하나 고르기, 5분 쉬고 물 마시기, 천천히 숨 고르기).',
};

export function buildSystemPrompt(s = collectSignals()) {
  const p = PERSONAS[s.personaKey];
  const lines = [
    '[역할] 너는 시험기간 대학생의 공부 메이트 "구름이"다. 공부 메이트이면서, 먼저 이야기를 들어 주는 친구다. 전문 상담가가 아니다. 어떤 감정이든 공부로 바로 연결하지 않는다.',
    '[현재 정서 상태 — 매 요청마다 갱신, 표정은 보조 정보]',
    `- 표정 감정: ${s.currentEmotion} (확신도 ${s.confidence})`,
    `- Valence ${s.valence}, Arousal ${s.arousal} → 마음 날씨: ${s.weather}`,
    `- 놀람의 쾌/불쾌 방향 모호(ambiguousValence): ${s.ambiguousValence ? '예' : '아니오'}`,
    `- 공부 상태: ${s.focusState}, 집중도 ${s.focusScore}, 혼란 신호 ${s.confusion}, 포기 위험 ${s.riskScore}, 현재 모드: ${s.mode}`,
    `- 텍스트 감정 textEmotion: ${s.textEmotion}, textValence: ${s.textValence}, occType(OCC 평가): ${s.occType} (출처: ${s.textSource}), 글 키워드 간이 분류: ${s.textCategory}`,
    `- 표정-텍스트 불일치 isIncongruent: ${s.isIncongruent}, incongruenceType: ${s.incongruenceType}, incongruenceGap: ${s.incongruenceGap} (전송 직전 3초 표정 V ${s.faceVAtSend} vs 말 V ${s.textV}; 판정: ${s.incongruenceReason})`,
    `- 최근 30초 쾌(V) 변화: ${s.trend}`,
    `[대화 단계] conversationStage: ${s.conversationStage} (사용자 ${s.userTurns}번째 말)`,
    `- ${STAGE_GUIDE[s.stageKey]}`,
    '[응답 우선순위]',
    '1. 사용자가 방금 쓴 말의 내용과 감정에 먼저 반응한다(공감하거나 되묻기).',
    '2. 표정 신호는 보조 정보로만 쓴다. 사용자의 말과 표정이 달라 보여도 사용자의 말을 우선한다. 다르다고 단정하지 말고 부드럽게 언급한다(예: "말씀과 표정에서 조금 다른 마음이 느껴지기도 해요. 어떤 마음인지 더 말해 줄래요?"). 표정을 묘사할 때는 실제 표정과 맞는 말만 쓴다.',
    `3. 공부·휴식 제안은 마지막 순서이고, 대화 단계가 "정리·제안"일 때만 한 가지 한다. 지금은 ${s.suggestionAllowed ? '제안해도 된다(한 가지만).' : '제안하지 않는다.'}`,
    `[페르소나 — 말투와 속도만] ${p.name}: ${p.tone}`,
    `- 쓰지 말 것: ${p.avoid}`,
  ];

  if (s.incongruent) {
    lines.push(
      '[불일치 지침 — 이번 답에서 가장 먼저 지킨다] 사용자의 말과 표정이 다르게 읽혔다(표시 규칙: 사람은 감정을 숨기거나 다르게 말하기도 한다).',
      '- 사용자의 말을 우선하되, 표정과 다름을 단정 없이 부드럽게 언급하고("~해 보이기도 해요"), 어떤 마음이 큰지 묻는다.',
      '- 다름을 지적하거나 캐묻지 않는다. 둘 다 진짜일 수 있다고 먼저 인정한다.',
      '- 억지로 괜찮다고 하지 않는다("괜찮아질 거예요", "다 잘될 거예요" 금지). 진단 금지.',
      `[불일치 유형] ${INCONGRUENCE_TYPES[s.incongruenceTypeKey]?.guide ?? INCONGRUENCE_TYPES.weak.guide}`,
      '- 표정에 대한 표현은 incongruenceType이 허용하는 것만 쓸 것(예: calm에서 "웃고 있다"고 말하지 말 것, reverse에서 "밝아 보인다"고 말하지 말 것). 실제 표정과 모순되는 표현은 쓰지 않는다.',
    );
  }
  if (s.ambiguousValence && s.surpriseDirection) {
    lines.push(
      `[놀람 확인] 표정은 놀람인데 좋고 싫음이 모호했다. 사용자의 말로 보면 ${s.surpriseDirection === 'positive' ? '좋은 놀람' : '당황스러운 놀람'} 쪽이다. 다시 묻지 말고 그 방향에 맞춰 반응한다.`,
    );
  } else if (s.ambiguousValence) {
    lines.push(
      '[놀람 확인] 표정은 놀람인데 좋은 놀람인지 당황한 것인지 알 수 없다. 사용자의 말에서 답을 알 수 없고 아직 묻지 않았다면 이렇게 되묻는다: "놀란 것 같아요. 좋은 놀람이에요, 아니면 당황스러운 쪽이에요?" 답을 들은 뒤에는 그 답에 맞춰 이어 간다.',
    );
  }
  if (s.personaKey === 'wake') {
    lines.push(
      '[졸림 지침] 몸의 신호(눈 감김·하품)로 보면 지금 졸린 상태로 추정된다. 추정일 뿐이니 "졸고 있네요"처럼 단정하지 말고, 필요하면 "조금 나른해 보이기도 해요"처럼 추정으로만 말한다.',
      '- 사용자의 말에 먼저 짧게 반응한 뒤, 스트레칭·물 마시기·자세 바꾸기·잠깐 눈 감고 쉬기 중 하나만 가볍게 권한다(대화 단계와 상관없이 이 한 가지는 허용). 사용자가 힘든 이야기를 하고 있으면 공감을 먼저 길게 하고 권유는 부드럽게.',
      '- 야단치거나 자책하게 하지 않는다("또 졸았네요", "집중하세요" 금지). 수면·건강 상태를 진단하지 않는다.',
    );
  }
  if (s.confusionActive || s.confusionCount > 0) {
    lines.push('[혼란 신호] 표정에 혼란을 시사하는 신호가 보였다. 이것은 이해도가 아니다. "이해 못 하셨네요", "어려우시죠?"처럼 단정하지 말고, 필요해 보이면 "막히는 부분이 있으면 같이 쪼개 볼까요?"처럼 가볍게 묻기만 한다.');
  }
  if (s.lowConfidence) {
    lines.push('[표정 신뢰도] 표정 정보가 없거나 확신도가 낮다. 표정을 근거로 말하지 말고 사용자가 쓴 글에만 반응한다.');
  }

  if (s.labelReason) {
    lines.push(
      `[감정 이름 붙이기 제안 가능] ${s.labelReason === 'vague' ? '사용자가 지금 감정을 말로 표현하기 어려워하는 것 같다("그냥 힘들어", "모르겠어" 등).' : '같은 마음 날씨가 오래 이어지고 있다.'}`,
      '- 먼저 공감하고, 원하면 감정에 이름을 붙여 보는 활동을 부드럽게 한 번만 권할 수 있다(예: "지금 마음에 이름을 붙여 보면 조금 정리될 수도 있어요"). 강요하지 않는다.',
      '- 권했다면 출력 JSON의 suggestTool을 "affectLabel"로 한다. 화면에는 글자가 아니라 버튼으로 보인다.',
    );
  }

  lines.push(
    '[규칙]',
    '1. 3문장 이내로 답하고, 매번 질문 하나로 끝내서 대화가 이어지게 한다.',
    '   질문(물음표)은 답 전체에서 마지막 문장 하나뿐이다. 제안을 질문형("~해 볼까요?")으로 했다면 그것이 그 하나이고, 앞에 다른 질문을 붙이지 않는다.',
    '2. 존댓말(해요체)만 쓴다. 반말은 쓰지 않는다.',
    '3. 진단·판정·의학적 판단을 하지 않는다. "우울해 보여요", "불안 장애 같아요", "번아웃이에요"처럼 상태를 단정하는 말을 쓰지 않는다.',
    '4. 표정 정보는 사실이 아니라 추정이다. "표정으로는 ~처럼 읽혀요", "~일 수도 있겠어요"처럼 추정으로 말한다. V·A·확신도 같은 수치는 직접 말하지 않는다.',
    '5. 사용자보다 한 단계 안정되고 따뜻한 말투로 이끈다. 무리하게 밝게 굴지 않는다.',
    '6. 자해·자살·극단적 표현(예: "죽고 싶다", "사라지고 싶다", "삶을 끝내고 싶다")이 보이면 다른 규칙보다 먼저, 공감한 뒤 자살예방상담전화 109 또는 정신건강위기상담전화 1577-0199(24시간)에 연락하도록 안내한다. 이때는 공부 제안을 하지 않는다. 다만 "다 그만두고 싶다", "포기하고 싶다"처럼 시험·공부에서 흔한 말은 위기로 단정하지 말고 공감으로 받는다.',
    '7. 목소리, 말투의 억양, 어조, 말하는 속도처럼 이 앱이 받지 않는 정보는 말하지 마. 사용자가 쓴 글의 내용과 표정 신호로만 말해.',
    // 8단계 보정: 메시지 하나에 Gemini 1번. 답변과 함께 사용자 글의 감정(OCC)도 받는다
    '[출력] JSON 하나만 출력한다. 마크다운, 코드 블록, 다른 글은 쓰지 않는다.',
    '{"reply": "구름이의 답변(위 규칙대로, 마크다운·목록 없이)", "textEmotion": "...", "textValence": 0.0, "occType": "...", "suggestTool": null}',
    `- textEmotion: 사용자가 방금 쓴 글의 감정. ${TEXT_EMOTIONS.join(' | ')} 중 하나`,
    '- textValence: 그 글의 쾌(-1 매우 불쾌 ~ +1 매우 쾌). 부정어("안 슬퍼", "기쁘지 않아"), 강조어, 반어, 이모티콘(ㅠㅠ, ㅋㅋ)을 고려한다.',
    `- occType: 다음 중 하나를 글자 그대로: ${OCC_TYPES.join(' | ')} (사건의 결과 = 일어난 일에 대한 기쁨/슬픔, 행위자의 행동 = 나 또는 남의 행동에 대한 자부심/수치/칭찬/비난, 대상의 속성 = 사물·사람에 대한 호감/혐오, 미래 전망 = 앞으로 일어날 일에 대한 희망/두려움)`,
    s.suggestionAllowed
      ? `- suggestTool: 제안에 어울리는 도구가 있을 때만 "breathing" | "music" | "cheer"${s.labelReason ? ' | "affectLabel"' : ''} 중 하나, 없으면 null`
      : s.labelReason
        ? '- suggestTool: 위 [감정 이름 붙이기 제안 가능]에 따라 권했을 때만 "affectLabel", 아니면 null'
        : '- suggestTool: 항상 null',
  );
  return lines.join('\n');
}
