// 화면 틀: 모드 탭, 카메라 동의, API 키 입력, 카메라 버튼, 날씨 배경, 표정 카드, 마음 지도, 개발용 시뮬레이션
// 표정 카드·마음 지도·날씨 배경은 state(state.emotion, state.vision)만 읽어서 그린다. 계산은 emotion.js가 한다.
import { state } from './state.js';
import {
  WEATHER_NAMES, EMOTIONS, EMOTION_NAMES, LOW_CONFIDENCE,
  analyzeScores, setEmotion, clearEmotion, getSensitivity, setSensitivity, toDisplayProb,
  WEATHER_HOLD_SECONDS,
} from './emotion.js';
import {
  loadApiKey, isKeyRemembered, saveApiKey, clearApiKey, sendChat, getLastRequest, personaName, CRISIS_MESSAGE, testConnection,
  getApiErrors, clearApiErrors, getCallStats, getModelStats, remainingCallsToday, isBudgetLow, budgetSummary,
  getResponseLog, setQualityMode, getModelNames,
} from './chat.js';
import { loadSaveMode, storeSaveMode, loadQualityMode, storeQualityMode, clockText } from './quota.js';
import { startCamera, stopCamera, recalibrate } from './vision.js';
import { analyzeMessage, applyReplyTextEmotion, textArousal, FACE_WINDOW_MS } from './textemotion.js';
import { choosePersona } from './persona.js';
import { recordEvent, EVENT, showJournal, resetJournal } from './timeline.js';
import { focusDictionary } from './dictionary.js';
import { focusTool } from './tools.js';
import { onModeChange } from './focusview.js';
import { FOCUS_NAMES, FOCUS_ICONS, setFocusSim, getFocusSim, CONFUSION_MIN_EACH, CONFUSION_SUM_TH,
  CONFUSION_WEAK_BROW_MIN, CONFUSION_WEAK_SQUINT_MIN, CONFUSION_WEAK_SUM_TH } from './focus.js';

const CONSENT_KEY = 'mw_consent';
const WEATHERS = Object.keys(WEATHER_NAMES);
const WEATHER_MOODS = {
  sunny: { emoji: '☀️', mood: '마음이 환하게 켜진 날' },
  breeze: { emoji: '🍃', mood: '편안하게 흘러가는 날' },
  rain: { emoji: '🌧️', mood: '기운이 가라앉은 날' },
  storm: { emoji: '⛈️', mood: '마음이 거세게 출렁이는 날' },
  fog: { emoji: '🌫️', mood: '아직 마음이 흐릿한 날' },
};
// 놀람의 쾌/불쾌 방향을 알 수 없어 안개일 때 날씨 카드 문구
const AMBIGUOUS_SURPRISE_MOOD = '놀랐어요. 좋은 놀람인지 알려 주세요';
// 놀람이 모호했는데 말로 방향이 정해졌을 때 (날씨는 그대로 안개, 안내 문구만 바꾼다)
const SURPRISE_RESOLVED_MOOD = {
  positive: '놀랐지만 말로는 좋은 놀람 같아요',
  negative: '놀랐고, 말로는 당황스러운 쪽 같아요',
};
const TEXT_MARKER_SHOW_MS = 6000; // 말 마커(◆)·점선을 보여 주는 시간. 그 뒤 2초에 걸쳐 사라진다(CSS)

const RENDER_INTERVAL_MS = 100; // 표정 카드는 초당 10회만 다시 그린다(프레임마다 DOM을 고치지 않음)

// 마음 지도 (SVG 좌표: 중심 100,100, 반지름 90 = 값 1)
const MAP_CENTER = 100;
const MAP_RADIUS = 90;
const TRAIL_MS = 5000;          // 꼬리 길이: 최근 약 5초
const TRAIL_SAMPLE_MS = 100;    // 꼬리 점 간격
const TRAIL_PIECES = 5;         // 1초씩 5조각, 오래될수록 옅게

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let lightningTimer = null;
let shownWeather = null; // 지금 배경에 그려진 날씨 (자동이면 state.emotion.weather, 수동이면 state.app.manualWeather)

const $ = (id) => document.getElementById(id);

export function initUI() {
  initTabs();
  initKeyBox();
  initCamera();
  initParticles();
  initDevWeather();
  initEmotionCard();
  initMap();
  initSimulation();
  initSensitivity();
  initChat();
  initIncongruenceDev();
  initFocusDev();
  setInterval(renderTick, RENDER_INTERVAL_MS);
  renderTick();
}

/* ---------- 모드 탭 ---------- */
function initTabs() {
  const tabs = [...document.querySelectorAll('.mode-tab')];

  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => setMode(tab.dataset.mode));
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
      next.focus();
      setMode(next.dataset.mode);
    });
  });
}

export function setMode(mode) {
  state.app.mode = mode;
  document.querySelectorAll('.mode-tab').forEach((tab) => {
    const on = tab.dataset.mode === mode;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
  });
  document.querySelectorAll('.mode-panel').forEach((panel) => {
    panel.hidden = panel.id !== `mode-${mode}`;
  });
  if (mode === 'timeline') showJournal(); // 패널이 보인 뒤에 그려야 차트 크기가 맞는다
  onModeChange(mode); // 집중 모드: 소리 유지 설정·알림 점
}

/* ---------- 날씨 배경 ----------
   state.emotion.weather(자동) 또는 state.app.manualWeather(수동)가 바뀌었을 때만 body 클래스를 바꾼다.
   하늘색·입자 전환(1.2초)은 CSS가 담당한다. */
function applyWeatherView(weather) {
  if (!WEATHERS.includes(weather)) return;
  shownWeather = weather;
  WEATHERS.forEach((w) => document.body.classList.toggle(`weather-${w}`, w === weather));
  $('weather-name').textContent = WEATHER_NAMES[weather];
  $('weather-emoji').textContent = WEATHER_MOODS[weather].emoji;
  scheduleLightning();
}

function renderWeather() {
  const em = state.emotion;
  const auto = state.app.weatherAuto;
  const view = auto ? em.weather : state.app.manualWeather;
  put('weatherView', view, applyWeatherView);
  // 문구는 같은 안개 안에서도 이유에 따라 달라지므로 따로 그린다.
  const surprised = auto && view === 'fog' && em.weatherCause === 'ambiguousSurprise';
  let desc = WEATHER_MOODS[view].mood;
  if (surprised) desc = SURPRISE_RESOLVED_MOOD[em.surpriseDirection] ?? AMBIGUOUS_SURPRISE_MOOD;
  put('weatherDesc', desc,
    (t) => { $('weather-desc').textContent = t; });
  put('weatherReason', auto ? weatherReason(em) : `수동 고정 (개발용) → ${WEATHER_NAMES[state.app.manualWeather]}`,
    (t) => { $('weather-reason').textContent = t; });
}

const signed = (x) => `${x < 0 ? '−' : '+'}${Math.abs(x).toFixed(2)}`;

