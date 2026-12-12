// System Prompt 문장 확인: 규칙 6번이 끊기거나 섞이지 않았는지
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildSystemPrompt } from '../js/persona.js';

const RULE6 = '6. 자해·자살·극단적 표현(예: "죽고 싶다", "사라지고 싶다", "삶을 끝내고 싶다")이 보이면 다른 규칙보다 먼저, 공감한 뒤 자살예방상담전화 109 또는 정신건강위기상담전화 1577-0199(24시간)에 연락하도록 안내한다. 이때는 공부 제안을 하지 않는다. 다만 "다 그만두고 싶다", "포기하고 싶다"처럼 시험·공부에서 흔한 말은 위기로 단정하지 말고 공감으로 받는다.';

test('System Prompt 규칙 6번 문장', () => {
  const rules = buildSystemPrompt().split('\n').filter((l) => l.startsWith('6. '));
  assert.deepEqual(rules, [RULE6]);
});

test('규칙 1~7번이 순서대로 한 번씩 있다', () => {
  const lines = buildSystemPrompt().split('\n');
  const rules = lines.slice(lines.indexOf('[규칙]') + 1, lines.findIndex((l) => l.startsWith('[출력]')));
  assert.deepEqual(rules.filter((l) => /^\d\./.test(l)).map((l) => l[0]), ['1', '2', '3', '4', '5', '6', '7']);
});

const RULE7 = '7. 목소리, 말투의 억양, 어조, 말하는 속도처럼 이 앱이 받지 않는 정보는 말하지 마. 사용자가 쓴 글의 내용과 표정 신호로만 말해.';

test('System Prompt 규칙 7번: 음성 정보를 말하지 않는다', () => {
  assert.deepEqual(buildSystemPrompt().split('\n').filter((l) => l.startsWith('7. ')), [RULE7]);
});

// 오프라인 답변 풀을 포함해 화면에 나갈 수 있는 문장. 금지 규칙 문장 자체에는 이 단어가 있어 검사에서 뺀다
test('오프라인 답변·화면 문구에 "목소리/음성/어조/억양"이 없다', () => {
  const root = new URL('../', import.meta.url);
  const files = ['index.html', ...fs.readdirSync(new URL('js/', root)).map((f) => `js/${f}`)];
  for (const f of files) {
    const code = fs.readFileSync(new URL(f, root), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\/\*|<!--)/.test(l) && !l.includes('이 앱이 받지 않는 정보는 말하지 마')).join('\n');
    assert.doesNotMatch(code, /목소리|음성|어조|억양/, f);
  }
});

// 마음 이름 붙이기 정리와 응원 한마디는 System Prompt가 따로 있다
test('마음 이름 붙이기·응원 한마디 프롬프트에도 같은 음성 규칙이 있다', async () => {
  const { SUMMARY_PROMPT } = await import('../js/dictionary.js');
  const { CHEER_PROMPT } = await import('../js/toolpicks.js');
  const sentence = RULE7.replace(/^7\. /, '');
  assert.ok(SUMMARY_PROMPT.split('\n').includes(`6. ${sentence}`));
  assert.ok(CHEER_PROMPT.split('\n').includes(`5. ${sentence}`));
});
