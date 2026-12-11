// 화면 틀: 모드 탭, 카메라 동의, API 키 입력, 카메라 버튼, 날씨 배경
import { state } from './state.js';
import { WEATHER_NAMES } from './emotion.js';
import { loadApiKey, isKeyRemembered, saveApiKey, clearApiKey } from './chat.js';
import { startCamera, stopCamera } from './vision.js';

const CONSENT_KEY = 'mw_consent';
const WEATHERS = Object.keys(WEATHER_NAMES);

const $ = (id) => document.getElementById(id);

export function initUI() {
  initTabs();
  initKeyBox();
  initCamera();
  initDevWeather();
  setWeather(state.emotion.weather);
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

/* ---------- 카메라 동의와 켜기/끄기 ---------- */
function initCamera() {
  const consent = $('consent');

  $('consent-agree').addEventListener('click', async () => {
    setConsent('granted');
    consent.hidden = true;
    await turnCameraOn();
  });

  $('consent-skip').addEventListener('click', () => {
    setConsent('declined');
    consent.hidden = true;
    $('camera-toggle').focus();
  });

  $('camera-toggle').addEventListener('click', async () => {
    if (state.app.cameraOn) {
      stopCamera();
      renderCamera();
    } else if (state.app.consent !== 'granted') {
      openConsent(); // 동의 전에는 카메라를 켜지 않는다
    } else {
      await turnCameraOn();
    }
  });

  state.app.consent = localStorage.getItem(CONSENT_KEY);
  if (!state.app.consent) openConsent();
  renderCamera();
}

function openConsent() {
  $('consent').hidden = false;
  $('consent-agree').focus();
}

function setConsent(value) {
  state.app.consent = value;
  localStorage.setItem(CONSENT_KEY, value);
}

async function turnCameraOn() {
  const ok = await startCamera();
  renderCamera(ok ? null : '카메라 연결은 다음 단계에서 준비돼요.');
}

function renderCamera(message) {
  const on = state.app.cameraOn;
  const btn = $('camera-toggle');
  btn.textContent = on ? '카메라 끄기' : '카메라 켜기';
  btn.setAttribute('aria-pressed', String(on));

  const placeholder = $('cam-placeholder');
  placeholder.hidden = on;
  if (!on) {
    placeholder.textContent = message
      || (state.app.consent === 'granted'
        ? '카메라가 꺼져 있어요. 위쪽 버튼으로 켤 수 있어요.'
        : '카메라 없이 쓰는 중이에요. 대화는 그대로 할 수 있어요.');
  }
}