// 날씨 이름 옆 한 줄 이유. 예: "쾌 +0.42, 각성 −0.18 → 산들바람"
function weatherReason(em) {
  const name = WEATHER_NAMES[em.weather];
  const va = em.valence === null ? '' : `쾌 ${signed(em.valence)}, 각성 ${signed(em.arousal)}`;
  let text;
  switch (em.weatherCause) {
    case 'quadrant': text = `${va} → ${name}`; break;
    case 'ambiguousSurprise': text = `놀람 · ${va} · 좋고 싫음이 아직 모호함 → ${name}`; break;
    case 'center': text = `${va} · 중심 근처 → ${name}`; break;
    case 'lowConfidence': text = `확신도 ${Math.round(em.confidence * 100)}% · 감정이 애매함 → ${name}`; break;
    case 'noFace': text = `얼굴이 보이지 않음 → ${name}`; break;
    default: text = `표정 정보 없음 → ${name}`;
  }
  if (em.weatherPending) text += ` (${WEATHER_NAMES[em.weatherPending]}${josaRo(em.weatherPending)} 바뀌는 중…)`;
  return text;
}

// '비로', '햇살로', '산들바람으로', '폭풍으로', '옅은 안개로'
function josaRo(weather) {
  const last = WEATHER_NAMES[weather].at(-1).charCodeAt(0) - 0xac00;
  const jong = last >= 0 && last < 11172 ? last % 28 : 0;
  return jong === 0 || jong === 8 ? '로' : '으로';
}

// 반짝이·나뭇잎·빗방울을 무작위 위치에 만든다. 움직임은 CSS가 담당한다.
function initParticles() {
  document.querySelectorAll('[data-particle]').forEach((box) => {
    for (let i = 0; i < Number(box.dataset.count); i += 1) {
      const p = document.createElement('i');
      p.className = box.dataset.particle;
      p.style.setProperty('--x', Math.random());
      p.style.setProperty('--y', Math.random());
      p.style.setProperty('--r', Math.random()); // 크기·속도·시작 시점의 개인차
      box.append(p);
    }
  });
}

// 폭풍일 때 4~8초 간격으로 번개를 한 번씩만 친다. 움직임 줄이기 설정이면 치지 않는다.
function scheduleLightning() {
  clearTimeout(lightningTimer);
  const storm = document.querySelector('.fx-storm');
  storm.classList.remove('is-flash');
  if (shownWeather !== 'storm') return;

  lightningTimer = setTimeout(() => {
    scheduleLightning();
    if (reducedMotion.matches) return;
    void storm.offsetWidth; // 애니메이션을 처음부터 다시 시작
    storm.classList.add('is-flash');
  }, 4000 + Math.random() * 4000);
}

/* ---------- 개발용: 날씨 배경 자동/수동 ----------
   자동(기본): 배경이 state.emotion.weather를 따른다. 수동: 버튼으로 고른 날씨에 배경을 고정한다.
   수동이어도 state.emotion.weather 계산은 계속된다(배경만 고정). */
function initDevWeather() {
  $('weather-auto').addEventListener('click', () => setWeatherAuto(true));
  $('weather-manual').addEventListener('click', () => setWeatherAuto(false));
  $('dev-weather').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-weather]');
    if (!btn || state.app.weatherAuto) return;
    state.app.manualWeather = btn.dataset.weather;
    renderDevWeather();
    renderTick();
  });
  renderDevWeather();
}

function setWeatherAuto(auto) {
  state.app.weatherAuto = auto;
  if (!auto) state.app.manualWeather = shownWeather ?? state.emotion.weather; // 지금 보이는 날씨에서 시작
  renderDevWeather();
  renderTick();
}

function renderDevWeather() {
  const auto = state.app.weatherAuto;
  $('weather-auto').setAttribute('aria-pressed', String(auto));
  $('weather-manual').setAttribute('aria-pressed', String(!auto));
  $('dev-weather').querySelectorAll('[data-weather]').forEach((btn) => {
    btn.disabled = auto;
    btn.setAttribute('aria-pressed', String(!auto && btn.dataset.weather === state.app.manualWeather));
  });
  $('weather-mode-help').textContent = auto
    ? `자동: 표정(또는 시뮬레이션)으로 계산한 날씨를 따라가요. 판정이 ${WEATHER_HOLD_SECONDS}초 동안 같아야 바뀌어요. 아래 버튼은 수동일 때만 써요.`
    : '수동: 아래 버튼으로 고른 날씨에 배경이 고정돼요. 표정 계산은 계속되고, 자동으로 돌리면 다시 따라가요.';
}

/* ---------- API 키 ---------- */
function initKeyBox() {
  const input = $('api-key');
  const remember = $('key-remember');

  $('key-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const key = input.value.trim();
    if (!key) {
      showKeyStatus('키를 먼저 입력해 주세요');
      return;
    }
    saveApiKey(key, remember.checked);
    input.value = ''; // 저장 후 입력칸에 키를 남기지 않는다
    renderKeyStatus();
  });

  $('key-clear').addEventListener('click', () => {
    clearApiKey();
    input.value = '';
    remember.checked = false;
    renderKeyStatus();
  });

  remember.checked = isKeyRemembered();
  initKeyGuide();
  renderKeyStatus();
}

/* ---------- 키 없이 처음 여는 사람을 위한 안내 (마음 날씨 탭 상단 카드 + 방법 모달) ----------
   카드는 키가 없고 닫은 적이 없을 때만 보인다. 그 밖에는 작은 링크로 다시 연다. */
const KEY_GUIDE_CLOSED = 'mw_key_guide_closed';
let keyGuideReopened = false;

function initKeyGuide() {
  $('key-guide-close').addEventListener('click', () => {
    localStorage.setItem(KEY_GUIDE_CLOSED, '1');
    keyGuideReopened = false;
    renderKeyGuide();
    $('key-guide-reopen').focus();
  });
  $('key-guide-reopen').addEventListener('click', () => {
    keyGuideReopened = true;
    renderKeyGuide();
    $('key-guide-how').focus();
  });
  $('key-guide-how').addEventListener('click', () => $('key-guide-dialog').showModal());
}

function renderKeyGuide() {
  const show = keyGuideReopened || (!loadApiKey() && localStorage.getItem(KEY_GUIDE_CLOSED) !== '1');
  $('key-guide').hidden = !show;
  $('key-guide-reopen').hidden = show;
}

function renderKeyStatus() {
  const input = $('api-key');
  if (loadApiKey()) {
    input.placeholder = '••••••••••••  (저장됨)';
    showKeyStatus(isKeyRemembered() ? '저장됨 · 이 기기에 기억' : '저장됨 · 이 창을 닫으면 지워짐');
  } else {
    input.placeholder = '키를 붙여 넣으세요';
    showKeyStatus('저장된 키 없음');
  }
  renderKeyGuide();
}

function showKeyStatus(text) {
  $('key-status').textContent = text;
}

/* ---------- 카메라 동의와 켜기/끄기 ----------
   동의는 "써도 된다"는 허락일 뿐, 카메라는 "카메라 켜기" 버튼을 눌렀을 때만 켠다(자동 시작 금지). */
function initCamera() {
  $('consent-agree').addEventListener('click', () => {
    setConsent('granted');
    closeConsent();
  });

  $('consent-skip').addEventListener('click', () => {
    stopCamera(); // 동의 다시 보기에서 고른 경우: 켜져 있던 카메라도 끈다
    setConsent('declined');
    closeConsent();
  });

  // 개인정보 안내·동의 다시 보기 / 닫기 / 철회
  $('consent-review').addEventListener('click', openConsent);
  $('consent-close').addEventListener('click', closeConsent);
  $('consent-withdraw').addEventListener('click', withdrawConsent);

  $('camera-toggle').addEventListener('click', onCameraButton);
  $('cam-button').addEventListener('click', onCameraButton);
  $('recalib').addEventListener('click', recalibrate);

  state.app.consent = localStorage.getItem(CONSENT_KEY);
  if (!state.app.consent) openConsent();
}

