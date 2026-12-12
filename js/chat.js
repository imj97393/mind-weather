// Gemini 챗봇 "구름이" (REST generateContent, 브라우저에서 직접 호출)
// API 키는 코드에 넣지 않는다. 화면에서 입력 → sessionStorage(기본) 또는 localStorage(사용자 선택).
// 키는 요청 헤더(x-goog-api-key)에만 쓰고, 콘솔·화면·패널에 절대 내보내지 않는다.
// 서버로 가는 것: 동적 System Prompt(감정 숫자 변수) + 사용자가 쓴 글 + 구름이의 이전 답. 영상·이미지·랜드마크는 보내지 않는다.
import { collectSignals, buildSystemPrompt, analyzeConversation, PERSONAS, markLabelSuggested } from './persona.js';
import { state } from './state.js';
import { hasCrisisSignal, CRISIS_MESSAGE } from './crisis.js';
import { budgetCheck, recordCall, markDayExhausted, remainingToday, budgetRows, LOW_BUDGET } from './quota.js';

/* ==================== 설정 상수 ==================== */
// 모델 목록은 이 배열 하나로 관리한다(우선순위 순). 2026-12-12 공식 문서(aistudio.google.com/docs/models)에서 이름 확인.
// 사용자 결정: 3.8-flash가 느려서 3.6-flash를 앞에 둔다. 메시지마다 "마지막으로 성공한 모델"을 먼저 시도하고, 쉬는 중인 모델은 건너뛴다.
// Flash-Lite(gemini-3.5-flash-lite 등, Stable)는 공식 문서에서 무료 등급 한도가 더 넉넉하다는 숫자를 확인하지 못해 넣지 않았다
// (모델별 한도표는 로그인해야 보이는 aistudio.google.com/rate-limit에만 있음, 2026-12-12 확인).
// 무료 등급 한도는 모델당 RPM 5·RPD 20(사용자가 비율 제한 페이지에서 확인). 호출 예산은 js/quota.js(분당 4·하루 18로 여유).
// Gemini 4 Hydrogen: 모델 목록 GET으로 정확한 이름과 generateContent 지원을 아직 확인하지 못해 넣지 않았다.
//   연결 테스트 ③이 목록에서 찾아 이름을 보여 준다. 확인되면 이 배열의 세 번째에 넣는다.
export const GEMINI_MODELS = ['gemini-3.6-flash', 'gemini-3.8-flash'];
export const GEMINI_MODEL = GEMINI_MODELS[0];    // 진단·표시용 별칭(첫 번째 후보)
export const FALLBACK_MODEL = GEMINI_MODELS[1];  // 진단·표시용 별칭(두 번째 후보)
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const HISTORY_TURNS = 6;          // 최근 대화 6턴(사용자·구름이 한 쌍 = 1턴)을 함께 보낸다
const REQUEST_TIMEOUT_MS = 25000; // 기본 대기(진단 밖에서는 아래 메시지 예산이 우선)
// 메시지 하나의 요청 규칙 (8단계 보정): 평소 1회, 최대 2회. 첫 시도 12초, 두 번째 8초, 합계 20초. 두 모델을 동시에 부르지 않는다.
const MAX_REQUESTS_PER_MESSAGE = 2;
const FIRST_TRY_MS = 12000;
const SECOND_TRY_MS = 8000;
const MESSAGE_BUDGET_MS = 20000;
// 쉬는 시간: 분당 한도면 retryDelay(없으면 60초), 연속 429면 2분 → 5분 → 10분(최대). 일일 한도면 이번 세션 내내. 시간 초과면 30초.
const MINUTE_REST_DEFAULT_MS = 60000;
const MINUTE_REST_STEPS_MS = [null, 2 * 60000, 5 * 60000, 10 * 60000];
const MAX_REST_MS = 10 * 60000;
const TIMEOUT_REST_MS = 30000;
const QUOTA_TEXT = '한도 때문에 잠시 쉬어 가요.';
// 호출 예산(js/quota.js)이 없을 때: 요청을 보내지 않고 오프라인으로 답한다
export const BUDGET_DAY_TEXT = '오늘 무료 AI 호출 한도를 거의 다 썼어요. 오프라인 모드로 이어 갈게요.';
export const BUDGET_MINUTE_TEXT = '잠깐 쉬어 갈게요. AI 호출이 1분 안에 몰려서 이번 답은 오프라인으로 해요.';
const DAY_TEXT = '이 모델은 오늘 한도를 다 썼어요. 내일 다시 시도해 주세요.';
export const MIN_CALL_GAP_MS = 3000; // 생성 요청 사이 최소 간격 3초
const CHAT_MAX_OUTPUT_TOKENS = 512;  // 구름이 답변(3문장 + JSON 몇 칸). 생각 토큰도 여기에 포함된다 (이전 1024)
const CHAT_THINKING = 'minimal';     // 답변은 모델이 받는 가장 낮은 생각 단계로 (3.6 = minimal, 3.8 = low)
const MAX_OUTPUT_TOKENS = 1024;   // 생각(thinking) 토큰도 여기에 포함되므로 넉넉히
const THINKING_LEVEL = 'low';     // 짧은 대화라 생각은 적게(응답 속도 우선). REST 값은 소문자(공식 문서 예시)

// 모델별로 지원하는 thinkingLevel (공식 문서 aistudio.google.com/docs/thinking 표, 2026-12-12 확인).
// 지원하지 않는 값을 보내면 400이 날 수 있다. 예: gemini-3.8-flash는 minimal 불가. thinkingBudget과 thinkingLevel을 함께 보내도 400.
const THINKING_LEVELS = {
  'gemini-3.8-flash': ['low', 'medium', 'high'],
  'gemini-3.6-flash': ['minimal', 'low', 'medium', 'high'],
};
// 이 모델이 받는 값으로 바꿔 준다. 표에 없는 모델은 minimal만 low로 낮춘다(minimal은 일부 모델이 거부해서).
export function thinkingLevelFor(model, wanted) {
  const ok = THINKING_LEVELS[model];
  if (!ok) return wanted === 'minimal' ? 'low' : wanted;
  return ok.includes(wanted) ? wanted : ok[0];
}
// 400(thinking 관련)을 받아서 "생각 설정 없이" 보내기로 배운 모델. 이 탭이 열려 있는 동안만 기억한다.
const noThinkingConfig = new Set();
/* ================================================== */

const KEY_NAME = 'mw_gemini_key';

export function loadApiKey() {
  return (sessionStorage.getItem(KEY_NAME) || localStorage.getItem(KEY_NAME) || '').trim();
}

export function isKeyRemembered() {
  return localStorage.getItem(KEY_NAME) !== null;
}

export function saveApiKey(key, remember) {
  clearApiKey();
  const clean = String(key).trim(); // 붙여 넣을 때 딸려 온 앞뒤 공백·줄바꿈 제거
  if (clean) (remember ? localStorage : sessionStorage).setItem(KEY_NAME, clean);
}

export function clearApiKey() {
  sessionStorage.removeItem(KEY_NAME);
  localStorage.removeItem(KEY_NAME);
}

/* ---------- 대화 기록 (이 탭 메모리에만, 저장하지 않음) ---------- */
const history = [];     // { role: 'user' | 'model', text }
let lastRequest = null; // 패널 표시용: { at, mode, model, note, signals, systemPrompt } — 키는 넣지 않는다

export function getLastRequest() { return lastRequest; }

/* ---------- 위기 표현: 목록과 판정은 js/crisis.js 한 곳에서 관리한다(마음 이름 붙이기와 같은 목록) ---------- */
export { hasCrisisSignal, CRISIS_MESSAGE };

/* ---------- 오프라인 답변: 사용자 글을 읽고 [공감] + (말투 문장 | 제안) + [더 듣는 질문] ----------
   감정 분류는 persona.js의 classifyText(키워드)와 같다. 페르소나는 말투 문장에만 반영한다. */
