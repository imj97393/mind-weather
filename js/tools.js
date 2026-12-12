// 10단계: 감정 사전 탭의 "마음 전환 도구" 화면 연결 (호흡 가이드 · 응원 한마디 · 음악 분위기 · 마음 색·간식)
// 고르기 규칙·문구는 toolpicks.js(순수 함수). 여기서는 버튼, 타이머, 마음 일지 기록만 한다.
// 기록 방식은 마음 이름 붙이기와 같다: recordEvent(EVENT.TOOL, { name, phase: 'start'|'end', completed, detail })
// → 종료 이벤트에 전후 10초 Δ가 자동으로 걸리고 "구름이 반응 효과" 표에 나온다. 사용자 글은 받지 않는다.
import { state } from './state.js';
import { recordEvent, EVENT } from './timeline.js';
import { deltaText } from './dictionary.js';
import { requestGeminiOnce, isOfflineForced, isSaveMode, loadApiKey, budgetBlocked } from './chat.js';
import {
  breathOptions, breathPhaseAt, totalSeconds, PHASE_TEXT, BREATH_PATTERNS,
  pickCheer, CHEER_PROMPT, cheerUserText, parseCheerLine,
  pickMusicMoods, youtubeSearchUrl, pickColorSnack,
} from './toolpicks.js';

export const TOOL_NAMES = { breath: '호흡 가이드', cheer: '응원 한마디', music: '음악 분위기 추천', color: '마음 색·간식 추천' };
const CHEER_TIMEOUT_MS = 15000;     // Gemini 한 줄 대기 (chat.js 내부 예산 20초보다 짧게)
const CHEER_AI_MAX_PER_SESSION = 3; // 한 번 켤 때 Gemini는 최대 3번까지(나머지는 준비된 문구) — 채팅 한도를 아끼려고
const BREATH_TICK_MS = 200;
const WEATHER_KO = { sunny: '☀️ 햇살', breeze: '🍃 산들바람', rain: '🌧️ 비', storm: '⛈️ 폭풍', fog: '🌫️ 안개' };
const WEATHER_PLAIN = { sunny: '햇살', breeze: '산들바람', rain: '비', storm: '폭풍', fog: '안개' };
const FOCUS_KO = { focused: '집중', drowsy: '졸림', away: '자리 비움', restless: '산만', unknown: '알 수 없음' };

const $ = (id) => document.getElementById(id);
const show = (id, on) => { const el = $(id); if (el) el.hidden = !on; };

// 지금 정서 값의 사본(도구를 시작한 순간 기준으로 고른다)
function ctxNow() {
  const e = state.emotion;
  return { weather: e.weather, valence: e.valence, arousal: e.arousal, focusState: e.focusState, currentEmotion: e.currentEmotion };
}
function faceNow() {
  const em = state.emotion;
  return em.valence !== null && em.source !== null
    && (state.app.simulate || (state.app.cameraOn && state.vision.faceDetected !== false));
}

/* ---------- 공통: 도구 한 번 쓰기(시작·종료 기록 + 전후 Δ 표시) ---------- */
function makeSession(key) {
  const s = { key, name: TOOL_NAMES[key], startEv: null, endEv: null, timer: 0, token: 0 };
  s.active = () => !!s.startEv && !s.endEv;
  s.start = (detail) => {
    clearInterval(s.timer);
    s.endEv = null;
    s.token += 1;
    const el = $(`${key}-delta`); if (el) el.textContent = '';
    s.startEv = recordEvent(EVENT.TOOL, { name: s.name, phase: 'start', ...(detail ? { detail } : {}) });
  };
  s.end = (completed, detail) => {
    if (!s.active()) return;
    s.token += 1; // 기다리던 비동기 결과(Gemini)는 버린다
    s.endEv = recordEvent(EVENT.TOOL, { name: s.name, phase: 'end', completed, ...(detail ? { detail } : {}) });
    const ev = s.endEv;
    const cam = faceNow();
    const paint = () => { const el = $(`${key}-delta`); if (el) el.textContent = deltaText(ev, cam); };
    paint();
    if (!cam) return;
    s.timer = setInterval(() => {
      paint();
      if (!ev?.loop || ev.loop.status !== 'pending') clearInterval(s.timer);
    }, 1000);
  };
  return s;
}
const sessions = { breath: makeSession('breath'), cheer: makeSession('cheer'), music: makeSession('music'), color: makeSession('color') };