async function onCameraButton() {
  if (state.app.cameraOn || state.vision.status === 'starting') {
    stopCamera();
  } else if (state.app.consent !== 'granted') {
    openConsent(); // 동의 전에는 카메라를 켜지 않는다
  } else {
    const p = startCamera();
    renderTick();
    await p;
  }
  renderTick();
}

const CONSENT_STATUS_TEXT = {
  granted: '지금 상태: 카메라 사용에 동의했어요.',
  declined: '지금 상태: 카메라 없이 쓰는 중이에요(동의하지 않음).',
};
function openConsent() {
  const c = state.app.consent; // null이면 첫 방문(또는 철회 직후): 처음 팝업과 똑같이 보인다
  const review = c !== null;
  $('consent-status').hidden = !review;
  $('consent-status').textContent = CONSENT_STATUS_TEXT[c] ?? '';
  $('consent-close').hidden = !review;
  $('consent-withdraw').hidden = !review;
  $('consent-withdraw-note').hidden = !review;
  $('consent').hidden = false;
  $('consent-agree').focus();
}

// 동의 철회: 카메라 끄기 + mw_consent 삭제 + 마음 일지 기록(메모리) 초기화. 지우기 전에 확인을 받는다.
function withdrawConsent() {
  if (!window.confirm('동의를 철회할까요?\n\n· 카메라를 끄고\n· 이 브라우저에 저장된 동의 기록(mw_consent)을 지우고\n· 마음 일지 기록(메모리)을 모두 지워요.\n\n지운 기록은 되돌릴 수 없어요.')) return;
  stopCamera();
  localStorage.removeItem(CONSENT_KEY);
  state.app.consent = null;
  resetJournal('동의를 철회해서 카메라를 끄고 기록을 모두 지웠어요. 지금부터 새로 기록해요.');
  renderTick();
  openConsent(); // 처음 방문과 같은 상태로 다시 묻는다
}

function closeConsent() {
  $('consent').hidden = true;
  renderTick();
  $('cam-button').focus();
}

function setConsent(value) {
  state.app.consent = value;
  localStorage.setItem(CONSENT_KEY, value);
}

/* ---------- 표정 카드 ---------- */
const bars = {}; // emotion → { fill, value }
const shown = {}; // 마지막으로 그린 값. 같으면 DOM을 건드리지 않는다

function initEmotionCard() {
  const list = $('emotion-bars');
  for (const e of EMOTIONS) {
    const li = document.createElement('li');
    li.className = `emo emo--${e}`;
    li.innerHTML = '<span class="emo-name"></span><span class="emo-track"><span class="emo-fill"></span></span><span class="emo-value">0%</span>';
    li.querySelector('.emo-name').textContent = EMOTION_NAMES[e];
    list.append(li);
    bars[e] = { fill: li.querySelector('.emo-fill'), value: li.querySelector('.emo-value'), li };
  }

  // 개발용 원점수 칸
  const raw = $('raw-list');
  for (const e of EMOTIONS) {
    const dt = document.createElement('dt');
    dt.textContent = EMOTION_NAMES[e];
    const dd = document.createElement('dd');
    dd.textContent = '—';
    raw.append(dt, dd);
    rawCells[e] = dd;
  }
}
const rawCells = {};

// 값이 바뀐 경우에만 DOM에 쓴다.
function put(key, value, apply) {
  if (shown[key] === value) return;
  shown[key] = value;
  apply(value);
}

function renderTick() {
  put('callStats', JSON.stringify(getCallStats()), renderCallStats); // 호출 수가 바뀔 때만 다시 그린다
  put('modelStats', modelStatsKey(), renderModelStats);
  put('budget', budgetKey(), renderBudget);
  renderCamera();
  renderEmotion();
  renderMap();
  renderWeather();
  renderPersona();
  renderTextMarker();
  renderIncongruenceAlert();
  renderFocus();
}

/* ---------- 마음 지도: 현재 위치 점 + 최근 5초 꼬리 + V·A 숫자 ----------
   DOM은 처음에 한 번만 만들고, 이후에는 점의 transform과 꼬리의 points 속성만 바꾼다. */
const trail = [];        // { x, y, t } — 최근 TRAIL_MS 동안의 지도 좌표
const trailLines = [];   // <polyline> × TRAIL_PIECES (0 = 가장 최근)
let lastTrailAt = 0;

function initMap() {
  const g = $('va-trail');
  const ns = 'http://www.w3.org/2000/svg';
  for (let i = 0; i < TRAIL_PIECES; i += 1) {
    const line = document.createElementNS(ns, 'polyline');
    line.setAttribute('class', 'va-trail-line');
    line.style.opacity = String(0.55 * (1 - i / TRAIL_PIECES)); // 0.55 → 0.11
    g.append(line);
    trailLines.push(line);
  }
}

function toMap(v, a) {
  return {
    x: MAP_CENTER + v * MAP_RADIUS,
    y: MAP_CENTER - a * MAP_RADIUS, // 각성이 위쪽
  };
}

function renderMap() {
  const em = state.emotion;
  const has = em.valence !== null && em.arousal !== null;
  const now = performance.now();

  if (!has) {
    trail.length = 0;
  } else if (now - lastTrailAt >= TRAIL_SAMPLE_MS - 5) {
    lastTrailAt = now;
    const { x, y } = toMap(em.valence, em.arousal);
    trail.push({ x, y, t: now });
  }
  while (trail.length && now - trail[0].t > TRAIL_MS) trail.shift();

  put('dotShow', has, (on) => $('va-dot').classList.toggle('is-on', on));
  if (has) {
    const { x, y } = toMap(em.valence, em.arousal);
    put('dotPos', `${x.toFixed(1)},${y.toFixed(1)}`, (p) => {
      const [px, py] = p.split(',');
      $('va-dot').style.transform = `translate(${px}px, ${py}px)`; // SVG 안에서 px = 지도 좌표 단위
    });
  }

  // 꼬리: 1초 단위 조각으로 나눠 오래된 조각일수록 옅게. 이어지도록 조각 끝점을 공유한다.
  for (let i = 0; i < TRAIL_PIECES; i += 1) {
    const newer = now - i * 1000;
    const older = now - (i + 1) * 1000;
    const pts = [];
    for (let j = 0; j < trail.length; j += 1) {
      const p = trail[j];
      const nextIn = trail[j + 1] && trail[j + 1].t > older && trail[j + 1].t <= newer;
      if ((p.t > older && p.t <= newer) || (nextIn && p.t <= older)) pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    }
    put(`trail-${i}`, pts.length > 1 ? pts.join(' ') : '', (s) => trailLines[i].setAttribute('points', s));
  }

  put('va-v', has ? signed(em.valence) : '—', (t) => { $('va-v').textContent = t; });
  put('va-a', has ? signed(em.arousal) : '—', (t) => { $('va-a').textContent = t; });
}