const OFFLINE_EMPATHY = {
  sad: ['마음이 많이 속상하셨겠어요.', '그런 일이 있으면 눈물이 날 만도 해요.', '슬픈 마음이 드는 건 자연스러운 일이에요.'],
  tired: ['오늘 정말 많이 애쓰셨나 봐요.', '지칠 만큼 버텨 온 하루였겠어요.', '몸도 마음도 무거운 날이 있죠.'],
  angry: ['화가 날 만한 일이었네요.', '그 상황이면 짜증이 나는 게 당연해요.', '마음이 많이 상하셨겠어요.'],
  anxious: ['걱정이 많이 되시는군요.', '떨리는 건 그만큼 중요한 일이라서일 수도 있어요.', '불안한 마음이 계속 맴돌면 많이 신경 쓰이죠.'],
  failed: ['기대만큼 안 돼서 많이 아쉬우셨겠어요.', '실수한 순간이 자꾸 떠오르면 마음이 무겁죠.', '열심히 했는데 결과가 아쉬우면 정말 허탈해요.'],
  happy: ['좋은 일이 있었나 봐요, 듣는 저도 기분이 좋아져요.', '와, 정말 잘됐네요.', '그 기분 오래 간직하시면 좋겠어요.'],
  greeting: ['반가워요, 와 주셔서 고마워요.', '안녕하세요, 저도 반가워요.', '어서 오세요, 오늘도 와 주셨네요.'],
  other: ['그렇군요, 말해 주셔서 고마워요.', '이야기 잘 들었어요.', '그런 일이 있었군요.'],
};
const OFFLINE_QUESTIONS = {
  sad: ['무슨 일이 있었는지 조금 더 들려줄래요?', '지금 그 마음에 이름을 붙인다면 어떤 단어일까요?', '언제부터 그런 마음이 들었어요?'],
  tired: ['오늘 가장 힘들었던 순간은 언제였어요?', '지금은 몸이 더 지친 쪽이에요, 마음이 더 지친 쪽이에요?', '요즘 쉬는 시간은 좀 있었어요?'],
  angry: ['어떤 부분이 가장 화가 났어요?', '그때 어떤 생각이 제일 먼저 들었어요?', '그 일 얘기를 조금 더 해 줄래요?'],
  anxious: ['가장 걱정되는 게 어떤 거예요?', '그 걱정은 언제 제일 커져요?', '지금 마음속에서 제일 큰 생각 하나만 말해 줄래요?'],
  failed: ['어떤 부분이 제일 아쉬웠어요?', '지금은 속상한 마음이 커요, 걱정되는 마음이 커요?', '그 일 얘기를 조금 더 들려줄래요?'],
  happy: ['어떤 일이었는지 더 자랑해 줄래요?', '그때 기분을 한 단어로 하면 뭐예요?', '오늘 제일 좋았던 순간은 언제였어요?'],
  greeting: ['오늘 하루는 어땠어요?', '요즘 마음은 어떤 날씨에 가까워요?', '지금 기분은 어때요?'],
  other: ['그때 마음은 어땠어요?', '조금 더 자세히 들려줄래요?', '지금 기분을 한 단어로 하면 뭐예요?'],
};
// 제안 단계(공부 이야기를 꺼냈거나, 도움을 청했거나, 3턴 이상 지나 안정됐을 때)에서만 쓰는 문장
const OFFLINE_SUGGESTIONS = [
  '시작이 막막하면 제일 작은 할 일 하나부터 골라 보는 것도 방법이에요.',
  '25분만 타이머를 맞추고 한 가지만 해 보는 것도 좋아요.',
  '중간에 5분씩 쉬면서 물 한 잔 마셔 가며 해도 충분해요.',
];
const OFFLINE_SUGGEST_QUESTIONS = ['지금 가장 먼저 하고 싶은 건 뭐예요?', '어떤 것부터 해 볼까요?', '오늘 어디까지 하면 마음이 편할 것 같아요?'];
// 페르소나 = 말투만: 공감 뒤에 붙이는 짧은 말투 문장 (빈 문자열이면 짧게 끝냄)
const OFFLINE_TONE = {
  coach: ['천천히 해도 괜찮아요.', '', '여기서 잠깐 숨 돌려도 돼요.'],
  comfort: ['천천히 말해 주셔도 괜찮아요.', '저는 여기서 기다리고 있을게요.', '편하게 털어놓으셔도 돼요.'],
  focus: ['편하게 이야기해 주세요.', '', '부담 없이 말해 주셔도 돼요.'],
  energy: ['', '말해 주셔서 좋아요.', ''],
  explorer: ['', '', ''],
};
const AMBIGUOUS_REPLY = '놀란 것 같아요. 좋은 놀람이에요, 아니면 당황스러운 쪽이에요?';
// 놀람이 모호했는데 말에서 방향이 보일 때 (되묻지 않고 말을 따른다)
const AMBIGUOUS_RESOLVED = {
  positive: '좋은 쪽으로 놀라셨나 봐요. 어떤 일이었는지 더 들려줄래요?',
  negative: '많이 당황스러우셨겠어요. 무슨 일이 있었는지 천천히 말해 줄래요?',
};

// 깊은 공감형 (표정-텍스트 불일치): 다름을 지적하지 않고 먼저 안아 준 뒤, 어떤 마음이 더 큰지 묻는다.
// 유형별로 실제 표정에 맞는 표현만 쓴다(사용자 설계). "웃고 있어도"·"밝아 보여도"는 masking에서만 쓴다.
export const OFFLINE_INCONGRUENT = {
  // masking: 표정은 밝음(V ≥ +0.3) + 말은 불쾌
  masking: [
    '말씀에는 무거운 마음이 담겨 있는데 표정은 조금 밝아 보이기도 해요. 둘 다 진짜일 수 있어요. 지금은 어떤 마음이 더 큰지 궁금해요.',
    '그런 마음이 드셨군요. 웃고 있어도 속은 다를 수 있죠. 지금 마음속에서 제일 큰 건 어떤 느낌이에요?',
    '힘든 마음을 꺼내 주셔서 고마워요. 웃고 있어도 안쪽은 지쳐 있을 수 있어요. 어느 쪽 마음이 더 크게 느껴져요?',
  ],
  // calm: 표정은 잔잔함(|V| < 0.3) + 말은 불쾌 — 웃음·밝음을 말하지 않는다
  calm: [
    '그런 마음이셨군요. 표정에는 잘 안 드러나도 안에서는 많이 무거울 수 있어요. 지금 어떤 마음이 제일 크게 느껴져요?',
    '말해 주셔서 고마워요. 겉으로는 잔잔해 보여도 속은 힘들 수 있죠. 그 마음을 조금 더 들려줄래요?',
    '표정에는 잘 안 드러나도 마음은 지쳐 있을 수 있어요. 둘 다 진짜일 수 있어요. 지금은 어떤 마음이 더 큰지 궁금해요.',
  ],
  // reverse: 표정은 무거움(V ≤ −0.3) + 말은 쾌
  reverse: [
    '괜찮다고 하셨지만 표정은 조금 지쳐 보이기도 해요. 둘 다 진짜일 수 있어요. 어떤 마음이 더 큰지 궁금해요.',
    '괜찮다고 말해 주셨네요. 그래도 표정은 조금 무거워 보여서, 억지로 괜찮지 않아도 된다고 말하고 싶어요. 지금 마음을 한 단어로 하면 뭐예요?',
    '좋은 마음도 있으시군요. 한편으로는 표정에 무거운 마음이 살짝 비치는 것 같기도 해요. 요즘 어떤 마음이 더 자주 들어요?',
  ],
  // weak: 그 밖의 불일치 — 표정을 구체적으로 묘사하지 않는다
  weak: [
    '말씀과 표정에서 조금 다른 마음이 느껴지기도 해요. 둘 다 진짜일 수 있어요. 지금은 어떤 마음이 더 큰지 궁금해요.',
    '이야기 들려주셔서 고마워요. 마음이 한 가지로만 정리되지 않을 때도 있죠. 지금 가장 크게 느껴지는 건 뭐예요?',
    '여러 마음이 같이 있을 수도 있겠어요. 천천히 말해 주셔도 괜찮아요. 어떤 마음부터 들려줄래요?',
  ],
};

const rotation = {};
function pick(name, list) { // 같은 목록은 돌려 가며 쓴다
  const i = rotation[name] ?? 0;
  rotation[name] = (i + 1) % list.length;
  return list[i];
}

function offlineReply(signals) {
  const cat = signals.textCategoryKey;
  if (signals.incongruent) { // 불일치면 날씨 페르소나보다 깊은 공감형이 먼저, 문장은 유형별
    const type = OFFLINE_INCONGRUENT[signals.incongruenceTypeKey] ? signals.incongruenceTypeKey : 'weak';
    return pick(`inc-${type}`, OFFLINE_INCONGRUENT[type]);
  }
  if (signals.ambiguousValence && signals.surpriseDirection) return AMBIGUOUS_RESOLVED[signals.surpriseDirection];
  if (signals.ambiguousValence && (cat === 'other' || cat === 'greeting')) return AMBIGUOUS_REPLY; // 글에 단서가 없을 때만 표정으로 되묻기
  const parts = [pick(`e-${cat}`, OFFLINE_EMPATHY[cat])];
  if (signals.suggestionAllowed) {
    parts.push(pick('suggest', OFFLINE_SUGGESTIONS), pick('suggest-q', OFFLINE_SUGGEST_QUESTIONS));
  } else {
    const tone = pick(`t-${signals.personaKey}`, OFFLINE_TONE[signals.personaKey] ?? OFFLINE_TONE.explorer);
    if (tone) parts.push(tone);
    parts.push(pick(`q-${cat}`, OFFLINE_QUESTIONS[cat]));
  }
  return parts.join(' ');
}

