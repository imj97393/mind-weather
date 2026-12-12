// 규칙: 페르소나 오프라인 답변은 질문(물음표) 1개 이하, 문장 3개 이하 (CLAUDE.md 대화 규칙)
import test from 'node:test';
import assert from 'node:assert/strict';
import { offlineReply, OFFLINE_INCONGRUENT } from '../js/chat.js';
import { TEXT_CATEGORIES, PERSONAS, buildSystemPrompt, analyzeConversation, classifyText } from '../js/persona.js';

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
  assert.ok(seen.size > 150, `조합 수 ${seen.size}`);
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

/* ---------- 11단계: 답변 풀 점검 ---------- */
const CASES = [
  ...CATS.map((c) => [`글 분류 ${c}`, { textCategoryKey: c }]),
  ...['masking', 'calm', 'reverse', 'weak'].map((t) => [`불일치 ${t}`, { incongruent: true, incongruenceTypeKey: t, saidOkay: true }]),
  ['불일치 reverse(좋은 소식)', { incongruent: true, incongruenceTypeKey: 'reverse', textCategoryKey: 'happy', saidOkay: false }],
  ...[null, 'positive', 'negative'].map((d) => [`놀람 ${d}`, { ambiguousValence: true, surpriseDirection: d, textCategoryKey: 'other' }]),
];

test('모든 경로: 서로 다른 답 3개 이상, 같은 답 연속 없음, 3문장·질문 1개 이하', () => {
  for (const personaKey of Object.keys(PERSONAS)) {
    for (const [label, over] of CASES) {
      const replies = Array.from({ length: 30 }, () => offlineReply({ ...base, personaKey, textCategoryKey: 'other', ...over }));
      replies.forEach((r, i) => {
        check(r, `${personaKey}/${label}`);
        if (i) assert.notEqual(r, replies[i - 1], `${personaKey}/${label}: 같은 답 연속 → ${r}`);
      });
      assert.ok(new Set(replies).size >= 3, `${personaKey}/${label}: ${new Set(replies).size}개`);
    }
  }
});

const GOOD_NEWS = [
  '좋은 소식 있어!', '나 좋은 일 생겼어', '장학금 받았어', '칭찬 받았어', '발표 잘했어', '시험 합격했어',
  '과제 다 해냈어', '공모전에 뽑혔어', '오늘 날씨 좋네', '친구랑 놀아서 재밌었어',
];
const NOT_FOR_GOOD_NEWS = /편하게|부담 없이|천천히|털어놓|기다리고|시작이 막막|타이머|괜찮다고|속상|아쉬/;

test('좋은 소식은 기쁨으로 분류하고, 힘든 이야기용 문장을 붙이지 않는다', () => {
  for (const text of GOOD_NEWS) {
    const convo = analyzeConversation([text]);
    assert.equal(convo.category.key, 'happy', text);
    for (const personaKey of Object.keys(PERSONAS).filter((k) => k !== 'wake')) {
      for (let i = 0; i < 9; i++) {
        const reply = offlineReply({ ...base, personaKey, textCategoryKey: 'happy', suggestionAllowed: convo.suggestionAllowed, helpAsked: convo.helpAsked });
        assert.doesNotMatch(reply, NOT_FOR_GOOD_NEWS, `${text}/${personaKey}`);
      }
    }
  }
});

test('부정·불쾌한 말은 좋은 소식으로 분류하지 않는다', () => {
  for (const text of ['안 좋은 일 있었어', '좋은 일 하나도 없어', '기분이 좋지 않아', '장학금 못 받았어', '발표 잘 안 됐어', '시험 망쳤어', '장학금 떨어졌어', '대박 짜증나']) {
    assert.notEqual(classifyText(text).key, 'happy', text);
  }
});

test('중립 기타 말에는 "편하게 이야기해 주세요"류를 붙이지 않는다', () => {
  for (const personaKey of Object.keys(PERSONAS)) {
    for (let i = 0; i < 9; i++) {
      assert.doesNotMatch(offlineReply({ ...base, personaKey, textCategoryKey: 'other' }), /편하게 이야기|부담 없이|털어놓/);
    }
  }
});