function renderCamera() {
  const v = state.vision;
  const on = state.app.cameraOn;
  const busy = v.status === 'starting';

  put('camOn', `${on}|${busy}`, () => {
    const label = on || busy ? '카메라 끄기' : '카메라 켜기';
    for (const btn of [$('camera-toggle'), $('cam-button')]) {
      btn.textContent = label;
      btn.setAttribute('aria-pressed', String(on));
    }
    $('cam-video').hidden = !on;
    $('cam-overlay').hidden = !on;
    $('cam-placeholder').hidden = on;
  });

  // 카메라가 꺼져 있을 때의 안내
  let placeholder;
  if (v.status === 'error' && !on) placeholder = v.message;
  else if (busy) placeholder = v.message;
  else if (state.app.consent === 'granted') placeholder = '카메라가 꺼져 있어요. "카메라 켜기"를 눌러 주세요.';
  else placeholder = '카메라 없이 쓰는 중이에요. 대화는 그대로 할 수 있어요.';
  put('placeholder', placeholder, (t) => { $('cam-placeholder').textContent = t; });

  // 영상 위 안내: 모델 불러오는 중, 오류, 얼굴 없음
  let notice = '';
  if (on) {
    if (v.status === 'loading' || v.status === 'error') notice = v.message;
    else if (v.faceDetected === false) notice = '얼굴이 보이지 않아요. 화면 가운데로 와 주세요.';
  }
  put('notice', notice, (t) => {
    $('cam-notice').textContent = t;
    $('cam-notice').hidden = !t;
  });

  const calibrating = on && v.status === 'calibrating';
  put('calib', calibrating, (c) => { $('calib').hidden = !c; });
  const pct = Math.round(v.calibProgress * 100);
  put('calibPct', pct, (n) => {
    $('calib-fill').style.transform = `scaleX(${n / 100})`;
    $('calib-track').setAttribute('aria-valuenow', String(n));
  });

  put('recalib', on && (v.status === 'calibrating' || v.status === 'running'), (ok) => { $('recalib').disabled = !ok; });
  // 인식 속도: vision.js가 1초마다 값을 바꾸므로 화면도 1초마다 바뀐다. 카메라가 꺼지면 숨긴다.
  put('fps', on ? v.fps : null, (n) => {
    $('cam-fps').hidden = n === null;
    if (n !== null) $('cam-fps').textContent = `인식 속도 ${n}회/초`;
  });
}

function renderEmotion() {
  const em = state.emotion;
  const has = em.source !== null && em.currentEmotion !== null;

  for (const e of EMOTIONS) {
    const pct = has ? Math.round(toDisplayProb(em.probs[e]) * 100) : 0; // 표시만 1~97%로 압축
    put(`bar-${e}`, pct, (n) => {
      bars[e].fill.style.transform = `scaleX(${n / 100})`;
      bars[e].value.textContent = `${n}%`;
    });
    put(`top-${e}`, has && em.currentEmotion === e, (t) => bars[e].li.classList.toggle('is-top', t));
  }

  put('top', has ? EMOTION_NAMES[em.currentEmotion] : '—', (t) => { $('emotion-top').textContent = t; });
  const conf = has ? Math.round(em.confidence * 100) : null;
  put('conf', conf, (n) => { $('emotion-conf').textContent = n === null ? '확신도 —' : `확신도 ${n}%`; });

  let note = '';
  if (!has) {
    if (state.app.cameraOn && state.vision.status === 'calibrating') note = '기준선을 맞추는 중이에요.';
    else if (state.app.cameraOn && state.vision.status !== 'error') note = '얼굴을 읽을 준비를 하고 있어요.';
    else note = '카메라를 켜면 여기에 표정 감정이 나타나요.';
  } else if (em.confidence < LOW_CONFIDENCE) {
    note = '아직 확실하지 않아요';
  } else if (em.source === 'sim') {
    note = '시뮬레이션 값이에요 (개발용)';
  }
  put('note', note, (t) => {
    $('emotion-note').textContent = t;
    $('emotion-note').hidden = !t;
  });

  // 원점수는 펼쳐 놓았을 때만 그린다.
  if ($('dev-raw').open) {
    for (const e of EMOTIONS) {
      put(`raw-${e}`, has ? em.scores[e].toFixed(2) : '—', (t) => { rawCells[e].textContent = t; });
    }
  }
}

/* ---------- 집중 상태 칩 (state.focus만 읽는다, 9-1단계) ---------- */
function renderFocus() {
  const f = state.focus;
  if (!f) return;
  put('focus-state', f.state, (st) => {
    $('focus-chip').dataset.state = st;
    $('focus-icon').textContent = FOCUS_ICONS[st] ?? FOCUS_ICONS.unknown;
    $('focus-name').textContent = FOCUS_NAMES[st] ?? FOCUS_NAMES.unknown;
  });
  const score = typeof f.score === 'number' ? f.score : null;
  put('focus-score', score, (n) => {
    $('focus-fill').style.transform = `scaleX(${(n ?? 0) / 100})`;
    $('focus-track').setAttribute('aria-valuenow', String(n ?? 0));
    $('focus-score').textContent = n === null ? '—' : `${n}점`;
  });
  const conf = f.confusion ?? { active: false, count5m: 0 };
  put('focus-conf', `${conf.active}|${conf.count5m}`, () => {
    $('focus-confusion').hidden = !conf.active && !conf.count5m;
    $('focus-confusion').textContent = conf.active ? '🤔 혼란 신호 보임' : `🤔 혼란 신호 최근 5분 ${conf.count5m}회`;
  });
  const note = f.state === 'unknown'
    ? `판정 안 함 (${f.reason ?? '정보 부족'}) · 추정이에요`
    : `추정이에요 · 측정이 아니라 눈·하품·고개·자리 신호로 짐작한 값${f.source === 'sim' ? ' (시뮬레이션)' : ''}`;
  put('focus-note', note, (t) => { $('focus-note').textContent = t; });

  if ($('focus-dev').open) {
    const n = (x, d = 2) => (x === null || x === undefined ? '—' : Number(x).toFixed(d));
    const rows = [
      ['상태', `${FOCUS_NAMES[f.state]}${f.pending ? ` → ${FOCUS_NAMES[f.pending]}?` : ''}`],
      ['원판정', FOCUS_NAMES[f.rawState] ?? '—'],
      ['이유', f.reason ?? '—'],
      ['점수', score === null ? '—' : String(score)],
      ['PERCLOS', f.perclos === null ? '—' : `${(f.perclos * 100).toFixed(1)}%`],
      ['눈 감김(보정)', n(f.eyeClosure)],
      ['연속 감김', `${n(f.closedSec, 1)}초`],
      ['하품(5분)', `${f.yawnCount5m}회`],
      ['pitch(숙임 +)', f.headPitch === null ? '—' : `${n(f.headPitch, 1)}°${f.headDown ? ' 숙임' : ''}`],
      ['산만 지수', n(f.restlessIndex)],
      ['얼굴 없음', `${n(f.noFaceSec, 1)}초`],
      ['자리 비움(5분)', `${f.awayCount5m}회`],
      ['browDown(AU4)', n(f.browDown)],
      ['eyeSquint(AU7)', n(f.eyeSquint)],
      ['두 값의 합', f.browDown === null || f.browDown === undefined ? '—' : `${n(f.browDown + f.eyeSquint)} (각 ${CONFUSION_MIN_EACH}+·합 ${CONFUSION_SUM_TH}+, 또는 눈썹 ${CONFUSION_WEAK_BROW_MIN}+·눈 ${CONFUSION_WEAK_SQUINT_MIN}+·합 ${CONFUSION_WEAK_SUM_TH}+, 3초)`],
      ['mouthSmile(웃음 제외용)', n(f.mouthSmile)],
      ['혼란 신호(5분)', `${conf.count5m}회${conf.active ? ' · 지금' : ''}`],
      ['출처', f.source === 'sim' ? '시뮬레이션' : f.source === 'camera' ? '카메라' : '없음'],
    ];
    put('focus-raw', JSON.stringify(rows), () => {
      $('focus-raw').replaceChildren(...rows.flatMap(([k, v]) => {
        const dt = document.createElement('dt');
        dt.textContent = k;
        const dd = document.createElement('dd');
        dd.textContent = v;
        return [dt, dd];
      }));
    });
  }
}