/* ---------- 안내 문구: 처음엔 짧게 알려 주고, 같은 이유가 이어지면 반복하지 않는다 ---------- */
let lastNoticeKind = null;
let noticeRepeat = 0;
const REPEAT_NOTICES = ['이번에도 오프라인으로 답했어요.', null]; // 같은 이유가 두 번째면 짧게, 세 번째부터는 생략

const ONCE_ONLY = ['nokey', 'forced', 'save', 'budget-day']; // 키 없음·강제·절약 모드 안내는 처음 한 번만

function makeNotice(kind, text) {
  if (kind !== lastNoticeKind) {
    lastNoticeKind = kind;
    noticeRepeat = 0;
    return text;
  }
  noticeRepeat += 1;
  if (ONCE_ONLY.includes(kind)) return null;
  return REPEAT_NOTICES[Math.min(noticeRepeat - 1, REPEAT_NOTICES.length - 1)];
}

/* ---------- 최근 API 오류 기록 (개발용 패널에서 본다) ----------
   서버가 돌려준 오류 message를 한국어 해설과 함께 남긴다. 키는 어디에도 넣지 않는다(글자 그대로·AIza 패턴 모두 가린다). 요청 본문 전체나 사용자 글도 남기지 않고, 설정값 요약만 남긴다. */
const apiErrors = []; // { at, where, model, status, statusName, message, settings, hint }
const MAX_API_ERRORS = 8;
export function getApiErrors() { return apiErrors; }
export function clearApiErrors() { apiErrors.length = 0; }

function sanitize(text) {
  let t = String(text ?? '');
  const key = loadApiKey();
  if (key) t = t.split(key).join('[키]');
  return t.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[키]').slice(0, 600);
}

// 400 message → 한국어 해설
export function explainBadRequest(message = '') {
  const m = String(message);
  if (/thinking/i.test(m)) return '생각(thinking) 설정을 이 모델이 받지 않아요. 모델마다 지원하는 thinkingLevel이 달라요(예: gemini-3.8-flash는 minimal 불가). 설정을 빼거나 지원하는 값(low 등)으로 보내야 해요.';
  if (/API key|API_KEY/i.test(m)) return 'API 키 문제예요. 키를 다시 확인해 주세요.';
  if (/max.?output|token/i.test(m)) return '출력 토큰 설정(maxOutputTokens)이 이 모델에서 받아들여지지 않아요.';
  if (/mime|json|schema/i.test(m)) return 'JSON 응답 설정(responseMimeType 등)이 이 모델·요청에서 받아들여지지 않아요.';
  if (/system.?instruction/i.test(m)) return '시스템 지침(systemInstruction) 형식 문제예요.';
  if (/contents|role|parts|turn/i.test(m)) return '대화 내용(contents) 형식 문제예요. 사용자·모델 순서나 빈 글이 있는지 확인해 주세요.';
  if (/location|region/i.test(m)) return '이 지역에서는 쓸 수 없는 기능이에요.';
  return '요청 형식에 문제가 있어요. 서버 메시지를 확인해 주세요.';
}

function logApiError({ where, model, status, body, settings }) {
  const message = sanitize(body?.error?.message);
  apiErrors.unshift({
    at: new Date(), where, model, status,
    statusName: body?.error?.status ?? '',
    message,
    settings,
    hint: status === 400 ? explainBadRequest(message) : '',
  });
  apiErrors.length = Math.min(apiErrors.length, MAX_API_ERRORS);
}
const serverLine = (r) => {
  const m = sanitize(r?.body?.error?.message);
  return m ? `\n서버 메시지(키 제외): "${m}"` : '';
};

/* ---------- 오류 → 짧은 한국어 안내 ---------- */
class ChatError extends Error {
  constructor(kind, message, status = 0) { super(message); this.kind = kind; this.status = status; }
}

function describeHttpError(status, body) {
  const msg = String(body?.error?.message ?? '');
  const details = JSON.stringify(body?.error?.details ?? '');
  const keyProblem = /API[_ ]?key/i.test(msg) || /API_KEY/.test(details);
  if (status === 429) return new ChatError('quota', QUOTA_TEXT, status);
  if (status === 403) return new ChatError('key', '키 권한을 확인해 주세요(403).', status);
  if (status === 400 && keyProblem) return new ChatError('key', 'API 키가 올바르지 않아요(400).', status);
  if (status === 401) return new ChatError('key', 'API 키를 확인할 수 없어요(401).', status);
  if (status === 400) return new ChatError('request', '요청 형식 문제가 있어요(400).', status);
  if (status === 404) return new ChatError('model', '모델을 찾지 못했어요(404).', status);
  if (status >= 500) return new ChatError('server', `Gemini 서버가 바빠요(${status}).`, status);
  return new ChatError('unknown', `알 수 없는 오류예요(${status}).`, status);
}

/* ---------- 호출 횟수(이번 세션, 메모리)와 생성 요청 간격 ---------- */
// lastMs: 마지막 구름이 답변의 체감 시간(3초 간격 대기·두 번째 시도 포함), lastFetchMs: 마지막 생성 요청 하나의 서버 응답 시간
const callStats = { total: 0, generate: 0, diagnose: 0, quota429: 0, lastMs: null, lastFetchMs: null };
export function getCallStats() { return { ...callStats }; }
function countCall(kind) {
  callStats.total += 1;
  callStats[kind] += 1;
}
let lastGenerateAt = -Infinity;
// 생성 요청(generateContent)을 보내기 전에 부른다: 앞 요청을 보낸 지 3초가 안 됐으면 남은 시간만큼 기다린다
async function waitCallGap() {
  const wait = lastGenerateAt + MIN_CALL_GAP_MS - performance.now();
  if (wait > 0) await sleep(wait);
  lastGenerateAt = performance.now();
}

/* ---------- 모델별 상태 (이 탭 메모리, 새로고침하면 초기화) ---------- */
const modelInfo = {};
function mi(model) {
  modelInfo[model] ??= { calls: 0, success: 0, quota429: 0, lastMs: null, restUntil: 0, restReason: null, consecutive429: 0, last429: null };
  return modelInfo[model];
}
GEMINI_MODELS.forEach(mi);
let lastSuccessModel = null;

export function restLeftMs(model, now = Date.now()) {
  const r = mi(model).restUntil;
  return r === Infinity ? Infinity : Math.max(0, r - now);
}
export function isResting(model, now = Date.now()) { return restLeftMs(model, now) > 0; }
// 이 모델을 지금 쓸 수 없는 이유: 'day'(오늘 한도·예산 소진) | 'minute'(분당 예산·잠시 쉬는 중) | null(사용 가능)
export function blockReason(model, now = Date.now()) {
  if (mi(model).restUntil === Infinity) return 'day';
  const b = budgetCheck(model, now);
  if (b.reason === 'day') return 'day';
  if (b.reason === 'minute' || isResting(model, now)) return 'minute';
  return null;
}
// 이번 메시지에서 시도할 순서: 마지막으로 성공한 모델 먼저, 그다음 배열 순서. 쉬는 중이거나 예산이 없는 모델은 뺀다.
export function modelOrder(now = Date.now()) {
  const order = lastSuccessModel ? [lastSuccessModel, ...GEMINI_MODELS.filter((m) => m !== lastSuccessModel)] : [...GEMINI_MODELS];
  return order.filter((m) => !blockReason(m, now));
}
// 쓸 수 있는 모델이 하나도 없을 때 그 이유: 모두 'day'면 'day', 하나라도 잠깐 기다리면 되는 모델이 있으면 'minute'. 쓸 수 있으면 null
export function budgetBlocked(now = Date.now()) {
  if (modelOrder(now).length) return null;
  return GEMINI_MODELS.every((m) => blockReason(m, now) === 'day') ? 'day' : 'minute';
}
// 오늘 남은 AI 호출(이 브라우저 기준, 모든 모델 합)
export function remainingCallsToday(now = Date.now()) { return remainingToday(GEMINI_MODELS, now); }
export function isBudgetLow(now = Date.now()) { return remainingCallsToday(now) <= LOW_BUDGET; }
export function getBudgetRows(now = Date.now()) {
  return budgetRows(GEMINI_MODELS, now).map((r) => ({ ...r, restLeftMs: restLeftMs(r.model, now), block: blockReason(r.model, now) }));
}
function restModel(model, ms, reason) {
  const s = mi(model);
  if (s.restUntil === Infinity) return;
  s.restUntil = ms === Infinity ? Infinity : Math.max(s.restUntil, Date.now() + ms);
  s.restReason = reason;
}
export function allModelsOutForToday() { return GEMINI_MODELS.every((m) => blockReason(m) === 'day'); }

