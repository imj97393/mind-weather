// 11단계: 위기 표현(109 안내)이 모든 경로에서 동작하는지. 가짜 저장소·가짜 DOM·가짜 fetch를 쓴다(실제 화면 시험이 아니다).
import test from 'node:test';
import assert from 'node:assert/strict';

const fakeStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
Object.defineProperty(globalThis, 'sessionStorage', { value: fakeStorage(), configurable: true });
Object.defineProperty(globalThis, 'localStorage', { value: fakeStorage(), configurable: true });
const requests = [];
globalThis.fetch = async (url, init) => { requests.push(`${url} ${init?.body ?? ''}`); throw new TypeError('테스트: 네트워크 없음'); };
// 무엇을 불러도 받아 주는 가짜 요소. 글(textContent)·hidden만 id별로 남는다
const elements = new Map();
const fakeElement = () => new Proxy({ textContent: '', value: '', hidden: false, dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {} } }, {
  get(t, p) { if (!(p in t)) t[p] = p === 'children' ? [] : () => fakeElement(); return t[p]; },
});
const byId = (id) => { if (!elements.has(id)) elements.set(id, fakeElement()); return elements.get(id); };
globalThis.document = { getElementById: byId, querySelectorAll: () => [], querySelector: () => null, createElement: fakeElement, createElementNS: fakeElement, createTextNode: fakeElement };

const { detectCrisis, CRISIS_MESSAGE } = await import('../js/crisis.js');
const { sendChat, saveApiKey, clearApiKey, getLastRequest } = await import('../js/chat.js');
const { _finish, _getFlow } = await import('../js/dictionary.js');
const { MESSAGES } = await import('../js/risk.js');
const { state } = await import('../js/state.js');
const { EMOTION_WORDS } = await import('../js/emotionwords.js');

const CRISIS = ['요즘 죽고 싶어', '그냥 사라지고 싶다', '자해를 했어', '살기 싫어요', '내 삶을 끝내고 싶어'];
const NOT_CRISIS = ['배고파 죽겠다', '다 그만두고 싶어요', '포기하고 싶다', '시험 다 끝내고 싶다'];

test('위기 안내 문구에 109와 1577-0199가 있다', () => {
  assert.match(CRISIS_MESSAGE, /109/);
  assert.match(CRISIS_MESSAGE, /1577-0199/);
});

test('명확한 표현만 위기로 본다', () => {
  for (const t of CRISIS) assert.equal(detectCrisis(t).crisis, true, t);
  for (const t of NOT_CRISIS) assert.equal(detectCrisis(t).crisis, false, t);
});

test('채팅: 키가 없어도, 있어도 109를 안내하고 AI로 보내지 않는다', async () => {
  for (const key of [null, 'test-key-not-real']) {
    if (key) saveApiKey(key, false); else clearApiKey();
    for (const t of CRISIS) {
      const before = requests.length;
      const res = await sendChat(t);
      assert.equal(res.reply, CRISIS_MESSAGE, t);
      assert.equal(requests.length, before, `${t}: 요청이 나갔다`);
      assert.equal(getLastRequest().systemPrompt, '');
    }
  }
  // 이어서 보낸 평범한 말의 요청에 앞의 위기 글이 섞이지 않는다
  await sendChat('오늘 점심 먹었어');
  assert.ok(requests.length > 0);
  for (const t of CRISIS) assert.ok(!requests.join('\n').includes(t), t);
  clearApiKey();
});

for (const [name, useAI] of [['구름이에게 정리 받기', true], ['AI 없이 정리하기', false]]) {
  test(`감정 사전 ${name}: 상황·생각 어느 칸이든 109 안내, 전송 없음`, async () => {
    saveApiKey('test-key-not-real', false);
    for (const [situation, thought] of [['시험을 봤어', '죽고 싶다'], ['사라지고 싶은 하루였어', '']]) {
      const flow = _getFlow();
      Object.assign(flow, { words: [EMOTION_WORDS[0].word], linked: [], situation, thought, step: 1, busy: false, started: true });
      const before = requests.length;
      await _finish(useAI);
      assert.equal(flow.result.kind, 'crisis');
      assert.equal(byId('label-crisis-text').textContent, CRISIS_MESSAGE);
      assert.equal(byId('label-crisis').hidden, false);
      assert.equal(byId('label-summary').hidden, true);
      assert.equal(requests.length, before);
    }
    clearApiKey();
  });
}

test('위험 점수가 높아도 109를 띄우지 않는다', async () => {
  assert.doesNotMatch(JSON.stringify(MESSAGES), /109|1577|상담전화/);
  state.emotion.riskScore = 100;
  const res = await sendChat('오늘 공부가 잘 안 돼');
  assert.doesNotMatch(res.reply, /109|1577/);
  const fs = await import('node:fs');
  for (const f of ['risk.js', 'intervention.js', 'riskview.js']) {
    assert.doesNotMatch(fs.readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8'), /from '\.\/crisis\.js'|CRISIS_MESSAGE/, f);
  }
});