const FOCUS_SIM_TEXT = {
  drowsy: '😪 졸림 신호(눈 2.5초 감고 1초 뜨기 반복, 20초마다 하품, 고개 조금씩 숙임)를 넣는 중이에요.',
  away: '🚶 얼굴 없음 신호를 넣는 중이에요. 5초 뒤 자리 비움 1회, 3초 더 지나면 상태가 바뀌어요.',
  restless: '🌀 고개를 좌우로 크게 돌리고 몸을 움직이는 신호를 넣는 중이에요.',
  confusion: '🤔 눈썹 찌푸림 + 눈 가늘게 신호를 5초 넣어요(3초째에 혼란 신호 1회). 집중 상태는 그대로예요.',
  focused: '🎯 정상 깜빡임(4초마다)만 있는 집중 신호를 넣는 중이에요.',
};
function initFocusDev() {
  $('focus-sim').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-focus-sim]');
    if (!btn) return;
    const kind = btn.dataset.focusSim || null;
    setFocusSim(kind);
    $('focus-sim-status').textContent = kind ? FOCUS_SIM_TEXT[kind] : '시뮬레이션 꺼짐 — 카메라 판정을 보여 줘요.';
    document.querySelectorAll('#focus-sim [data-focus-sim]').forEach((b) => {
      b.setAttribute('aria-pressed', String((b.dataset.focusSim || null) === getFocusSim()));
    });
  });
}

/* ---------- 개발용: 감정 시뮬레이션 ----------
   카메라가 없어도 같은 계산(softmax → 확신도)을 거쳐 같은 state.emotion을 채운다. */
const SIM_PRESETS = {
  joy: { joy: 0.8, neutral: 0.2 },
  sad: { sad: 0.7, neutral: 0.3 },
  angry: { angry: 0.7, neutral: 0.3 },
  surprise: { surprise: 0.8, fear: 0.2, neutral: 0.2 },
  fear: { fear: 0.7, surprise: 0.3, neutral: 0.3 },
  neutral: { neutral: 0.9 },
  mixed: { joy: 0.4, sad: 0.35, angry: 0.3, surprise: 0.3, fear: 0.35, neutral: 0.4 }, // 확신도가 낮은 예
};
const simInputs = {};

function initSimulation() {
  const box = $('sim-sliders');
  for (const e of EMOTIONS) {
    const id = `sim-${e}`;
    const row = document.createElement('div');
    row.className = 'sim-row';
    row.innerHTML = `<label for="${id}"></label><input type="range" id="${id}" min="0" max="1" step="0.05" value="0"><output for="${id}">0.00</output>`;
    row.querySelector('label').textContent = EMOTION_NAMES[e];
    box.append(row);
    const input = row.querySelector('input');
    input.addEventListener('input', () => {
      row.querySelector('output').textContent = Number(input.value).toFixed(2);
      applySimulation();
    });
    simInputs[e] = input;
  }
  setSimValues(SIM_PRESETS.neutral);

  $('sim-on').addEventListener('change', (ev) => {
    state.app.simulate = ev.target.checked;
    if (state.app.simulate) applySimulation();
    else clearEmotion(); // 카메라가 켜 있으면 다음 프레임부터 다시 카메라 값으로 채워진다
    renderTick();
  });

  $('sim-presets').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-preset]');
    if (!btn) return;
    setSimValues(SIM_PRESETS[btn.dataset.preset]);
    if (!state.app.simulate) {
      $('sim-on').checked = true;
      state.app.simulate = true;
    }
    applySimulation();
  });
}

/* ---------- 개발용: 표정 민감도 (GAIN 전체에 곱함, sessionStorage에 저장) ---------- */
function initSensitivity() {
  const input = $('sens');
  const show = (v) => { input.value = v; $('sens-value').textContent = v.toFixed(1); };
  show(getSensitivity());
  input.addEventListener('input', () => show(setSensitivity(input.value)));
  $('sens-reset').addEventListener('click', () => show(setSensitivity(1)));
}

function setSimValues(preset) {
  for (const e of EMOTIONS) {
    simInputs[e].value = preset[e] ?? 0;
    simInputs[e].nextElementSibling.textContent = Number(simInputs[e].value).toFixed(2);
  }
}

function applySimulation() {
  if (!state.app.simulate) return;
  const scores = Object.fromEntries(EMOTIONS.map((e) => [e, Number(simInputs[e].value)]));
  setEmotion(analyzeScores(scores), 'sim');
  renderTick();
}

/* ---------- 말의 위치 ◆ + 보낼 때 표정 ○ + 불일치 점선 (마음 지도) ---------- */
function renderTextMarker() {
  const em = state.emotion;
  const fresh = em.textV !== null && em.textMarkerAt && Date.now() - em.textMarkerAt < TEXT_MARKER_SHOW_MS;
  const tp = em.textV === null ? null : toMap(em.textV, textArousal(em.textEmotion));
  const fp = em.faceVAtSend === null ? null : toMap(em.faceVAtSend, em.faceAAtSend ?? 0);
  const key = fresh ? `${em.textMarkerAt}|${tp.x.toFixed(1)},${tp.y.toFixed(1)}|${fp ? `${fp.x.toFixed(1)},${fp.y.toFixed(1)}` : '-'}|${em.isIncongruent}` : 'off';
  put('textMarker', key, () => {
    const g = $('va-text');
    g.classList.toggle('is-on', fresh);
    if (!fresh) return;
    g.classList.toggle('is-incong', !!em.isIncongruent && !!fp);
    $('va-text-marker').setAttribute('transform', `translate(${tp.x.toFixed(1)} ${tp.y.toFixed(1)}) rotate(45)`);
    const ring = $('va-face-at-send');
    ring.style.display = fp ? '' : 'none';
    if (fp) {
      ring.setAttribute('cx', fp.x.toFixed(1));
      ring.setAttribute('cy', fp.y.toFixed(1));
      const line = $('va-gap-line');
      line.setAttribute('x1', fp.x.toFixed(1)); line.setAttribute('y1', fp.y.toFixed(1));
      line.setAttribute('x2', tp.x.toFixed(1)); line.setAttribute('y2', tp.y.toFixed(1));
    }
  });
}

// 불일치 알림 한 줄 (불일치일 때만, 다음 메시지를 보낼 때까지). 문구는 유형별, 숫자는 뒤에 그대로
const INCONGRUENCE_ALERTS = {
  masking: '표정은 밝은데 말은 힘들어 보여요',
  calm: '표정은 잔잔한데 말은 힘들어요',
  reverse: '표정은 무거운데 말은 괜찮다고 해요',
  weak: '말과 표정이 조금 달라요',
};
function renderIncongruenceAlert() {
  const em = state.emotion;
  const text = em.isIncongruent && em.faceVAtSend !== null && em.textV !== null
    ? `${INCONGRUENCE_ALERTS[em.incongruenceType] ?? INCONGRUENCE_ALERTS.weak} — 표정 ${signed(em.faceVAtSend)}, 말 ${signed(em.textV)}`
    : '';
  put('incongAlert', text, (t) => {
    $('incong-text').textContent = t;
    $('incong-alert').hidden = !t;
  });
}

