// Gemini 챗봇 "구름이" (REST generateContent, 브라우저에서 직접 호출)
// API 키는 코드에 넣지 않는다. 화면에서 입력 → sessionStorage(기본) 또는 localStorage(사용자 선택).
// 키는 요청 헤더(x-goog-api-key)에만 쓰고, 콘솔·화면·패널에 절대 내보내지 않는다.
// 서버로 가는 것: 동적 System Prompt(감정 숫자 변수) + 사용자가 쓴 글 + 구름이의 이전 답. 영상·이미지·랜드마크는 보내지 않는다.
import { collectSignals, buildSystemPrompt, PERSONAS } from './persona.js';

/* ==================== 설정 상수 ==================== */
// 모델 이름은 이 상수 하나로 관리한다. 2026-12-12 공식 문서(ai.google.dev → aistudio.google.com/docs/models)에서
// 최신 Stable Flash 계열로 확인한 이름.
export const GEMINI_MODEL = 'gemini-3.8-flash';
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const HISTORY_TURNS = 6;          // 최근 대화 6턴(사용자·구름이 한 쌍 = 1턴)을 함께 보낸다
const REQUEST_TIMEOUT_MS = 25000;
const MAX_OUTPUT_TOKENS = 1024;   // 생각(thinking) 토큰도 여기에 포함되므로 넉넉히
const THINKING_LEVEL = 'LOW';     // 짧은 대화라 생각은 적게(응답 속도 우선)
/* ================================================== */

const KEY_NAME = 'mw_gemini_key';

export function loadApiKey() {
  return sessionStorage.getItem(KEY_NAME) || localStorage.getItem(KEY_NAME) || '';
}

export function isKeyRemembered() {
  return localStorage.getItem(KEY_NAME) !== null;
}

export function saveApiKey(key, remember) {
  clearApiKey();
  (remember ? localStorage : sessionStorage).setItem(KEY_NAME, key);
}

export function clearApiKey() {
  sessionStorage.removeItem(KEY_NAME);
  localStorage.removeItem(KEY_NAME);
}

/* ---------- 대화 기록 (이 탭 메모리에만, 저장하지 않음) ---------- */
const history = []; // { role: 'user' | 'model', text }
let lastRequest = null;
let offlineNoticeShown = false; // 키 없음 안내는 처음 한 번만 (키를 저장하면 다시 보일 수 있게 초기화) // 패널 표시용: { at, mode, model, signals, systemPrompt }

export function getLastRequest() { return lastRequest; }

/* ---------- 위기 표현 (오프라인에서도 안전 안내가 빠지지 않게 하는 보조 장치) ---------- */
const CRISIS_PATTERN = /죽고\s*싶|자살|자해|사라지고\s*싶|살기\s*싫|살고\s*싶지\s*않|끝내고\s*싶|목숨|손목을?\s*긋/;
export const CRISIS_MESSAGE =
  '많이 힘든 마음을 말해 주셔서 고마워요. 혼자 견디지 않으셔도 돼요, 지금 자살예방상담전화 109나 정신건강위기상담전화 1577-0199(24시간)에 연락해 이야기 나눠 보시면 좋겠어요.';

export function hasCrisisSignal(text) {
  return CRISIS_PATTERN.test(text);
}

/* ---------- 오프라인 답변 (키가 없거나 호출이 실패해도 시연이 끊기지 않게) ---------- */
const AMBIGUOUS_REPLY = '놀란 것 같아요. 좋은 놀람이에요, 아니면 당황스러운 쪽이에요?';
const OFFLINE_REPLIES = {
  coach: [
    '표정으로는 마음이 조금 급해진 것처럼 읽혀요. 숨을 4초 들이쉬고 6초 내쉬기를 세 번만 해 볼까요?',
    '지금은 속도를 조금 늦춰도 괜찮아요. 오늘 할 일 중 10분이면 끝나는 것 하나만 골라 보세요.',
  ],
  comfort: [
    '오늘 많이 지치셨을 수도 있겠어요. 5분만 쉬면서 물 한 잔 마시고 오시는 건 어떨까요?',
    '여기까지 버틴 것만으로도 충분히 애쓰셨어요. 오늘 해낸 일 하나를 적어 보면 조금 가벼워질지도 몰라요.',
  ],
  focus: [
    '표정으로는 꽤 차분하게 읽혀요. 25분 타이머를 맞추고 첫 과제 하나만 정해서 시작해 볼까요?',
    '지금 흐름이 공부하기 좋아 보여요. 가장 쉬운 문제 하나부터 손을 대 보세요.',
  ],
  energy: [
    '표정으로는 기운이 좋아 보이는 쪽으로 읽혀요. 이 흐름에서 조금 어려운 문제 하나를 목표로 잡아 볼까요?',
    '좋은 흐름이 이어지고 있는 것 같아요. 지금 잘 되는 방법을 한 줄로 적어 두면 다음에도 도움이 돼요.',
  ],
  explorer: [
    '표정만으로는 아직 잘 모르겠어요. 지금 기분을 한 단어로 알려 주실래요?',
    '마음이 조금 흐릿한 날일 수도 있겠어요. 지금 가장 신경 쓰이는 일이 하나 있다면 뭐예요?',
  ],
};
const offlineIndex = {};

function offlineReply(signals) {
  if (signals.ambiguousValence) return AMBIGUOUS_REPLY;
  const list = OFFLINE_REPLIES[signals.personaKey] ?? OFFLINE_REPLIES.explorer;
  const i = offlineIndex[signals.personaKey] ?? 0;
  offlineIndex[signals.personaKey] = (i + 1) % list.length;
  return list[i];
}

