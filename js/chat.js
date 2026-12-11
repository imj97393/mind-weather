// Gemini 챗봇 "구름이" (REST generateContent, 브라우저에서 직접 호출)
// API 키는 코드에 넣지 않는다. 화면에서 입력 → sessionStorage(기본) 또는 localStorage(사용자 선택).
// 키는 요청 헤더(x-goog-api-key)에만 쓰고, 콘솔·화면·패널에 절대 내보내지 않는다.
// 서버로 가는 것: 동적 System Prompt(감정 숫자 변수) + 사용자가 쓴 글 + 구름이의 이전 답. 영상·이미지·랜드마크는 보내지 않는다.
import { collectSignals, buildSystemPrompt, analyzeConversation, PERSONAS } from './persona.js';
import { state } from './state.js';

/* ==================== 설정 상수 ==================== */
// 모델 이름은 이 상수로만 관리한다. 2026-12-12 공식 문서(ai.google.dev → aistudio.google.com/docs/models)에서 확인.
export const GEMINI_MODEL = 'gemini-3.8-flash';    // 기본: 최신 Stable Flash
export const FALLBACK_MODEL = 'gemini-3.6-flash';  // 예비: 같은 문서의 이전 세대 Stable Flash
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const HISTORY_TURNS = 6;          // 최근 대화 6턴(사용자·구름이 한 쌍 = 1턴)을 함께 보낸다
const REQUEST_TIMEOUT_MS = 25000; // 요청 한 번의 대기 시간
const RETRY_DELAYS_MS = [1000, 2000]; // 500/503/429면 1초, 2초 쉬고 최대 2번 다시 시도
const RETRY_STATUS = [429, 500, 503];
const FALLBACK_STATUS = [404, 500, 503]; // 재시도 뒤에도 이 오류면 예비 모델로 한 번 더
const MAX_OUTPUT_TOKENS = 1024;   // 생각(thinking) 토큰도 여기에 포함되므로 넉넉히
const THINKING_LEVEL = 'LOW';     // 짧은 대화라 생각은 적게(응답 속도 우선)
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

/* ---------- 위기 표현 (오프라인에서도 안전 안내가 빠지지 않게 하는 보조 장치) ---------- */
const CRISIS_PATTERN = /죽고\s*싶|자살|자해|사라지고\s*싶|살기\s*싫|살고\s*싶지\s*않|끝내고\s*싶|목숨|손목을?\s*긋/;
export const CRISIS_MESSAGE =
  '많이 힘든 마음을 말해 주셔서 고마워요. 혼자 견디지 않으셔도 돼요, 지금 자살예방상담전화 109나 정신건강위기상담전화 1577-0199(24시간)에 연락해 이야기 나눠 보시면 좋겠어요.';

export function hasCrisisSignal(text) {
  return CRISIS_PATTERN.test(text);
}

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

const ONCE_ONLY = ['nokey', 'forced']; // 키 없음 안내는 처음 한 번만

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

/* ---------- 오류 → 짧은 한국어 안내 ---------- */
class ChatError extends Error {
  constructor(kind, message, status = 0) { super(message); this.kind = kind; this.status = status; }
}

function describeHttpError(status, body) {
  const msg = String(body?.error?.message ?? '');
  const details = JSON.stringify(body?.error?.details ?? '');
  const keyProblem = /API[_ ]?key/i.test(msg) || /API_KEY/.test(details);
  if (status === 429) return new ChatError('quota', '요청 한도에 걸렸어요(429). 1분쯤 뒤에 다시 해 주세요.', status);
  if (status === 403) return new ChatError('key', '키 권한을 확인해 주세요(403).', status);
  if (status === 400 && keyProblem) return new ChatError('key', 'API 키가 올바르지 않아요(400).', status);
  if (status === 401) return new ChatError('key', 'API 키를 확인할 수 없어요(401).', status);
  if (status === 400) return new ChatError('request', '요청 형식 문제가 있어요(400).', status);
  if (status === 404) return new ChatError('model', '모델을 찾지 못했어요(404).', status);
  if (status >= 500) return new ChatError('server', `Gemini 서버가 바빠요(${status}).`, status);
  return new ChatError('unknown', `알 수 없는 오류예요(${status}).`, status);
}