/* ---------- 1) 호흡 가이드 ---------- */
let breath = { timer: 0, pattern: null, t0: 0, lastPhase: null, lastRound: 0 };

function renderBreathChoice() {
  if (sessions.breath.active()) return;
  const opts = breathOptions(ctxNow());
  const box = $('breath-choice');
  const desc = $('breath-desc');
  if (opts.length === 1) {
    box.hidden = true;
    box.replaceChildren();
    desc.textContent = '들이쉬기 4초 · 멈추기 7초 · 내쉬기 8초를 4번 해요.';
    return;
  }
  if (box.childElementCount === opts.length && !box.hidden) return; // 이미 그려 둠(고른 값 유지)
  desc.textContent = '마음이 많이 바빠 보여요. 4-7-8 또는 더 짧은 4-4-6 중에서 골라요(각 4번).';
  box.replaceChildren(...opts.map((p, i) => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio'; input.name = 'breath-pattern'; input.value = p.id; input.checked = i === 0;
    const span = document.createElement('span');
    span.textContent = `${p.label} · 약 ${totalSeconds(p)}초`;
    label.append(input, span);
    return label;
  }));
  box.hidden = false;
}

function selectedPattern() {
  const picked = document.querySelector('input[name="breath-pattern"]:checked');
  return BREATH_PATTERNS[picked?.value] ?? BREATH_PATTERNS['478'];
}

function startBreath() {
  const p = selectedPattern();
  breath = { timer: 0, pattern: p, t0: Date.now(), lastPhase: null, lastRound: 0 };
  sessions.breath.start(p.label);
  show('breath-choice', false);
  show('breath-stage', true);
  show('breath-start', false);
  show('breath-stop', true);
  tickBreath();
  breath.timer = setInterval(tickBreath, BREATH_TICK_MS);
  $('breath-stop').focus();
}

function tickBreath() {
  const p = breath.pattern;
  const ph = breathPhaseAt(p, Date.now() - breath.t0);
  if (ph.done) { finishBreath(true, p.rounds); return; }
  const circle = $('breath-circle');
  if (ph.phase !== breath.lastPhase || ph.round !== breath.lastRound) {
    // 움직임 줄이기 설정이면 원은 그대로 두고(CSS) 숫자·문구·막대로만 안내한다
    circle.style.transitionDuration = matchMedia('(prefers-reduced-motion: reduce)').matches ? '0s' : `${ph.phaseSec}s`;
    circle.className = `breath-circle is-${ph.phase}`;
    $('breath-phase').textContent = `${PHASE_TEXT[ph.phase]} (${ph.phaseSec}초)`;
    $('breath-round').textContent = `${ph.round} / ${p.rounds}번째`;
    breath.lastPhase = ph.phase;
    breath.lastRound = ph.round;
  }
  $('breath-count').textContent = String(ph.remaining);
  $('breath-bar').style.width = `${Math.round(ph.progress * 100)}%`;
}

function finishBreath(completed, roundsDone) {
  clearInterval(breath.timer);
  breath.timer = 0;
  const p = breath.pattern;
  sessions.breath.end(completed, `${p?.label ?? ''} · ${roundsDone}/${p?.rounds ?? 4}번`);
  $('breath-circle').className = 'breath-circle';
  $('breath-phase').textContent = completed ? '잘했어요. 이제 평소처럼 편하게 숨 쉬어요.' : '그만뒀어요. 평소처럼 편하게 숨 쉬어요.';
  $('breath-count').textContent = '';
  show('breath-stop', false);
  show('breath-start', true);
  $('breath-start').textContent = '한 번 더 하기';
  renderBreathChoice();
}
function stopBreath() {
  if (!breath.pattern) return;
  const ph = breathPhaseAt(breath.pattern, Date.now() - breath.t0);
  finishBreath(false, Math.max(0, ph.round - 1));
}

