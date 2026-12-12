// 규칙: 페르소나 오프라인 답변은 질문(물음표) 1개 이하, 문장 3개 이하 (CLAUDE.md 대화 규칙)
import test from 'node:test';
import assert from 'node:assert/strict';
import { offlineReply, OFFLINE_INCONGRUENT } from '../js/chat.js';
import { TEXT_CATEGORIES, PERSONAS, buildSystemPrompt } from '../js/persona.js';

const sentences = (t) => t.split(/(?<=[.!?…])\s+/).filter((s) => s.trim());
const questions = (t) => (t.match(/[?？]/g) ?? []).length;
function check(reply, label) {
  assert.ok(questions(reply) <= 1, `${label}: 질문 ${questions(reply)}개 → ${reply}`);
  assert.ok(sentences(reply).length <= 3, `${label}: 문장 ${sentences(reply).length}개 → ${reply}`);
}

const CATS = [...TEXT_CATEGORIES.map((c) => c.key), 'other'];
const base = {
  incongruent: false, incongruenceTypeKey: null, ambiguousValence: false, surpriseDirection: null, suggestionAllowed: false,
};

test('모든 페르소나·글 분류·제안 여부 조합 (돌려 쓰는 문장을 모두 거치게 반복)', () => {
  const seen = new Set();
  for (const personaKey of Object.keys(PERSONAS)) {
    for (const textCategoryKey of CATS) {
      for (const suggestionAllowed of [false, true]) {
        for (let i = 0; i < 60; i++) {
          const reply = offlineReply({ ...base, personaKey, textCategoryKey, suggestionAllowed });
          check(reply, `${personaKey}/${textCategoryKey}/${suggestionAllowed}`);
          seen.add(reply);
        }
      }
    }
  }
  assert.ok(seen.size > 200, `조합 수 ${seen.size}`);
});

test('불일치·놀람 답변', () => {
  for (const [type, list] of Object.entries(OFFLINE_INCONGRUENT)) list.forEach((r, i) => check(r, `${type}${i}`));
  for (const surpriseDirection of [null, 'positive', 'negative']) {
    check(offlineReply({ ...base, personaKey: 'explorer', textCategoryKey: 'other', ambiguousValence: true, surpriseDirection }), 'surprise');
  }
});

test('System Prompt에 질문 1개·3문장 규칙이 있다', () => {
  const p = buildSystemPrompt();
  assert.match(p, /3문장 이내/);
  assert.match(p, /질문\(물음표\)은 답 전체에서 마지막 문장 하나뿐/);
});