/* ---------- Gemini 호출 ---------- */
// 보내는 것: systemInstruction(텍스트) + contents(대화 글). 다른 데이터는 넣지 않는다.
// opts.timeoutMs: 대기 시간, opts.json: true면 JSON으로만 답하게 한다(텍스트 감정 분석용)
async function callOnce(model, apiKey, systemPrompt, contents, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`${API_BASE}/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          thinkingConfig: { thinkingLevel: THINKING_LEVEL },
          ...(opts.json ? { responseMimeType: 'application/json' } : {}),
        },
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw new ChatError('timeout', `응답이 ${Math.round(timeoutMs / 1000)}초 넘게 없었어요.`);
    throw new ChatError('network', '인터넷 연결을 확인해 주세요.');
  } finally {
    clearTimeout(timer);
  }

  let body = null;
  try { body = await res.json(); } catch { /* 본문이 JSON이 아닐 수 있다 */ }
  if (!res.ok) throw describeHttpError(res.status, body);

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
  return text;
}

// 다른 모듈(textemotion.js)이 같은 모델 호출을 재사용하는 입구: 기본 모델에 한 번만(재시도·예비 모델 없음).
// 키가 없거나 오프라인 강제면 보내지 않고 오류를 던진다. 반환: 답 텍스트
export async function requestGeminiOnce(systemPrompt, userText, { timeoutMs = REQUEST_TIMEOUT_MS, json = false } = {}) {
  if (isOfflineForced()) throw new ChatError('forced', '오프라인 강제(개발용)라 보내지 않았어요.');
  const apiKey = loadApiKey();
  if (!apiKey) throw new ChatError('nokey', '키가 없어 보내지 않았어요.');
  return callOnce(GEMINI_MODEL, apiKey, systemPrompt, [{ role: 'user', parts: [{ text: userText }] }], { timeoutMs, json });
}

export function isOfflineForced() { return !!state.app.forceOffline; }

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

// 기본 모델: 429/500/503이면 1초·2초 쉬고 최대 2번 재시도 → 그래도 404/500/503이면 예비 모델로 한 번 더
async function callGemini(apiKey, systemPrompt, contents) {
  let lastErr;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return { text: await callOnce(GEMINI_MODEL, apiKey, systemPrompt, contents), model: GEMINI_MODEL };
    } catch (err) {
      lastErr = err;
      if (!RETRY_STATUS.includes(err.status) || attempt === RETRY_DELAYS_MS.length) break;
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
  if (FALLBACK_MODEL && FALLBACK_STATUS.includes(lastErr.status)) {
    return { text: await callOnce(FALLBACK_MODEL, apiKey, systemPrompt, contents), model: FALLBACK_MODEL };
  }
  throw lastErr;
}

// {"suggestTool": "..."} 태그를 답에서 떼어 낸다 (도구는 다음 단계에서 연결)
function splitToolTag(text) {
  const m = text.match(/\{\s*"suggestTool"\s*:\s*"([a-z]+)"\s*\}/);
  if (!m) return { reply: text, suggestTool: null };
  return { reply: text.replace(m[0], '').trim(), suggestTool: m[1] };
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
    return { reply, mode: 'offline', crisis: false, suggestTool: null, notice: makeNotice(kind, noticeText) };
  };

  if (isOfflineForced()) return offline('오프라인 강제(개발용) → 전송하지 않음', 'forced', '오프라인 강제 모드라 미리 쓴 답으로 답해요.');
  if (!apiKey) return offline('API 키가 없어 전송하지 않음', 'nokey', '키가 없어 오프라인 모드로 답해요.');

  try {
    const { text, model } = await callGemini(apiKey, systemPrompt, recentContents());
    lastRequest = {
      ...base,
      mode: 'online',
      model,
      note: model === GEMINI_MODEL ? `${model}에 전송` : `${GEMINI_MODEL} 실패 → 예비 모델 ${model}에 전송`,
    };
    lastNoticeKind = null; // 연결되면 다음 오류 안내는 다시 처음부터
    const { reply, suggestTool } = splitToolTag(text);
    history.push({ role: 'model', text: reply });
    const needsSafety = crisis && !/109|1577-0199/.test(reply); // 모델이 위기 안내를 빠뜨리면 따로 덧붙인다
    return {
      reply, mode: 'online', crisis: needsSafety, notice: null,
      suggestTool: signals.suggestionAllowed ? suggestTool : null,
    };
  } catch (err) {
    const known = err instanceof ChatError;
    console.warn('[구름이] Gemini 호출 실패:', known ? err.kind : 'unknown'); // 키·요청 본문은 찍지 않는다
    const reason = known ? err.message : '알 수 없는 오류예요.';
    return offline(`전송 실패 → 오프라인 답변 (${reason})`, known ? err.kind : 'unknown', `${reason} 오프라인으로 답할게요.`);
  }
}

/* ---------- 연결 테스트 (개발용): 성공/실패 이유만 돌려준다. 키·응답 본문은 돌려주지 않는다 ---------- */
export async function testConnection() {
  const apiKey = loadApiKey();
  if (!apiKey) return { ok: false, message: '저장된 키가 없어요. 위쪽 칸에 키를 붙여 넣고 저장해 주세요.' };
  try {
    const { model } = await callGemini(
      apiKey,
      '연결 확인용 요청이다. "확인"이라고만 답한다.',
      [{ role: 'user', parts: [{ text: '연결 확인' }] }],
    );
    return {
      ok: true,
      message: model === GEMINI_MODEL
        ? `연결 성공: ${model} 모델이 응답했어요.`
        : `연결 성공: 기본 모델(${GEMINI_MODEL})은 응답이 없어 예비 모델(${model})이 응답했어요.`,
    };
  } catch (err) {
    return { ok: false, message: `연결 실패: ${err instanceof ChatError ? err.message : '알 수 없는 오류예요.'}` };
  }
}

export function personaName(key) {
  return PERSONAS[key]?.name ?? PERSONAS.explorer.name;
}