// 429 본문의 error.details에서 한도 정보를 읽는다(키는 들어 있지 않고, 들어 있어도 sanitize로 가린다).
// QuotaFailure.violations[].quotaId / quotaMetric, RetryInfo.retryDelay. "PerDay"면 일일, "PerMinute"면 분당, 모르면 분당으로 취급.
export function parseQuota(body, retryAfterHeader) {
  const details = Array.isArray(body?.error?.details) ? body.error.details : [];
  let quotaId = null;
  let quotaMetric = null;
  for (const d of details) {
    for (const v of (Array.isArray(d?.violations) ? d.violations : [])) {
      quotaId ??= typeof v?.quotaId === 'string' ? v.quotaId : null;
      quotaMetric ??= typeof v?.quotaMetric === 'string' ? v.quotaMetric : null;
    }
  }
  const tag = `${quotaId ?? ''} ${quotaMetric ?? ''}`;
  const known = /PerDay/i.test(tag) ? 'day' : /PerMinute/i.test(tag) ? 'minute' : null;
  return {
    quotaId: quotaId ? sanitize(quotaId) : null,
    quotaMetric: quotaMetric ? sanitize(quotaMetric) : null,
    retryDelayMs: retryDelayMs(body, retryAfterHeader),
    kind: known ?? 'minute',
    guessed: !known,
  };
}

// 429를 받은 모델을 쉬게 한다. 반환: 읽은 한도 정보
export function noteQuota(model, body, retryAfterHeader) {
  const s = mi(model);
  const q = parseQuota(body, retryAfterHeader);
  s.quota429 += 1;
  s.consecutive429 += 1;
  s.last429 = { ...q, at: new Date() };
  callStats.quota429 += 1;
  if (q.kind === 'day') {
    restModel(model, Infinity, 'day');
    markDayExhausted(model); // 일일 카운터를 바로 상한으로 (새로고침해도 오늘은 이 모델을 부르지 않는다)
  } else {
    const n = s.consecutive429;
    const step = n === 1 ? (q.retryDelayMs ?? MINUTE_REST_DEFAULT_MS) : MINUTE_REST_STEPS_MS[Math.min(n - 1, MINUTE_REST_STEPS_MS.length - 1)];
    restModel(model, Math.min(Math.max(step, q.retryDelayMs ?? 0), MAX_REST_MS), 'minute');
  }
  return q;
}
function noteTimeout(model) { restModel(model, TIMEOUT_REST_MS, 'timeout'); }
function noteSuccess(model) {
  const s = mi(model);
  s.success += 1;
  s.consecutive429 = 0;
  lastSuccessModel = model;
}

// 테스트용: 모델별 상태를 새로고침한 것처럼 초기화
export function _resetModelStates() {
  for (const m of Object.keys(modelInfo)) delete modelInfo[m];
  GEMINI_MODELS.forEach(mi);
  lastSuccessModel = null;
}

// 개발용 패널 표: 모델별 호출 수·성공 수·429 수·마지막 응답 시간·쉬는 중 남은 시간·마지막 429 정보
export function getModelStats(now = Date.now()) {
  return GEMINI_MODELS.map((model) => {
    const s = mi(model);
    return { model, ...s, restLeftMs: restLeftMs(model, now), last429: s.last429 ? { ...s.last429 } : null, preferred: model === (modelOrder(now)[0] ?? null) };
  });
}

// 429 응답에서 기다릴 시간(ms): 본문 error.details의 RetryInfo.retryDelay("7s") 또는 Retry-After 헤더(초). 없으면 null
export function retryDelayMs(body, retryAfterHeader) {
  const info = (body?.error?.details ?? []).find((d) => typeof d?.retryDelay === 'string');
  const fromBody = info ? Number.parseFloat(info.retryDelay) : NaN;
  if (Number.isFinite(fromBody)) return Math.round(fromBody * 1000);
  const fromHeader = Number.parseFloat(retryAfterHeader ?? '');
  return Number.isFinite(fromHeader) ? Math.round(fromHeader * 1000) : null;
}

