// 화면 틀: 모드 탭, 카메라 동의, API 키 입력, 카메라 버튼, 날씨 배경, 표정 카드, 개발용 시뮬레이션
// 표정 카드는 state(state.emotion, state.vision)만 읽어서 그린다.
import { state } from './state.js';
import {
  WEATHER_NAMES, EMOTIONS, EMOTION_NAMES, LOW_CONFIDENCE,
  analyzeScores, setEmotion, clearEmotion, getSensitivity, setSensitivity, toDisplayProb,
} from './emotion.js';
import { loadApiKey, isKeyRemembered, saveApiKey, clearApiKey } from './chat.js';
import { startCamera, stopCamera, recalibrate } from './vision.js';

const CONSENT_KEY = 'mw_consent';
const WEATHERS = Object.keys(WEATHER_NAMES);
const WEATHER_MOODS = {
  sunny: { emoji: '☀️', mood: '마음이 환하게 켜진 날' },
  breeze: { emoji: '🍃', mood: '편안하게 흘러가는 날' },
  rain: { emoji: '🌧️', mood: '기운이 가라앉은 날' },
  storm: { emoji: '⛈️', mood: '마음이 거세게 출렁이는 날' },
  fog: { emoji: '🌫️', mood: '아직 마음이 흐릿한 날' },
};

const RENDER_INTERVAL_MS = 100; // 표정 카드는 초당 10회만 다시 그린다(프레임마다 DOM을 고치지 않음)

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let lightningTimer = null;

const $ = (id) => document.getElementById(id);

export function initUI() {
  initTabs();
  initKeyBox();
  initCamera();
  initParticles();
  initDevWeather();
  initEmotionCard();
  initSimulation();
  initSensitivity();
  setWeather(state.emotion.weather);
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
}

/* ---------- 날씨 배경 ---------- */
export function setWeather(weather) {
  if (!WEATHERS.includes(weather)) return;
  state.emotion.weather = weather;
  WEATHERS.forEach((w) => document.body.classList.toggle(`weather-${w}`, w === weather));
  $('weather-name').textContent = WEATHER_NAMES[weather];
  $('weather-emoji').textContent = WEATHER_MOODS[weather].emoji;
  $('weather-desc').textContent = WEATHER_MOODS[weather].mood;
  scheduleLightning();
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
  if (state.emotion.weather !== 'storm') return;

  lightningTimer = setTimeout(() => {
    scheduleLightning();
    if (reducedMotion.matches) return;
    void storm.offsetWidth; // 애니메이션을 처음부터 다시 시작
    storm.classList.add('is-flash');
  }, 4000 + Math.random() * 4000);
}

function initDevWeather() {
  $('dev-weather').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-weather]');
    if (btn) setWeather(btn.dataset.weather);
  });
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
  renderKeyStatus();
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
    setConsent('declined');
    closeConsent();
  });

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

function openConsent() {
  $('consent').hidden = false;
  $('consent-agree').focus();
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
  renderCamera();
  renderEmotion();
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