/* ---------- 개발용: 오프라인 강제 + 불일치 시뮬레이션 ---------- */
let caseRunning = false;
function initIncongruenceDev() {
  const save = $('save-calls');
  state.app.saveCalls = loadSaveMode(); // 새로고침해도 유지 (localStorage mw_save_calls)
  save.checked = state.app.saveCalls;
  save.addEventListener('change', () => { state.app.saveCalls = save.checked; storeSaveMode(save.checked); renderBudget(); });
  const quality = $('quality-first');
  setQualityMode(loadQualityMode()); // 새로고침해도 유지 (localStorage mw_quality_first, 기본 꺼짐)
  quality.checked = state.app.qualityFirst;
  quality.addEventListener('change', () => { setQualityMode(quality.checked); storeQualityMode(quality.checked); renderModelStats(); renderBudget(); });
  const force = $('force-offline');
  force.checked = state.app.forceOffline;
  force.addEventListener('change', () => { state.app.forceOffline = force.checked; });

  $('incong-cases').addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-preset]');
    if (!btn || caseRunning || chatBusy) return;
    caseRunning = true;
    const status = $('incong-case-status');
    setSimValues(SIM_PRESETS[btn.dataset.preset]);
    $('sim-on').checked = true;
    state.app.simulate = true;
    applySimulation();
    status.textContent = `시뮬레이션 표정을 ${FACE_WINDOW_MS / 1000 + 1}초 유지하는 중… 그다음 "${btn.dataset.say}"를 보내요.`;
    // 이전 표정에서 EMA가 따라오는 시간(약 1초) + 직전 3초 평균이 이 표정으로 채워지는 시간
    await new Promise((r) => { setTimeout(r, FACE_WINDOW_MS + 1000); });
    status.textContent = `"${btn.dataset.say}" 보냄 — 마음 지도와 감정 신호 패널을 확인하세요.`;
    await runChat(btn.dataset.say);
    caseRunning = false;
  });
}

/* ---------- 구름이 채팅 ----------
   화면만 다룬다. 프롬프트·API 호출은 chat.js / persona.js. API 키는 여기서 읽거나 보여 주지 않는다. */
const TOOL_NAMES = { breathing: '🌬️ 호흡 가이드', affectLabel: '마음 이름 붙이기', music: '🎧 음악 분위기 추천', cheer: '💌 응원 한마디' };

// 감정 사전 탭을 열고 검색창에 포커스 (구름이 제안 버튼, 날씨 카드 바로가기)
export function openAffectLabel() {
  setMode('dictionary');
  focusDictionary();
}
let chatBusy = false;
let shownPersona = null;
let badgeTimer = 0;

function initChat() {
  const form = $('chat-form');
  const input = $('chat-input');
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); // Enter도 submit으로 들어온다
    const text = input.value.trim();
    if (!text || chatBusy) return;
    input.value = '';
    await runChat(text);
    input.focus();
  });
  $('signals-copy').addEventListener('click', copyPrompt);
  $('label-shortcut').addEventListener('click', openAffectLabel);
  $('conn-errors-clear').addEventListener('click', () => { clearApiErrors(); renderApiErrors(); });
  $('conn-test').addEventListener('click', async () => {
    const btn = $('conn-test');
    const out = $('conn-result');
    if (Date.now() < connLockedUntil) return;
    // 연결 테스트도 생성 요청(모델당 최대 1회, 보통 1회)을 써서 호출 예산이 줄어든다. 남은 횟수가 적으면 먼저 묻는다
    const left = remainingCallsToday();
    if (isBudgetLow() && left > 0
      && !window.confirm(`오늘 남은 AI 호출이 약 ${left}회예요(이 브라우저 기준).\n연결 테스트는 생성 요청을 1회(첫 모델이 안 되면 2회) 써요. 계속할까요?`)) return;
    connLockedUntil = Date.now() + CONN_TEST_LOCK_MS; // 한 번 누르면 15초 동안 다시 누를 수 없다(한도 보호)
    btn.disabled = true;
    $('conn-next').hidden = true;
    $('conn-ask').hidden = true;
    out.textContent = '4단계를 차례로 확인하는 중이에요… (길면 1분쯤 걸려요)';
    renderConnSteps([]);
    const res = await testConnection(renderConnSteps); // 단계별 결과·걸린 시간만 받는다. 키는 받지도, 표시하지도 않는다
    out.textContent = res.summary;
    const list = $('conn-next-list');
    list.replaceChildren(...res.nextSteps.map((t) => { const li = document.createElement('li'); li.textContent = t; return li; }));
    $('conn-next').hidden = res.nextSteps.length === 0;
    renderApiErrors();
    renderCallStats();
    if (res.suggestion) { // 상수는 자동으로 바꾸지 않는다. 바꿀지 사람에게 묻기만 한다
      $('conn-ask').textContent = `이 모델이 지금 더 빠르게 응답해요: ${res.suggestion.model}\njs/chat.js의 GEMINI_MODEL 상수를 "${res.suggestion.model}"로 바꿀까요? 자동으로 바꾸지 않아요. 바꾸려면 Claude Code에 알려 주세요.`;
      $('conn-ask').hidden = false;
    }
    lockConnButton();
  });
}