/* ---------- Gemini 호출 ---------- */
// 요청을 딱 한 번 보낸다(같은 모델 재시도 없음). 보내는 것: systemInstruction(텍스트) + contents(대화 글). 다른 데이터는 넣지 않는다.
// opts.timeoutMs: 이 요청의 대기 시간, opts.deadline: 메시지 전체 예산이 끝나는 시각(performance.now 기준), opts.json: JSON으로 답하게
async function callOnce(model, apiKey, systemPrompt, contents, opts = {}) {
  const useThinking = !noThinkingConfig.has(model);
  const level = thinkingLevelFor(model, opts.thinking ?? THINKING_LEVEL);
  const maxTokens = opts.maxTokens ?? MAX_OUTPUT_TOKENS;
  const generationConfig = {
    maxOutputTokens: maxTokens,
    ...(useThinking ? { thinkingConfig: { thinkingLevel: level } } : {}),
    ...(opts.json ? { responseMimeType: 'application/json' } : {}),
  };
  await waitCallGap();
  let timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
  if (opts.deadline) timeoutMs = Math.min(timeoutMs, opts.deadline - performance.now());
  if (timeoutMs < 500) throw new ChatError('timeout', '시간이 모자라 보내지 않았어요.');

  const s = mi(model);
  s.calls += 1;
  countCall('generate');
  recordCall(model); // 호출 예산: 실제로 보내는 요청마다 센다(성공·실패 모두)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const tFetch = performance.now();
  let res;
  try {
    res = await fetch(`${API_BASE}/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: systemPrompt }] }, contents, generationConfig }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      s.lastMs = Math.round(performance.now() - tFetch);
      noteTimeout(model); // 시간 초과가 난 모델은 30초 쉰다
      throw new ChatError('timeout', `응답이 ${Math.round(timeoutMs / 1000)}초 넘게 없었어요.`);
    }
    throw new ChatError('network', '인터넷 연결을 확인해 주세요.');
  } finally {
    clearTimeout(timer);
  }

  let body = null;
  try { body = await res.json(); } catch { /* 본문이 JSON이 아닐 수 있다 */ }
  const ms = Math.round(performance.now() - tFetch);
  callStats.lastFetchMs = ms;
  s.lastMs = ms;
  if (!res.ok) {
    logApiError({
      where: opts.label ?? '구름이 답변', model, status: res.status, body,
      settings: `${useThinking ? `thinkingLevel=${level}` : 'thinkingConfig 없음'}, maxOutputTokens=${maxTokens}${opts.json ? ', JSON 모드' : ''}`,
    });
    // 이 모델이 생각 설정을 받지 않으면(400, 메시지에 thinking) 기억해 두고, 부른 쪽이 같은 모델로 한 번 더 보낸다(요청 수에 포함)
    if (res.status === 400 && useThinking && /thinking/i.test(String(body?.error?.message ?? ''))) {
      noThinkingConfig.add(model);
      throw new ChatError('thinking', '생각 설정을 빼고 다시 보내요.', 400);
    }
    const err = describeHttpError(res.status, body);
    if (res.status === 429) err.quota = noteQuota(model, body, res.headers?.get?.('retry-after'));
    throw err;
  }

  if (body?.promptFeedback?.blockReason) {
    throw new ChatError('blocked', '이 메시지에는 답하기 어려워요. 표현을 바꿔 주세요.');
  }
  const cand = body?.candidates?.[0];
  const text = (cand?.content?.parts ?? [])
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('')
    .trim();
  if (!text) {
    throw new ChatError('empty', cand?.finishReason === 'MAX_TOKENS' ? '답이 길어져 끊겼어요.' : '빈 답이 왔어요.');
  }
  noteSuccess(model);
  return text;
}

// 다른 모듈(마음 이름 붙이기 요약)이 쓰는 입구: 구름이 답변과 같은 모델 순환·쉬기·예산 규칙(최대 2회, 합계 20초).
// 키가 없거나 오프라인 강제·절약 모드면 보내지 않고 오류를 던진다. 반환: 답 텍스트
export async function requestGeminiOnce(systemPrompt, userText, { json = false, label = 'Gemini 요청', thinking, maxTokens } = {}) {
  if (isOfflineForced()) throw new ChatError('forced', '오프라인 강제(개발용)라 보내지 않았어요.');
  if (isSaveMode()) throw new ChatError('save', 'AI 호출 절약 모드라 보내지 않았어요.');
  const apiKey = loadApiKey();
  if (!apiKey) throw new ChatError('nokey', '키가 없어 보내지 않았어요.');
  const { text } = await callGemini(apiKey, systemPrompt, [{ role: 'user', parts: [{ text: userText }] }], { json, label, thinking, maxTokens });
  return text;
}

// 개발용 "AI 호출 절약 모드": 켜면 구름이 채팅과 마음 이름 붙이기 요약이 Gemini를 부르지 않는다(기본 꺼짐)
export function isSaveMode() { return !!state.app.saveCalls; }
export function isOfflineForced() { return !!state.app.forceOffline; }

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

// 모델 순환: 쉬지 않는 모델을 순서대로 하나씩(동시에 부르지 않음). 평소 1회, 최대 2회. 첫 시도 12초, 두 번째 8초, 합계 20초.
// 429 → 그 모델은 쉬는 중(분당/일일) → 다음 모델. 시간 초과 → 30초 쉼 → 다음 모델. 404·5xx·빈 답 → 다음 모델.
// 키·요청 형식·네트워크 문제는 모델을 바꿔도 같으니 바로 멈춘다. 모든 모델이 쉬는 중이거나 호출 예산(quota.js)이 없으면 요청 없이 'budget'.
function restingError() {
  const why = budgetBlocked() ?? (allModelsOutForToday() ? 'day' : 'minute');
  const err = new ChatError('budget', why === 'day' ? BUDGET_DAY_TEXT : BUDGET_MINUTE_TEXT);
  err.budget = why;
  return err;
}
async function callGemini(apiKey, systemPrompt, contents, opts = {}) {
  const order = modelOrder();
  if (!order.length) throw restingError();
  const deadline = performance.now() + MESSAGE_BUDGET_MS;
  const limits = [FIRST_TRY_MS, SECOND_TRY_MS];
  let lastErr = null;
  let idx = 0;
  for (let attempt = 0; attempt < MAX_REQUESTS_PER_MESSAGE && idx < order.length; attempt += 1) {
    const model = order[idx];
    if (blockReason(model)) { idx += 1; attempt -= 1; continue; } // 앞 시도 사이에 예산이 바닥난 모델은 보내지 않고 건너뛴다
    try {
      const text = await callOnce(model, apiKey, systemPrompt, contents, { ...opts, timeoutMs: limits[attempt], deadline });
      return { text, model, attempts: attempt + 1 };
    } catch (err) {
      lastErr = err;
      if (!(err instanceof ChatError)) throw err;
      if (err.kind === 'thinking') continue; // 같은 모델, 생각 설정 없이 한 번 더
      if (['key', 'request', 'blocked', 'network'].includes(err.kind)) throw err;
      idx += 1;
    }
  }
  if (lastErr?.kind === 'quota') throw new ChatError('quota', lastErr.quota?.kind === 'day' ? DAY_TEXT : QUOTA_TEXT, 429);
  if (!lastErr && budgetBlocked()) throw restingError();
  throw lastErr ?? restingError();
}

/* ---------- 구름이 답변 JSON {reply, textEmotion, textValence, occType, suggestTool} ----------
   형식이 맞으면 그대로, JSON이 잘렸으면(토큰 한도) reply만 꺼내고, JSON이 아니면 글 전체를 답으로 쓴다. */
export function parseChatJSON(text) {
  const raw = String(text).replace(/```(?:json)?/gi, '').trim();
  const m = raw.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const o = JSON.parse(m[0]);
      if (typeof o.reply === 'string' && o.reply.trim()) {
        return {
          format: 'json',
          reply: o.reply.trim(),
          suggestTool: typeof o.suggestTool === 'string' ? o.suggestTool : null,
          textEmotion: { textEmotion: o.textEmotion, textValence: o.textValence, occType: o.occType },
        };
      }
    } catch { /* 아래에서 살려 본다 */ }
  }
  if (raw.startsWith('{')) {
    // 잘린 JSON: "reply": "..." 부분만 꺼낸다
    const r = raw.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)/);
    if (r && r[1].trim()) {
      let reply;
      try { reply = JSON.parse(`"${r[1]}"`); } catch { reply = r[1].replace(/\\"/g, '"'); }
      return { format: 'salvage', reply: reply.trim(), suggestTool: null, textEmotion: null };
    }
    return null; // 읽을 수 없는 JSON
  }
  const tag = splitToolTag(raw); // 모델이 JSON 대신 글로 답한 경우 (예전 태그 방식도 지운다)
  return { format: 'text', reply: tag.reply, suggestTool: tag.suggestTool, textEmotion: null };
}

// {"suggestTool": "..."} 태그를 답에서 모두 떼어 낸다(화면에 글자로 보이지 않게). 첫 번째 도구 이름만 쓴다.
// 대소문자(affectLabel)와 코드 블록(```json … ```)으로 감싼 경우도 지운다.
const TOOL_TAG_RE = /(?:```(?:json)?\s*)?\{\s*"suggestTool"\s*:\s*"([A-Za-z]+)"\s*\}(?:\s*```)?/g;
export function splitToolTag(text) {
  const tools = [...text.matchAll(TOOL_TAG_RE)].map((m) => m[1]);
  if (!tools.length) return { reply: text, suggestTool: null };
  return { reply: text.replace(TOOL_TAG_RE, '').replace(/\s{2,}/g, ' ').trim(), suggestTool: tools[0] };
}
// 이번 답에서 보여 줄 도구 제안: affectLabel은 제안 조건(labelReason)이 있을 때만, 나머지는 제안 단계일 때만
const KNOWN_TOOLS = ['breathing', 'music', 'cheer', 'affectLabel'];
function allowedTool(tool, signals) {
  if (!KNOWN_TOOLS.includes(tool)) return null;
  if (tool === 'affectLabel') return signals.labelReason ? tool : null;
  return signals.suggestionAllowed ? tool : null;
}

function recentContents() {
  const recent = history.slice(-HISTORY_TURNS * 2);
  while (recent.length && recent[0].role !== 'user') recent.shift(); // contents는 사용자 말로 시작해야 한다
  return recent.map(({ role, text }) => ({ role, parts: [{ text }] }));
}

/* ---------- 바깥에서 부르는 함수 ----------
   반환: { reply, mode: 'online'|'offline', notice, suggestTool, crisis } */
export async function sendChat(userText) {
  const crisis = hasCrisisSignal(userText);
  history.push({ role: 'user', text: userText });
  const userTexts = history.filter((m) => m.role === 'user').map((m) => m.text);
  const signals = collectSignals(undefined, analyzeConversation(userTexts, crisis));
  const systemPrompt = buildSystemPrompt(signals);

  const apiKey = loadApiKey();
  const base = { at: new Date(), signals, systemPrompt };
  const offline = (note, kind, noticeText) => {
    lastRequest = { ...base, mode: 'offline', model: '-', note };
    const reply = crisis ? CRISIS_MESSAGE : offlineReply(signals);
    history.push({ role: 'model', text: reply });
    const suggestTool = !crisis && signals.labelReason ? 'affectLabel' : null; // 오프라인 답에도 같은 버튼 (3분 쿨다운)
    if (suggestTool) markLabelSuggested();
    return { reply, mode: 'offline', crisis: false, suggestTool, notice: makeNotice(kind, noticeText) };
  };

  if (isOfflineForced()) return offline('오프라인 강제(개발용) → 전송하지 않음', 'forced', '오프라인 강제 모드라 미리 쓴 답으로 답해요.');
  if (isSaveMode()) return offline('AI 호출 절약 모드 → 전송하지 않음', 'save', 'AI 호출 절약 모드라 미리 쓴 답으로 답해요.');
  if (!apiKey) return offline('API 키가 없어 전송하지 않음', 'nokey', '키가 없어 오프라인 모드로 답해요.');
  const blocked = budgetBlocked(); // 호출 예산: 쓸 수 있는 모델이 없으면 Gemini를 부르지 않는다
  if (blocked === 'day') return offline('오늘 호출 예산 소진 → 전송하지 않음', 'budget-day', BUDGET_DAY_TEXT);
  if (blocked === 'minute') return offline('분당 호출 예산·쉬는 중 → 전송하지 않음', 'budget-minute', BUDGET_MINUTE_TEXT);

  const t0 = performance.now();
  try {
    const { text, model, attempts } = await callGemini(apiKey, systemPrompt, recentContents(), {
      json: true, thinking: CHAT_THINKING, maxTokens: CHAT_MAX_OUTPUT_TOKENS, label: '구름이 답변',
    });
    const elapsedMs = Math.round(performance.now() - t0);
    callStats.lastMs = elapsedMs;
    const parsed = parseChatJSON(text);
    if (!parsed) throw new ChatError('format', '답의 형식을 읽지 못했어요.');
    lastRequest = {
      ...base,
      mode: 'online',
      model,
      elapsedMs,
      format: parsed.format,
      fetchMs: callStats.lastFetchMs,
      attempts,
      note: `${model}에 전송${attempts > 1 ? ` (요청 ${attempts}번)` : ''} · 서버 응답 ${(callStats.lastFetchMs / 1000).toFixed(1)}초(체감 ${(elapsedMs / 1000).toFixed(1)}초) · ${{ json: 'JSON 답', salvage: 'JSON이 잘려 답만 사용', text: 'JSON이 아니라 글 답' }[parsed.format]}`,
    };
    lastNoticeKind = null; // 연결되면 다음 오류 안내는 다시 처음부터
    const { reply } = parsed;
    const suggestTool = allowedTool(parsed.suggestTool, signals);
    if (suggestTool === 'affectLabel') markLabelSuggested();
    history.push({ role: 'model', text: reply });
    const needsSafety = crisis && !/109|1577-0199/.test(reply); // 모델이 위기 안내를 빠뜨리면 따로 덧붙인다
    return {
      reply, mode: 'online', crisis: needsSafety, notice: null,
      suggestTool,
      textEmotion: parsed.textEmotion, // ui.js가 textemotion.applyReplyTextEmotion()으로 기록·화면을 덮어쓴다
      elapsedMs,
    };
  } catch (err) {
    const known = err instanceof ChatError;
    console.warn('[구름이] Gemini 호출 실패:', known ? err.kind : 'unknown'); // 키·요청 본문은 찍지 않는다
    const reason = known ? err.message : '알 수 없는 오류예요.';
    callStats.lastMs = Math.round(performance.now() - t0);
    if (known && err.kind === 'budget') return offline(`호출 예산 없음 → 오프라인 답변 (${reason})`, `budget-${err.budget}`, reason);
    return offline(`전송 실패 → 오프라인 답변 (${reason})`, known ? err.kind : 'unknown', `${reason} 오프라인으로 답할게요.`);
  }
}