/* ---------- 2) 응원 한마디 ---------- */
let cheer = { last: null, aiUsed: 0, aiCount: 0, poolCount: 0, busy: false };

// API 키가 있고, 오프라인 강제·절약 모드가 아니고, 쓸 수 있는 모델(한도)이 남아 있을 때만 Gemini
export function cheerAIAvailable() {
  return !!loadApiKey() && !isOfflineForced() && !isSaveMode() && !budgetBlocked() && navigator.onLine !== false;
}

function setCheerBusy(on) {
  cheer.busy = on;
  const b = $('cheer-next');
  if (b) b.disabled = on;
}

function showCheer(line, source, note = '') {
  const box = $('cheer-line');
  box.textContent = line;
  box.hidden = false;
  $('cheer-source').textContent = source === 'ai'
    ? '✨ 구름이(Gemini)가 새로 만든 한마디예요'
    : `📝 준비된 문구에서 골랐어요${note ? ` · ${note}` : ''}`;
  cheer.last = line;
  if (source === 'ai') cheer.aiCount += 1; else cheer.poolCount += 1;
}

async function nextCheer() {
  if (cheer.busy) return;
  const ctx = ctxNow();
  const s = sessions.cheer;
  if (cheer.aiUsed >= CHEER_AI_MAX_PER_SESSION || !cheerAIAvailable()) {
    const why = cheer.aiUsed >= CHEER_AI_MAX_PER_SESSION ? 'AI 한도를 아끼려고 이번엔 준비된 문구로 해요' : (loadApiKey() ? 'AI를 지금 쓸 수 없어요' : 'API 키 없이도 돼요');
    showCheer(pickCheer(ctx, cheer.last), 'pool', why);
    return;
  }
  cheer.aiUsed += 1;
  const token = s.token;
  setCheerBusy(true);
  $('cheer-source').textContent = '☁️ 구름이가 한마디 고르는 중…';
  let line = null;
  let why = '';
  try {
    const text = await Promise.race([
      requestGeminiOnce(CHEER_PROMPT, cheerUserText(ctx), { json: true, label: '응원 한마디' }),
      new Promise((_, rej) => { setTimeout(() => rej(Object.assign(new Error('timeout'), { kind: 'timeout' })), CHEER_TIMEOUT_MS); }),
    ]);
    line = parseCheerLine(text, cheer.last);
    if (!line) why = 'AI 답이 알맞지 않아서';
  } catch (err) {
    why = err?.kind === 'timeout' ? `${CHEER_TIMEOUT_MS / 1000}초 안에 답이 없어서` : 'AI와 연결되지 않아서';
  }
  if (token !== s.token) return; // 그사이 마쳤으면 버린다
  setCheerBusy(false);
  if (line) showCheer(line, 'ai');
  else showCheer(pickCheer(ctx, cheer.last), 'pool', why);
}

function startCheer() {
  cheer = { last: cheer.last, aiUsed: 0, aiCount: 0, poolCount: 0, busy: false }; // 직전 문구는 기억(연속 금지)
  sessions.cheer.start();
  show('cheer-start', false);
  show('cheer-next', true);
  show('cheer-end', true);
  nextCheer();
}
function endCheer() {
  setCheerBusy(false);
  sessions.cheer.end(true, `Gemini ${cheer.aiCount} · 준비된 문구 ${cheer.poolCount}`);
  show('cheer-next', false);
  show('cheer-end', false);
  show('cheer-start', true);
  $('cheer-start').textContent = '다시 듣기';
}

/* ---------- 3) 음악 분위기 추천 ---------- */
let music = { opened: [], shown: [] };