// 최근 API 오류: 서버 message(키 제외)와 한국어 해설. chat.js가 400 등을 받을 때마다 쌓는다.
function renderApiErrors() {
  const list = getApiErrors();
  $('conn-errors-empty').hidden = list.length > 0;
  $('conn-errors').replaceChildren(...list.map((e) => {
    const li = document.createElement('li');
    const head = document.createElement('span');
    head.className = 'err-head';
    const t = e.at;
    const clock = [t.getHours(), t.getMinutes(), t.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
    head.textContent = `${clock} · ${e.where} · ${e.model} · HTTP ${e.status}${e.statusName ? ` (${e.statusName})` : ''}`;
    const lines = [`보낸 설정: ${e.settings}`, `서버 메시지: ${e.message || '(없음)'}`];
    if (e.hint) lines.push(`해설: ${e.hint}`);
    li.append(head, document.createTextNode(`\n${lines.join('\n')}`));
    return li;
  }));
}

// 연결 테스트 잠금: 누른 뒤 15초 동안은 다시 누를 수 없다. 남은 시간을 버튼에 보여 준다
const CONN_TEST_LOCK_MS = 15000;
let connLockedUntil = 0;
let connLockTimer = 0;
function lockConnButton() {
  const btn = $('conn-test');
  clearInterval(connLockTimer);
  const paint = () => {
    const left = Math.ceil((connLockedUntil - Date.now()) / 1000);
    if (left > 0) {
      btn.disabled = true;
      btn.textContent = `연결 테스트 (${left}초 뒤 다시)`;
    } else {
      btn.disabled = false;
      btn.textContent = '연결 테스트';
      clearInterval(connLockTimer);
    }
  };
  paint();
  connLockTimer = setInterval(paint, 500);
}

// 모델 표 (chat.js·quota.js가 센다). 남은 시간이 1초마다 바뀌므로 renderTick에서 바뀔 때만 다시 그린다.
// 응답한 모델 이름은 이 개발용 패널(표·응답 로그)에만 보여 주고 채팅 화면에는 쓰지 않는다.
const fmtSec = (ms) => (ms === null || ms === undefined ? '—' : `${(ms / 1000).toFixed(1)}초`);
const ADAPT_NAMES = { noThinking: '생각 설정 뺌', inlineSystem: '지침을 첫 메시지에', noJson: 'JSON 설정 뺌' };
function statusLabel(m) {
  if (m.status === 'notfound') return `찾지 못함${m.source === 'fallback' ? ' (목록 조회 실패)' : m.source === 'unresolved' ? ' (첫 호출 때 확인)' : ''}`;
  if (m.status === 'excluded') return '제외 (한도 0)';
  if (m.status === 'day') return `오늘 한도 소진 · ${clockText(m.until)} 이후`;
  if (m.status === 'minute') return `쉬는 중 · 남은 ${Math.ceil(m.restLeftMs / 1000)}초${m.restReason === 'timeout' ? ' (시간 초과)' : ''}`;
  const extra = [m.preferred ? '다음에 먼저 시도' : '', m.seen ? '' : '한도 확인 전', m.demoted ? 'JSON 실패로 뒤로' : '', ...m.adapt.map((a) => ADAPT_NAMES[a])].filter(Boolean);
  return `사용 가능${extra.length ? ` · ${extra.join(' · ')}` : ''}`;
}
function quotaLabel(q) {
  if (!q) return '—';
  const kind = { day: '일일 한도', zero: '한도 0' }[q.kind] ?? `분당 한도${q.guessed ? '(추정)' : ''}`;
  return `${kind}${q.quotaId ? ` · ${q.quotaId}` : ''}${q.retryDelayMs !== null && q.retryDelayMs !== undefined ? ` · retryDelay ${Math.round(q.retryDelayMs / 1000)}초` : ''}`;
}
function modelCells(m) {
  if (!m.model) return [`(${m.match})`, statusLabel(m), '—', '—', '—', '—', '—'];
  return [m.model, statusLabel(m), `${m.dayUsed}/${m.dayCap}`, `${m.minuteUsed}/${m.minuteCap}`, `${m.calls} · ${m.success} · ${m.quota429}`, fmtSec(m.lastMs), quotaLabel(m.last429)];
}
function modelStatsKey() {
  const log = getResponseLog()[0];
  return JSON.stringify([getModelStats().map(modelCells), log ? log.at.getTime() : 0]);
}
function renderModelStats() {
  const body = $('model-stats-body');
  if (!body) return;
  body.replaceChildren(...getModelStats().map((m) => {
    const tr = document.createElement('tr');
    for (const v of modelCells(m)) {
      const td = document.createElement('td');
      td.textContent = String(v);
      tr.append(td);
    }
    if (m.status !== 'ok') tr.className = 'is-resting';
    return tr;
  }));
  const c = getCallStats();
  const log = getResponseLog();
  const lastOk = log.find((e) => e.ok);
  const src = { list: '모델 목록에서 확인', cache: '모델 목록에서 확인(이 탭 캐시)', fallback: '목록 조회 실패 → 확인된 이름만', unresolved: '첫 호출 때 목록에서 확인' }[getModelNames().source];
  $('model-stats-total').textContent = `${state.app.qualityFirst ? '품질 우선' : '기본'} 순서 · 이름: ${src} · 마지막 응답 모델: ${lastOk ? `${lastOk.model} (${fmtSec(lastOk.ms)})` : '—'}\n`
    + `이번 세션 총 요청 ${c.total}회 (답변·요약 ${c.generate}회, 연결 진단 ${c.diagnose}회, 모델 목록 ${c.list}회) · 429 ${c.quota429}회`;
  const list = $('model-log');
  if (list) {
    list.replaceChildren(...log.map((e) => {
      const li = document.createElement('li');
      li.textContent = `${e.at.toLocaleTimeString('ko-KR', { hour12: false })} · ${e.model} · ${e.note} · ${fmtSec(e.ms)}`;
      if (!e.ok) li.className = 'is-blocked';
      return li;
    }));
  }
}

// 구름이 카드 아래 한 줄: 현재 우선 모델 기준(충분하면 "충분해요", 한도 확인 전이면 숫자를 단정하지 않음)
function budgetKey() {
  return JSON.stringify([state.app.saveCalls, state.app.qualityFirst, budgetSummary()]);
}
function renderBudget() {
  const chat = $('budget-chat');
  if (!chat) return;
  const b = budgetSummary();
  chat.textContent = state.app.saveCalls ? 'AI 호출 절약 모드라 AI를 부르지 않아요.' : b.text;
  chat.classList.toggle('is-low', !state.app.saveCalls && b.low);
}

// 이번 세션 Gemini 호출 수·429 횟수 (chat.js가 센다, 메모리에만)
function renderCallStats() {
  const c = getCallStats();
  $('conn-stats').textContent = `이번 세션 Gemini 호출 ${c.total}회 (답변·요약 ${c.generate}회, 연결 진단 ${c.diagnose}회) · 429(한도) ${c.quota429}회`
    + (c.lastMs === null ? '' : ` · 마지막 구름이 답변: 서버 응답 ${((c.lastFetchMs ?? 0) / 1000).toFixed(1)}초, 체감 ${(c.lastMs / 1000).toFixed(1)}초(3초 간격 대기·재시도 포함)`);
}

const CONN_ICONS = { run: '⏳', ok: '✅', warn: '⚠️', fail: '❌', skip: '⏭️' };
function renderConnSteps(steps) {
  $('conn-steps').replaceChildren(...steps.map((st) => {
    const li = document.createElement('li');
    li.className = `is-${st.status}`;
    const icon = document.createElement('span');
    icon.textContent = CONN_ICONS[st.status] ?? '';
    icon.setAttribute('aria-hidden', 'true');
    const body = document.createElement('span');
    const name = document.createElement('span');
    name.className = 'conn-name';
    name.textContent = st.name;
    const detail = document.createElement('span');
    detail.className = 'conn-detail';
    detail.style.whiteSpace = 'pre-line';
    detail.textContent = st.detail;
    body.append(name, detail);
    const ms = document.createElement('span');
    ms.className = 'conn-ms';
    ms.textContent = st.ms === null ? '' : `${(st.ms / 1000).toFixed(2)}초`;
    li.append(icon, body, ms);
    return li;
  }));
}

function addMsg(kind, text) {
  const p = document.createElement('p');
  p.className = `chat-msg chat-msg--${kind}`;
  p.textContent = text; // 답은 텍스트로만 넣는다(HTML 해석 안 함)
  $('chat-log').append(p);
  scrollChat();
  return p;
}

function scrollChat() {
  const log = $('chat-log');
  log.scrollTop = log.scrollHeight;
}

// 앞 요청이 끝날 때까지 보내기 버튼을 막고 "생각 중이에요"를 보여 준다 (chat.js가 요청 사이 3초 간격도 지킨다)
function setChatBusy(on) {
  chatBusy = on;
  $('chat-send').disabled = on;
  $('chat-send').textContent = on ? '생각 중…' : '보내기';
  $('chat-input').setAttribute('aria-busy', String(on));
}

async function runChat(text) {
  addMsg('user', text);
  setChatBusy(true);
  const typing = document.createElement('p');
  typing.className = 'chat-msg chat-msg--bot chat-typing';
  typing.setAttribute('aria-label', '구름이가 생각 중이에요');
  typing.innerHTML = '<span></span><span></span><span></span><em class="chat-typing-text">생각 중이에요</em>';
  $('chat-log').append(typing);
  scrollChat();

  try {
    // 전송하는 순간의 표정(직전 3초)과 글 감정으로 불일치를 판정한 뒤 답을 만든다
    // 답변 전: 사전 방식으로 글 감정·불일치를 판정한다(인터넷 없이, Gemini 호출 없음)
    const { face } = await analyzeMessage(text, renderTick);
    state.emotion.persona = choosePersona(); // 불일치면 깊은 공감형으로 배지도 바로 바꾼다
    renderTick();
    const res = await sendChat(text); // Gemini 호출은 이것 1번 (답변 + 글 감정 JSON)
    // 답변과 함께 온 Gemini 글 감정이 있으면 기록·화면을 덮어쓴다(형식이 틀리면 사전 결과 유지)
    if (res.textEmotion) applyReplyTextEmotion(res.textEmotion, face);
    logChatEvents(); // 마음 일지: 글 내용은 빼고 최종 글 감정·V, 불일치 유형만 남긴다
    renderTick();
    typing.remove();
    if (res.notice) addMsg('notice', res.notice);
    const bot = addMsg('bot', res.reply);
    recordEvent(EVENT.REPLY, { persona: state.emotion.persona, mode: res.mode }); // 10초 뒤 전후 Δ가 채워진다
    if (res.suggestTool === 'affectLabel') {
      // 제안 JSON은 chat.js에서 이미 떼어 냈다. 말풍선 바로 아래 별도 줄에 칩 모양 버튼으로 둔다
      const row = document.createElement('div');
      row.className = 'chat-tool-row';
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'chat-tool-chip';
      go.textContent = '🏷️ 마음 이름 붙이기 해 볼까요?';
      go.addEventListener('click', openAffectLabel);
      row.append(go);
      bot.after(row);
      scrollChat();
    } else if (res.suggestTool && TOOL_NAMES[res.suggestTool]) {
      // 10단계: 감정 사전 탭 아래 마음 전환 도구 카드로 바로 가는 칩 (누르기 전에는 아무 기록도 하지 않음)
      const key = res.suggestTool;
      const row = document.createElement('div');
      row.className = 'chat-tool-row';
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'chat-tool-chip';
      go.textContent = `${TOOL_NAMES[key]} 해 볼까요?`;
      go.addEventListener('click', () => { setMode('dictionary'); requestAnimationFrame(() => focusTool(key)); });
      row.append(go);
      bot.after(row);
      scrollChat();
    }
    if (res.crisis) addMsg('safety', CRISIS_MESSAGE);
  } catch {
    typing.remove();
    addMsg('notice', '답을 만드는 중에 문제가 생겼어요. 다시 보내 주세요.');
  } finally {
    setChatBusy(false);
    renderSignals();
    renderApiErrors();
    renderCallStats();
  }
}

// 마음 일지 기록: 최종 판정(Gemini가 덮어쓴 뒤)을 남긴다. 사용자가 쓴 글 자체는 넘기지 않는다
function logChatEvents() {
  const em = state.emotion;
  recordEvent(EVENT.CHAT, { textEmotion: em.textEmotion, textV: em.textValence, source: state.text.source });
  if (em.isIncongruent) {
    recordEvent(EVENT.INCONGRUENCE, {
      type: em.incongruenceType, gap: em.incongruenceGap, faceV: em.faceVAtSend, textV: em.textV,
    });
  }
}

/* 페르소나 배지: 바뀔 때만 살짝 사라졌다가 새 이름으로 나타난다 */
function renderPersona() {
  const key = state.emotion.persona;
  if (!key || key === shownPersona) return;
  const first = shownPersona === null;
  shownPersona = key;
  const badge = $('persona-badge');
  if (first || reducedMotion.matches) {
    $('persona-name').textContent = personaName(key);
    return;
  }
  clearTimeout(badgeTimer);
  badge.classList.add('is-changing');
  badgeTimer = setTimeout(() => {
    $('persona-name').textContent = personaName(shownPersona);
    badge.classList.remove('is-changing');
  }, 350);
}

/* 이번 답변에 쓰인 감정 신호: 마지막 요청의 변수값 + System Prompt 전문 (API 키는 lastRequest에 들어 있지 않다) */
function renderSignals() {
  const req = getLastRequest();
  if (!req) return;
  $('signals-empty').hidden = true;
  $('signals-body').hidden = false;
  const time = req.at.toLocaleTimeString('ko-KR', { hour12: false });
  $('signals-meta').textContent = `${time} · ${req.mode === 'online' ? '온라인' : '오프라인'} · ${req.note}`;
  const s = req.signals;
  const rows = [
    ['감정', s.currentEmotion],
    ['확신도', s.confidence],
    ['쾌(V)', s.valence],
    ['각성(A)', s.arousal],
    ['날씨', s.weather],
    ['놀람 방향 모호', s.ambiguousValence ? '예' : '아니오'],
    ['최근 30초 V', s.trend],
    ['집중 상태 (추정)', s.focusState],
    ['집중 점수', s.focusScore],
    ['혼란 신호 (이해도 아님)', s.confusion],
    ['페르소나', s.persona],
    ['대화 단계', `${s.conversationStage} (${s.userTurns}번째 말)`],
    ['글 키워드', s.textCategory],
    ['텍스트 감정', `${s.textEmotion} (textValence ${s.textValence})`],
    ['OCC 유형', s.occType],
    ['텍스트 출처', `${s.textSource}${s.textNote ? ` · ${s.textNote}` : ''}`],
    ['텍스트 근거', s.textReason],
    ['표정 V (보낼 때 3초 평균)', s.faceVAtSend],
    ['말 V', s.textV],
    ['차이 |faceV−textV|', s.incongruenceGap],
    ['불일치', s.incongruent ? '예 (깊은 공감형)' : '아니오'],
    ['불일치 유형', s.incongruent ? `${s.incongruenceType} (${s.incongruenceTypeName})` : '없음'],
    ['판정 이유', s.incongruenceReason],
    ['마음 이름 붙이기 제안', s.labelReason === 'vague' ? '가능 (감정을 말로 표현하기 어려워함)' : s.labelReason === 'longWeather' ? '가능 (같은 날씨가 오래 이어짐)' : '아니오 (조건 없음 또는 3분 안에 이미 제안)'],
  ];
  const list = $('signals-list');
  list.replaceChildren(...rows.flatMap(([k, v]) => {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    return [dt, dd];
  }));
  $('signals-prompt').textContent = req.systemPrompt;
}

async function copyPrompt() {
  const req = getLastRequest();
  const btn = $('signals-copy');
  if (!req) return;
  try {
    await navigator.clipboard.writeText(req.systemPrompt);
    btn.textContent = '복사됨';
  } catch {
    // 클립보드 권한이 없으면 전문을 선택해 두어 Ctrl+C로 복사하게 한다
    const range = document.createRange();
    range.selectNodeContents($('signals-prompt'));
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    btn.textContent = 'Ctrl+C로 복사';
  }
  setTimeout(() => { btn.textContent = '복사'; }, 1500);
}