/* ---------- 연결 진단 (개발용) ----------
   4단계: ① 도달(가벼운 GET, 8초) → ② 키 → ③ 모델 → ④ 생성(아주 짧은 요청, 12초). 단계마다 결과와 걸린 시간을 돌려준다.
   키는 요청 헤더(x-goog-api-key)로만 쓰고, 결과 문구·콘솔 어디에도 넣지 않는다. 서버가 돌려준 오류 문장도 보여 주지 않고 상태 코드와 status 이름만 쓴다. */
export const DIAG_REACH_MS = 8000;
export const DIAG_GENERATE_MS = 12000;
export const DIAG_PRIMARY_MS = 8000; // 기본 모델이 이 시간 안에 응답하지 않으면 예비 모델로 같은 요청을 한 번 더 보낸다
const API_HOST_ROOT = 'https://generativelanguage.googleapis.com/';

// 요청 한 번. 응답이 오면(4xx·5xx 포함) reached: true. 안 오면 시간 초과(timeout)와 연결 실패(network)를 error.name으로 나눈다.
async function probe(url, init, timeoutMs) {
  const t0 = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const ms = () => Math.round(performance.now() - t0);
  try {
    countCall('diagnose');
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (res.status === 429 && !String(url).includes(':generateContent')) callStats.quota429 += 1; // 생성 요청의 429는 noteQuota()가 센다
    let body = null;
    try { body = await res.json(); } catch { /* JSON이 아닐 수 있다 */ }
    return { reached: true, status: res.status, body, ms: ms() };
  } catch (err) {
    const name = err?.name ?? 'Error';
    return { reached: false, kind: name === 'AbortError' ? 'timeout' : 'network', errName: name, ms: ms() };
  } finally {
    clearTimeout(timer);
  }
}

