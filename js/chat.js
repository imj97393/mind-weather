// Gemini 챗봇 (대화 기능은 다음 단계에서 구현)
// API 키는 코드에 넣지 않는다. 화면에서 입력 → sessionStorage(기본) 또는 localStorage(사용자 선택).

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