function startMusic() {
  const pick = pickMusicMoods(ctxNow());
  music = { opened: [], shown: pick.moods.map((m) => m.label) };
  sessions.music.start(pick.title);
  $('music-desc').textContent = `${pick.title}에 어울리는 분위기 3가지예요. 가사 없는 연주 위주로 찾아요.`;
  $('music-list').replaceChildren(...pick.moods.map((m) => {
    const li = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = `${m.icon} ${m.label}`;
    const why = document.createElement('small');
    why.textContent = m.why;
    const a = document.createElement('a');
    a.href = youtubeSearchUrl(m.query);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.referrerPolicy = 'no-referrer';
    a.textContent = 'YouTube에서 찾기 ↗';
    a.setAttribute('aria-label', `${m.label} — YouTube 검색 결과 열기 (외부 사이트, 새 탭)`);
    a.addEventListener('click', () => { if (!music.opened.includes(m.label)) music.opened.push(m.label); });
    li.append(title, why, a);
    return li;
  }));
  show('music-list', true);
  show('music-note', true);
  show('music-start', false);
  show('music-end', true);
}
function endMusic() {
  sessions.music.end(true, `연 링크: ${music.opened.length ? music.opened.join('·') : '없음'}`);
  show('music-end', false);
  show('music-start', true);
  $('music-start').textContent = '다시 추천 보기';
}

/* ---------- 4) 오늘의 마음 색 · 공부 간식 ---------- */
let colorPick = { last: {}, count: 0 };

function paintColor() {
  const pick = pickColorSnack(state.emotion.weather, colorPick.last);
  colorPick.last = { color: pick.color.name, snack: pick.snack.name };
  colorPick.count += 1;
  const sw = $('color-swatch');
  sw.style.background = pick.color.hex;
  sw.style.color = pick.color.ink;
  $('color-name').textContent = pick.color.name;
  $('color-hex').textContent = pick.color.hex;
  $('color-why').textContent = `${WEATHER_KO[pick.weather]} 날씨 — ${pick.color.why}`;
  $('snack-icon').textContent = pick.snack.icon;
  $('snack-name').textContent = pick.snack.name;
  $('snack-why').textContent = pick.snack.why;
  show('color-result', true);
}
function startColor() {
  colorPick.count = 0;
  sessions.color.start(WEATHER_PLAIN[state.emotion.weather] ?? '안개');
  paintColor();
  show('color-start', false);
  show('color-next', true);
  show('color-end', true);
}
function endColor() {
  sessions.color.end(true, `마음 색: ${colorPick.last.color ?? '—'} · 간식: ${colorPick.last.snack ?? '—'}`);
  show('color-next', false);
  show('color-end', false);
  show('color-start', true);
  $('color-start').textContent = '다시 추천 받기';
}

/* ---------- 연결 ---------- */
function renderNow() {
  const el = $('tools-now');
  if (el) el.textContent = `지금: ${WEATHER_KO[state.emotion.weather] ?? '🌫️ 안개'} · 집중 ${FOCUS_KO[state.emotion.focusState] ?? '알 수 없음'}`;
  renderBreathChoice();
}

// 구름이 대화의 추천 칩에서 부른다: 감정 사전 탭이 열린 뒤 그 도구 카드로 이동
const CARD_OF = { breathing: 'tool-breath', cheer: 'tool-cheer', music: 'tool-music', color: 'tool-color' };
export function focusTool(key) {
  const card = $(CARD_OF[key]);
  if (!card) return;
  card.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  card.querySelector('.btn--primary:not([hidden])')?.focus({ preventScroll: true });
}

export function initTools() {
  if (!$('tools-card')) return;
  $('breath-start').addEventListener('click', startBreath);
  $('breath-stop').addEventListener('click', stopBreath);
  $('cheer-start').addEventListener('click', startCheer);
  $('cheer-next').addEventListener('click', nextCheer);
  $('cheer-end').addEventListener('click', endCheer);
  $('music-start').addEventListener('click', startMusic);
  $('music-end').addEventListener('click', endMusic);
  $('color-start').addEventListener('click', startColor);
  $('color-next').addEventListener('click', paintColor);
  $('color-end').addEventListener('click', endColor);
  renderNow();
  setInterval(() => { if (state.app.mode === 'dictionary') renderNow(); }, 2000);
}

export function _sessions() { return sessions; } // 테스트용