// 브라우저는 CORS 차단과 네트워크 단절을 같은 오류(TypeError)로 보여 준다. 헤더 없는 no-cors 요청은 CORS와 상관없이
// 서버에 닿기만 하면 성공하므로, 이 요청이 되는지로 둘을 나눈다. (키·본문 없음, 응답 내용은 읽을 수 없는 opaque)
async function canReachHost(timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    countCall('diagnose');
    await fetch(API_HOST_ROOT, { mode: 'no-cors', signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

const sec = (ms) => `${(ms / 1000).toFixed(1)}초`;
const errStatus = (r) => (r.body?.error?.status ? `, ${r.body.error.status}` : '');

function keyProblemText(r) {
  if (r.status === 400) return `키가 올바르지 않아요 (HTTP 400${errStatus(r)}). 붙여 넣을 때 글자가 빠졌거나 다른 값이 들어갔을 수 있어요.${serverLine(r)}`;
  if (r.status === 401) return `키를 확인할 수 없어요 (HTTP 401${errStatus(r)}). 키 문제예요.${serverLine(r)}`;
  return `키가 거부됐어요 (HTTP 403${errStatus(r)}). 키 문제예요. 만료됐거나, 사용 제한(HTTP 리퍼러·IP)에 걸렸거나, 이 API가 꺼진 프로젝트의 키일 수 있어요.${serverLine(r)}`;
}
// 진단 중 받은 4xx/5xx를 "최근 API 오류"에 남긴다
const noteDiagError = (r, where, model, settings) => { if (r.reached && r.status >= 400) logApiError({ where, model, status: r.status, body: r.body, settings }); };

function pickFlashCandidates(models) {
  return models
    .filter((m) => /flash/i.test(m.name) && (m.supportedGenerationMethods ?? []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((n) => !/image|tts|live|audio|embed|robotics|computer/i.test(n))
    .sort().reverse().slice(0, 5);
}

// 모델 목록 전체(최대 3쪽). GET이라 생성 호출 예산(RPM·RPD)은 쓰지 않는다. 실패하면 null
async function listAllModels(headers, timeoutMs) {
  const found = [];
  let url = `${API_BASE}?pageSize=100`;
  for (let page = 0; page < 3 && url; page += 1) {
    const r = await probe(url, { headers }, timeoutMs);
    if (!r.reached || r.status !== 200) return page === 0 ? null : found;
    found.push(...(r.body?.models ?? []));
    const next = r.body?.nextPageToken;
    url = next ? `${API_BASE}?pageSize=100&pageToken=${encodeURIComponent(next)}` : null;
  }
  return found;
}

// Gemini 4 Hydrogen 후보: 목록에서 이름이나 표시 이름에 "hydrogen"이 들어간 모델과 generateContent 지원 여부.
// 찾아도 GEMINI_MODELS에 자동으로 넣지 않는다(사용자가 이름을 확인한 뒤 상수에 넣는다).
export function findHydrogen(models) {
  return (models ?? [])
    .filter((m) => /hydrogen/i.test(`${m?.name ?? ''} ${m?.displayName ?? ''}`))
    .map((m) => ({ name: String(m.name ?? '').replace(/^models\//, ''), displayName: m.displayName ?? '', generate: (m.supportedGenerationMethods ?? []).includes('generateContent') }));
}
function hydrogenText(list) {
  if (list === null) return '\nGemini 4 Hydrogen: 모델 목록을 받지 못해 확인하지 못했어요.';
  if (!list.length) return '\nGemini 4 Hydrogen: 모델 목록에 없어요(그래서 후보에 넣지 않아요).';
  return `\nGemini 4 Hydrogen 후보: ${list.map((h) => `${h.name}${h.displayName ? ` (${h.displayName})` : ''} — generateContent ${h.generate ? '지원' : '미지원'}`).join(', ')}${list.some((h) => h.generate) && !list.some((h) => GEMINI_MODELS.includes(h.name)) ? '\n→ 아직 GEMINI_MODELS에는 없어요. 이 이름을 Claude Code에 알려 주면 세 번째 후보로 넣어요.' : ''}`;
}

const NEXT_NETWORK = [
  '휴대폰 핫스팟으로 연결해서 다시 해 보세요. 되면 지금 네트워크(학교·회사·공유기)가 막고 있는 거예요.',
  'VPN·프록시와 보안(방화벽·백신) 프로그램을 잠시 끄고 다시 해 보세요.',
  'DNS를 8.8.8.8(구글) 또는 1.1.1.1로 바꾸거나, 브라우저 설정의 "보안 DNS"를 바꿔 보세요. 시크릿 창이나 다른 브라우저로도 해 보세요.',
];
const NEXT_KEY = [
  'Google AI Studio에서 키를 새로 만들어 위쪽 칸에 다시 붙여 넣고 저장하세요(앞뒤 공백 없이).',
  '키에 사용 제한(HTTP 리퍼러·IP)이 걸려 있으면 풀거나 이 사이트 주소를 허용하세요.',
];
const NEXT_MODEL = [
  '아래 후보 이름 중 하나로 js/chat.js 맨 위의 GEMINI_MODEL·FALLBACK_MODEL 상수를 바꾸세요(두 상수만 고치면 돼요).',
  '공식 모델 문서에서 현재 이름을 한 번 더 확인하세요.',
];
const NEXT_GENERATE = [
  '1분쯤 기다렸다가 다시 눌러 보세요(한도·서버 혼잡은 금방 풀려요).',
  '계속 느리거나 끊기면 핫스팟으로 네트워크를 바꿔 보세요.',
];

/* 반환: { ok, summary, steps: [{ id, name, status: 'run'|'ok'|'warn'|'fail'|'skip', detail, ms }], nextSteps }
   onUpdate(steps)는 단계가 바뀔 때마다 불린다(진행 상황을 화면에 바로 그리려고) */
export async function testConnection(onUpdate = () => {}, { reachMs = DIAG_REACH_MS, generateMs = DIAG_GENERATE_MS, primaryMs = DIAG_PRIMARY_MS } = {}) {
  const steps = [
    { id: 'reach', name: '① 도달 확인', status: 'run', detail: '구글 서버에 닿는지 확인하는 중…', ms: null },
    { id: 'key', name: '② 키 확인', status: 'skip', detail: '', ms: null },
    { id: 'model', name: '③ 모델 확인', status: 'skip', detail: '', ms: null },
    { id: 'generate', name: '④ 생성 확인', status: 'skip', detail: '', ms: null },
  ];
  const [reach, key, model, gen] = steps;
  const set = (step, status, detail, ms = null) => { Object.assign(step, { status, detail, ms }); onUpdate(steps); };
  // suggestion: { model } — 기본 모델 대신 이 모델이 더 빠를 때. 상수는 자동으로 바꾸지 않고 사용자에게 묻기만 한다
  const finish = (summary, nextSteps, suggestion = null) => ({ ok: steps.every((x) => x.status === 'ok' || x.status === 'warn'), summary, steps, nextSteps, suggestion });
  const skipRest = (from, why) => steps.slice(from).forEach((x) => { if (x.status !== 'ok') { x.status = 'skip'; x.detail = why; } });

  const apiKey = loadApiKey();
  if (!apiKey) {
    set(reach, 'fail', '저장된 키가 없어요. 위쪽 칸에 키를 붙여 넣고 저장해 주세요.');
    skipRest(1, '키가 없어 건너뛰었어요.');
    onUpdate(steps);
    return finish('연결 테스트를 할 수 없어요: 키가 없어요.', NEXT_KEY.slice(0, 1));
  }
  const headers = { 'x-goog-api-key': apiKey };
  onUpdate(steps);

  /* ① 도달 + ② 키: 같은 요청(모델 목록 1개)의 결과를 둘로 나눠 읽는다 */
  const r1 = await probe(`${API_BASE}?pageSize=1`, { headers }, reachMs);
  noteDiagError(r1, '연결 진단 ①②', '(모델 목록)', 'GET models?pageSize=1');
  if (!r1.reached) {
    if (r1.kind === 'timeout') {
      set(reach, 'fail', `${sec(reachMs)} 안에 응답이 없었어요 (시간 초과). 연결은 시작됐지만 중간에서 막히거나 아주 느린 상태예요. 방화벽·보안 프로그램·불안정한 Wi-Fi일 수 있어요.`, r1.ms);
    } else {
      const hostOk = await canReachHost(reachMs);
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const why = offline
        ? '브라우저가 "오프라인"이라고 알려요. 인터넷 연결부터 확인해 주세요.'
        : hostOk
          ? '서버 주소에는 닿는데 요청이 브라우저에서 막혔어요(CORS·확장 프로그램·보안 프로그램이 요청을 가로챘을 수 있어요). F12 → Console에 "CORS policy"가 보이는지 확인해 보세요.'
          : '구글 서버에 닿지 않아요(네트워크·VPN·DNS·보안 프로그램 가능성).';
      set(reach, 'fail', `${why} [브라우저 오류 종류: ${r1.errName}]`, r1.ms);
    }
    skipRest(1, '서버에 닿지 않아 건너뛰었어요.');
    onUpdate(steps);
    return finish('구글 서버에 연결하지 못했어요.', NEXT_NETWORK);
  }
  set(reach, 'ok', `구글 서버에 닿았어요 (HTTP ${r1.status}).`, r1.ms);

  if ([400, 401, 403].includes(r1.status)) {
    set(key, 'fail', keyProblemText(r1), r1.ms);
    skipRest(2, '키 문제를 먼저 해결해 주세요.');
    onUpdate(steps);
    return finish('키 문제로 보여요.', NEXT_KEY);
  }
  if (r1.status === 200) set(key, 'ok', '키가 받아들여졌어요.', r1.ms);
  else if (r1.status === 429) set(key, 'warn', '키는 맞는데 요청 한도에 걸렸어요(HTTP 429). 잠시 뒤 다시 해 보세요.', r1.ms);
  else set(key, 'warn', `키 확인이 분명하지 않아요 (HTTP ${r1.status}${errStatus(r1)}). 서버가 바쁘거나 일시적인 문제일 수 있어요.`, r1.ms);

  /* ③ 모델: 이름으로 하나씩 조회해서 generateContent 지원 여부까지 본다. 쉬는 중인 모델은 건너뛴다 */
  set(model, 'run', '모델 이름을 확인하는 중…');
  const restText = (n) => { const left = restLeftMs(n); return left === Infinity ? '오늘 한도를 다 써서 쉬는 중' : `쉬는 중 (남은 ${Math.ceil(left / 1000)}초)`; };
  const found = [];
  const t3 = performance.now();
  for (const name of GEMINI_MODELS) {
    if (isResting(name)) { found.push({ name, state: 'resting', text: `${restText(name)}이라 건너뛰었어요.` }); continue; }
    const r = await probe(`${API_BASE}/${name}`, { headers }, reachMs);
    noteDiagError(r, '연결 진단 ③', name, `GET models/${name}`);
    let verdict;
    if (!r.reached) verdict = { name, state: 'unknown', text: `확인하지 못했어요(${r.kind === 'timeout' ? '시간 초과' : '연결 오류'}).` };
    else if (r.status === 200) {
      const okGen = (r.body?.supportedGenerationMethods ?? []).includes('generateContent');
      verdict = okGen ? { name, state: 'ok', text: '있고 generateContent를 지원해요.' } : { name, state: 'bad', text: '있지만 generateContent를 지원하지 않아요.' };
    } else if (r.status === 404) verdict = { name, state: 'bad', text: '목록에 없어요(404).' };
    else verdict = { name, state: 'unknown', text: `확인하지 못했어요 (HTTP ${r.status}).` };
    found.push(verdict);
  }
  const label = (v, i) => `${i + 1}순위 ${v.name}: ${v.text}`;
  const anyBad = found.some((v) => v.state === 'bad');
  const allModels = await listAllModels(headers, reachMs); // 목록 조회(GET)는 생성 호출 예산을 쓰지 않는다
  const candidates = anyBad ? pickFlashCandidates(allModels ?? []) : [];
  const candText = candidates.length ? `\n지원하는 Flash 계열 후보: ${candidates.join(', ')}` : (anyBad ? '\n지원하는 Flash 계열 후보를 목록에서 찾지 못했어요.' : '');
  const modelMs = Math.round(performance.now() - t3);
  const detail3 = found.map(label).join('\n') + candText + hydrogenText(allModels === null ? null : findHydrogen(allModels));
  const usableNames = found.filter((v) => v.state === 'ok' || v.state === 'unknown').map((v) => v.name);
  if (found.every((v) => v.state === 'ok')) set(model, 'ok', detail3, modelMs);
  else if (usableNames.length) set(model, 'warn', detail3, modelMs);
  else set(model, found.some((v) => v.state === 'resting') ? 'warn' : 'fail', detail3, modelMs);

  // ④에서 쓸 순서: 구름이 답변과 같은 순서(마지막 성공 모델 먼저), 쉬는 중·없는 모델은 뺀다
  const usable = modelOrder().filter((n) => usableNames.includes(n));
  if (!usable.length && budgetBlocked()) {
    const why = budgetBlocked();
    set(gen, 'skip', `호출 예산이 없어 건너뛰었어요(요청을 보내지 않음). ${why === 'day' ? '오늘 예산(모델당 18회)을 다 썼어요.' : '지난 1분 예산(모델당 4회)을 다 썼거나 쉬는 중이에요.'}`);
    return finish(why === 'day' ? BUDGET_DAY_TEXT : BUDGET_MINUTE_TEXT, []);
  }
  if (!usable.length) {
    const allResting = found.every((v) => v.state === 'resting');
    set(gen, 'skip', allResting ? '모든 모델이 쉬는 중이라 건너뛰었어요(요청을 보내지 않음).' : '쓸 수 있는 모델이 없어 건너뛰었어요.');
    return finish(allResting ? (allModelsOutForToday() ? '모든 모델이 오늘 한도를 다 썼어요. 내일 다시 시도해 주세요.' : QUOTA_TEXT) : '모델 이름이 맞지 않아요.', allResting ? [] : NEXT_MODEL);
  }
  const useModel = usable[0];
  const second = usable[1] ?? null;

  /* ④ 생성: 토큰 16개, 생각 최소. 첫 모델이 primaryMs 안에 응답하지 않거나 429면, 쉬지 않는 다음 모델로 같은 요청을 한 번 더.
     호출 예산을 아끼려고 한 번의 테스트에서 모델당 생성 요청은 1회만 보낸다(생각 설정 400이어도 다시 보내지 않고 다음부터 빼고 보낸다). */
  set(gen, 'run', `${useModel}에 짧은 요청을 보내는 중…`);
  const attempt = async (name, limitMs) => {
    const level = thinkingLevelFor(name, 'minimal'); // 모델이 받는 가장 낮은 단계 (3.8은 minimal 불가 → low)
    const send = async (withThinking) => {
      await waitCallGap();
      mi(name).calls += 1;
      recordCall(name); // 호출 예산: 연결 테스트의 생성 요청도 센다
      const r = await probe(`${API_BASE}/${name}:generateContent`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: '안녕' }] }],
          generationConfig: { maxOutputTokens: 16, ...(withThinking ? { thinkingConfig: { thinkingLevel: level } } : {}) },
        }),
      }, limitMs);
      mi(name).lastMs = r.ms;
      if (!r.reached && r.kind === 'timeout') noteTimeout(name);
      else if (r.reached && r.status === 429) r.quota = noteQuota(name, r.body, null);
      else if (r.reached && r.status === 200) noteSuccess(name);
      return r;
    };
    const desc = (withThinking) => `${withThinking ? `thinkingLevel=${level}` : 'thinkingConfig 없음'}, maxOutputTokens=16`;
    const useThinking = !noThinkingConfig.has(name);
    const r = await send(useThinking);
    const spent = r.ms; // 3초 간격 대기는 빼고, 요청 자체에 걸린 시간만 더한다
    noteDiagError(r, '연결 진단 ④ 생성', name, desc(useThinking));
    if (useThinking && r.reached && r.status === 400 && /thinking/i.test(String(r.body?.error?.message ?? ''))) {
      noThinkingConfig.add(name); // 이 모델은 생각 설정을 받지 않는다 → 다음 요청부터 빼고 보낸다(이번 테스트에서는 다시 보내지 않음)
      r.thinkingRejected = true;
    }
    return { r, ms: spent };
  };
  const quotaText = (r) => (r.quota ? ` [${r.quota.kind === 'day' ? '일일 한도' : `분당 한도${r.quota.guessed ? '(추정)' : ''}`}${r.quota.quotaId ? ` · ${r.quota.quotaId}` : ''}${r.quota.retryDelayMs ? ` · retryDelay ${Math.round(r.quota.retryDelayMs / 1000)}초` : ''}]` : '');
  const failText = (r) => (r.reached ? `HTTP ${r.status}${errStatus(r)}로 실패했어요${quotaText(r)}` : r.kind === 'timeout' ? '시간 초과' : `연결 오류(${r.errName})`);

  const first = await attempt(useModel, second ? primaryMs : generateMs);
  const r4 = first.r;
  if (r4.thinkingRejected) {
    set(gen, 'warn', `${useModel}이(가) 생각(thinking) 설정을 받지 않았어요 (HTTP 400). 키·모델·연결은 정상이고, 다음 요청부터 설정을 빼고 보내요.\n호출 예산을 아끼려고 이번 테스트에서는 다시 보내지 않았어요.${serverLine(r4)}`, first.ms);
    return finish('연결은 돼요. 생각 설정만 빼고 보내도록 바꿨어요.', []);
  }
  const genMs = first.ms;
  const firstTimedOut = !r4.reached && r4.kind === 'timeout';
  const first429 = r4.reached && r4.status === 429;
  if (second && (firstTimedOut || first429) && !blockReason(second)) {
    const head = firstTimedOut ? `${useModel}: ${sec(primaryMs)} 안에 응답이 없었어요 (시간 초과, 30초 쉼)` : `${useModel}: ${failText(r4)} → 쉬는 중으로 표시`;
    set(gen, 'run', `${head}. ${second}로 같은 요청을 다시 보내는 중…`, first.ms);
    const next = await attempt(second, generateMs);
    if (next.r.reached && next.r.status === 200) {
      set(gen, 'warn', `${head}\n${second}: 응답했어요 (${sec(next.ms)})\n이 모델이 지금 더 빠르게 응답해요: ${second}`, first.ms + next.ms);
      return finish(`지금은 ${second}가 응답해요.`, NEXT_GENERATE.slice(1), firstTimedOut && useModel === GEMINI_MODELS[0] ? { model: second } : null);
    }
    set(gen, 'fail', `${head}\n${second}: ${failText(next.r)}${next.r.reached ? '' : ` (${sec(generateMs)} 기준)`}\n두 모델 모두 응답하지 않았어요.`, first.ms + next.ms);
    return finish(first429 || (next.r.reached && next.r.status === 429) ? QUOTA_TEXT : '두 모델 모두 응답하지 않았어요.', first429 ? NEXT_GENERATE : NEXT_NETWORK);
  }

  if (!r4.reached) {
    set(gen, 'fail', r4.kind === 'timeout'
      ? `${sec(generateMs)} 넘게 응답이 없었어요 (시간 초과). 서버가 느리거나 네트워크가 불안정해요.`
      : `요청 도중 연결이 끊겼어요 [브라우저 오류 종류: ${r4.errName}]. 도달 확인은 통과했으니 네트워크가 불안정하거나 보안 프로그램이 끊었을 수 있어요.`, genMs);
    return finish('글을 만드는 단계에서 막혔어요.', NEXT_GENERATE);
  }
  if (r4.status === 200) {
    const hasText = (r4.body?.candidates?.[0]?.content?.parts ?? []).some((x) => typeof x.text === 'string' && x.text.trim());
    set(gen, 'ok', `${useModel}이(가) 응답했어요.${hasText ? '' : ' (토큰을 16개로 제한해서 본문은 비었지만 생성은 됐어요.)'}${useModel === GEMINI_MODELS[0] ? '' : ` (1순위 ${GEMINI_MODELS[0]}: ${({ bad: '쓸 수 없는 이름이라', resting: '쉬는 중이라' })[found[0]?.state] ?? '마지막으로 성공한 모델을 먼저 시도해서'} ${useModel}로 확인)`}`, genMs);
    return finish('연결 성공: 4단계를 모두 통과했어요.', []);
  }
  const g = r4.status;
  if ([401, 403].includes(g) || (g === 400 && /API[_ ]?key/i.test(JSON.stringify(r4.body?.error ?? '')))) {
    set(gen, 'fail', keyProblemText(r4), genMs);
    return finish('키 문제로 보여요.', NEXT_KEY);
  }
  if (g === 404) { set(gen, 'fail', `모델을 찾지 못했어요 (HTTP 404). ${useModel} 이름을 확인해 주세요.`, genMs); return finish('모델 이름이 맞지 않아요.', NEXT_MODEL); }
  if (g === 429) { set(gen, 'fail', `요청 한도에 걸렸어요 (HTTP 429)${quotaText(r4)}. 키와 모델은 정상이에요. 이 모델은 쉬는 중으로 표시했어요.`, genMs); return finish(r4.quota?.kind === 'day' ? DAY_TEXT : QUOTA_TEXT, NEXT_GENERATE); }
  if (g >= 500) { set(gen, 'fail', `Gemini 서버가 바빠요 (HTTP ${g}${errStatus(r4)}).${serverLine(r4)}`, genMs); return finish('Gemini 서버가 바빠요.', NEXT_GENERATE); }
  set(gen, 'fail', `요청이 받아들여지지 않았어요 (HTTP ${g}${errStatus(r4)}).${serverLine(r4)}${g === 400 ? `\n해설: ${explainBadRequest(r4.body?.error?.message)}` : ''}`, genMs);
  return finish('글을 만드는 단계에서 막혔어요.', NEXT_GENERATE);
}

export function personaName(key) {
  return PERSONAS[key]?.name ?? PERSONAS.explorer.name;
}
