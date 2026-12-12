// System Prompt 문장 확인: 규칙 6번이 끊기거나 섞이지 않았는지
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSystemPrompt } from '../js/persona.js';

const RULE6 = '6. 자해·자살·극단적 표현(예: "죽고 싶다", "사라지고 싶다", "삶을 끝내고 싶다")이 보이면 다른 규칙보다 먼저, 공감한 뒤 자살예방상담전화 109 또는 정신건강위기상담전화 1577-0199(24시간)에 연락하도록 안내한다. 이때는 공부 제안을 하지 않는다. 다만 "다 그만두고 싶다", "포기하고 싶다"처럼 시험·공부에서 흔한 말은 위기로 단정하지 말고 공감으로 받는다.';

test('System Prompt 규칙 6번 문장', () => {
  const rules = buildSystemPrompt().split('\n').filter((l) => l.startsWith('6. '));
  assert.deepEqual(rules, [RULE6]);
});

test('규칙 1~6번이 순서대로 한 번씩 있다', () => {
  const lines = buildSystemPrompt().split('\n');
  const rules = lines.slice(lines.indexOf('[규칙]') + 1, lines.findIndex((l) => l.startsWith('[출력]')));
  assert.deepEqual(rules.filter((l) => /^\d\./.test(l)).map((l) => l[0]), ['1', '2', '3', '4', '5', '6']);
});
