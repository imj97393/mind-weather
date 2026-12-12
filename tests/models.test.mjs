// 모델 2개(3.5-flash-lite → 3.1-flash-lite) 순환·한도·오프라인 전환. 가짜 저장소·가짜 fetch(실제 Gemini 서버 시험이 아니다).
// 생성 요청 사이 3초 간격이 있어 몇 초 걸린다.
import test from 'node:test';
import assert from 'node:assert/strict';

const fakeStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
Object.defineProperty(globalThis, 'sessionStorage', { value: fakeStorage(), configurable: true });
Object.defineProperty(globalThis, 'localStorage', { value: fakeStorage(), configurable: true });
// 예전 버전이 남긴 값: 앱을 열면(quota.js를 불러오면) 지워져야 한다
const far = Date.now() + 3600000;
localStorage.setItem('mw_quality_first', '1');
localStorage.setItem('mw_quota_until', JSON.stringify({ 'gemini-3.8-flash': far }));
localStorage.setItem('mw_quota_seen', JSON.stringify(['gemini-3.6-flash', 'gemini-3.5-flash-lite']));
localStorage.setItem('mw_quota_excluded', JSON.stringify(['gemma-4-31b-it']));

const L35 = 'gemini-3.5-flash-lite';
const L31 = 'gemini-3.1-flash-lite';
const listed = (...names) => ({ models: names.map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) });
let serverModels = [];
let generate = () => ok();
let calls = []; // 생성 요청을 보낸 모델 이름
const json = (status, body) => ({ ok: status === 200, status, headers: { get: () => null }, json: async () => body });
const ok = () => json(200, { candidates: [{ content: { parts: [{ text: '{"reply":"들었어요."}' }] } }] });
const dayLimit = () => json(429, { error: { message: 'quota', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProject' }] }] } });
const minuteLimit = () => json(429, { error: { message: 'quota', details: [{ violations: [{ quotaId: 'GenerateRequestsPerMinute' }] }, { retryDelay: '30s' }] } });
globalThis.fetch = async (url) => {
  const m = String(url).match(/models\/([^:?]+):generateContent/);
  if (!m) return json(200, listed(...serverModels));
  calls.push(m[1]);
  return generate(m[1]);
};

const quota = await import('../js/quota.js');
const chat = await import('../js/chat.js');
const { state } = await import('../js/state.js');

function reset(models = ['gemini-3.8-flash', 'gemini-3.6-flash', L35, L31, 'gemma-4-31b-it']) {
  serverModels = models;
  generate = () => ok();
  calls = [];
  for (const k of ['mw_quota_day', 'mw_quota_until', 'mw_quota_excluded', 'mw_quota_seen']) localStorage.removeItem(k);
  sessionStorage.removeItem('mw_model_names');
  quota._resetMinute();
  chat._resetModelStates();
  chat.saveApiKey('test-key-not-real', false);
  state.app.saveCalls = false;
}

test('예전 저장값(시연용 토글·제거한 모델 기록) 정리', () => {
  assert.equal(localStorage.getItem('mw_quality_first'), null);
  assert.deepEqual(JSON.parse(localStorage.getItem('mw_quota_until')), {});
  assert.deepEqual(JSON.parse(localStorage.getItem('mw_quota_seen')), [L35]);
  assert.deepEqual(JSON.parse(localStorage.getItem('mw_quota_excluded')), []);
});

test('후보는 2개뿐이고, 목록에 다른 모델이 있어도 쓰지 않는다. 상한은 분당 12·하루 450', async () => {
  reset();
  await chat.ensureModelNames('k', { force: true });
  assert.deepEqual(chat.candidateModels(), [L35, L31]);
  assert.deepEqual(chat.getModelStats().map((m) => [m.model, m.minuteCap, m.dayCap]), [[L35, 12, 450], [L31, 12, 450]]);
});

test('두 모델이 목록에 없으면 요청 없이 오프라인', async () => {
  reset(['gemini-3.8-flash']);
  const res = await chat.sendChat('오늘 좀 힘들었어');
  assert.equal(res.mode, 'offline');
  assert.equal(res.notice, chat.BUDGET_NONE_TEXT);
  assert.equal(calls.length, 0);
});

test('첫 모델이 분당 429면 같은 메시지에서 두 번째 모델, 요청은 최대 2번', async () => {
  reset();
  generate = (m) => (m === L35 ? minuteLimit() : ok());
  const res = await chat.sendChat('오늘 좀 힘들었어');
  assert.equal(res.mode, 'online');
  assert.deepEqual(calls, [L35, L31]);
  assert.equal(chat.blockReason(L35), 'minute');
});

test('두 모델 모두 일일 소진: "약 HH:MM 이후 다시 가능해요" 안내 + 오프라인, 더 보내지 않는다', async () => {
  reset();
  generate = () => dayLimit();
  const first = await chat.sendChat('오늘 좀 힘들었어');
  assert.equal(first.mode, 'offline');
  assert.match(first.notice, /약 \d\d:\d\d 이후 다시 가능해요/);
  assert.deepEqual(calls, [L35, L31]);
  calls = [];
  chat._resetModelStates(); // 새로고침한 것처럼: 다시 쓸 시각은 저장돼 있다
  const res = await chat.sendChat('또 힘들어');
  assert.equal(res.mode, 'offline');
  assert.ok(res.reply.length > 0);
  assert.equal(calls.length, 0);
  assert.match(chat.budgetSummary().text, /약 \d\d:\d\d 이후 다시 가능해요/);
});

test('하루 상한 450회에 닿으면 안내에 시각이 붙고 요청하지 않는다', async () => {
  reset();
  await chat.ensureModelNames('k', { force: true });
  for (const m of [L35, L31]) for (let i = 0; i < 450; i++) quota.recordCall(m, Date.now() - 120000);
  quota._resetMinute();
  assert.equal(chat.budgetBlocked(), 'day');
  const res = await chat.sendChat('안녕');
  assert.equal(res.mode, 'offline');
  assert.equal(calls.length, 0);
});

test('절약 모드면 보내지 않는다', async () => {
  reset();
  state.app.saveCalls = true;
  const res = await chat.sendChat('안녕');
  assert.equal(res.mode, 'offline');
  assert.equal(calls.length, 0);
});

test('연결 테스트: 두 모델 기준 4단계', async () => {
  reset();
  const res = await chat.testConnection();
  assert.equal(res.steps.length, 4);
  assert.match(res.steps[2].detail, /2\/2개/);
  assert.doesNotMatch(res.steps[2].detail, /3\.[68]|gemma/i);
  assert.deepEqual(calls, [L35]);
});