/* ---------- 오류 → 한국어 안내 ---------- */
class ChatError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

function describeHttpError(status, body) {
  const msg = String(body?.error?.message ?? '');
  const reason = JSON.stringify(body?.error?.details ?? '');
  const keyProblem = /API[_ ]?key/i.test(msg) || /API_KEY/.test(reason);
  if (status === 429) return new ChatError('quota', '요청 한도를 넘었어요(429). 1분쯤 기다렸다가 다시 보내 주세요.');
  if (status === 403) return new ChatError('key', 'API 키에 이 모델을 쓸 권한이 없어요(403). 키가 맞는지, Gemini API가 켜진 키인지 확인해 주세요.');
  if (status === 400 && keyProblem) return new ChatError('key', 'API 키가 올바르지 않아요(400). 키를 다시 붙여 넣고 저장해 주세요.');
  if (status === 401) return new ChatError('key', 'API 키를 확인할 수 없어요(401). 키를 다시 저장해 주세요.');
  if (status === 400) return new ChatError('request', '요청 형식에 문제가 있어요(400). 잠시 뒤 다시 시도해 주세요.');
  if (status === 404) return new ChatError('model', `모델(${GEMINI_MODEL})을 찾지 못했어요(404). chat.js의 모델 이름을 확인해 주세요.`);
  if (status >= 500) return new ChatError('server', `Gemini 서버가 잠시 응답하지 않아요(${status}). 조금 뒤 다시 시도해 주세요.`);
  return new ChatError('unknown', `알 수 없는 오류가 났어요(${status}).`);
}

/* ---------- Gemini 호출 ---------- */
// 보내는 것: systemInstruction(텍스트) + contents(대화 글). 다른 데이터는 넣지 않는다.
async function callGemini(apiKey, systemPrompt, contents) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(`${API_BASE}/${GEMINI_MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          thinkingConfig: { thinkingLevel: THINKING_LEVEL },
        },
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw new ChatError('timeout', '응답이 너무 오래 걸려요. 네트워크를 확인하고 다시 보내 주세요.');
    throw new ChatError('network', '인터넷 연결을 확인해 주세요. Gemini 서버에 닿지 못했어요.');
  } finally {
    clearTimeout(timer);
  }

  let body = null;
  try { body = await res.json(); } catch { /* 본문이 JSON이 아닐 수 있다 */ }
  if (!res.ok) throw describeHttpError(res.status, body);

  if (body?.promptFeedback?.blockReason) {
    throw new ChatError('blocked', '이 메시지에는 답하기 어려워요. 표현을 바꿔서 다시 말해 주세요.');
  }
  const cand = body?.candidates?.[0];
  const text = (cand?.content?.parts ?? [])
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('')
    .trim();
  if (!text) {
    const why = cand?.finishReason === 'MAX_TOKENS' ? '답이 너무 길어져 끊겼어요.' : '빈 답이 왔어요.';
    throw new ChatError('empty', `${why} 다시 한 번 보내 주세요.`);
  }
  return text;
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
  const signals = collectSignals();
  const systemPrompt = buildSystemPrompt(signals);
  const crisis = hasCrisisSignal(userText);
  history.push({ role: 'user', text: userText });

  const apiKey = loadApiKey();
  const base = { at: new Date(), model: GEMINI_MODEL, signals, systemPrompt };

  if (!apiKey) {
    lastRequest = { ...base, mode: 'offline', note: 'API 키가 없어 전송하지 않음' };
    const reply = crisis ? CRISIS_MESSAGE : offlineReply(signals);
    history.push({ role: 'model', text: reply });
    return {
      reply, mode: 'offline', crisis: false, suggestTool: null,
      notice: offlineNoticeShown ? null : (offlineNoticeShown = true, 'API 키가 없어 오프라인 모드로 답했어요. 위쪽 칸에 Gemini API 키를 저장하면 구름이가 직접 답해요.'),
    };
  }

  offlineNoticeShown = false;
  lastRequest = { ...base, mode: 'online', note: `${GEMINI_MODEL}에 전송` };
  try {
    const raw = await callGemini(apiKey, systemPrompt, recentContents());
    const { reply, suggestTool } = splitToolTag(raw);
    history.push({ role: 'model', text: reply });
    // 모델이 위기 안내를 빠뜨렸으면 안전 문구를 따로 덧붙인다
    const needsSafety = crisis && !/109|1577-0199/.test(reply);
    return { reply, mode: 'online', crisis: needsSafety, suggestTool, notice: null };
  } catch (err) {
    const notice = err instanceof ChatError ? err.message : '알 수 없는 오류가 났어요.';
    console.warn('[구름이] Gemini 호출 실패:', err instanceof ChatError ? err.kind : 'unknown'); // 키·요청 본문은 찍지 않는다
    lastRequest = { ...lastRequest, mode: 'offline', note: `전송 실패 → 오프라인 답변 (${notice})` };
    const reply = crisis ? CRISIS_MESSAGE : offlineReply(signals);
    history.push({ role: 'model', text: reply });
    return { reply, mode: 'offline', crisis: false, suggestTool: null, notice: `${notice} 그동안은 오프라인 모드로 답할게요.` };
  }
}

export function personaName(key) {
  return PERSONAS[key]?.name ?? PERSONAS.explorer.name;
}
