import test from 'node:test';
import assert from 'node:assert/strict';
import { pickExpression, explainExpression, EXPRESSIONS, RAIN_CONCERN_MS } from '../js/cloud.js';

const WEATHERS = ['sunny', 'breeze', 'rain', 'storm', 'fog'];
const FOCUS = ['focused', 'drowsy', 'away', 'restless', 'unknown'];

test('모든 입력 조합이 5가지 표정 중 하나', () => {
  for (const weather of WEATHERS) for (const focusState of FOCUS) {
    for (const onBreak of [true, false]) for (const isIncongruent of [true, false]) {
      assert.ok(EXPRESSIONS.includes(pickExpression({ weather, focusState, onBreak, isIncongruent })));
    }
  }
});

test('한 단계 더 차분한 쪽으로 반응', () => {
  assert.equal(pickExpression({ weather: 'storm' }), 'calm');
  assert.equal(pickExpression({ weather: 'sunny' }), 'cheer');
  assert.equal(pickExpression({ weather: 'breeze' }), 'calm');
  assert.equal(pickExpression({ weather: 'fog' }), 'calm');
  assert.equal(pickExpression(), 'calm');
});

test('비: 다정한 걱정 → 시간이 지나면 편안', () => {
  assert.equal(pickExpression({ weather: 'rain', weatherMs: 0 }), 'concern');
  assert.equal(pickExpression({ weather: 'rain', weatherMs: RAIN_CONCERN_MS }), 'calm');
});

test('휴식 > 졸림 > 불일치 > 날씨', () => {
  assert.equal(pickExpression({ focusState: 'drowsy', onBreak: true }), 'rest');
  assert.equal(pickExpression({ focusState: 'drowsy', weather: 'sunny' }), 'wake');
  assert.equal(pickExpression({ focusState: 'drowsy', isIncongruent: true }), 'wake');
  assert.equal(pickExpression({ weather: 'rain', isIncongruent: true }), 'calm');
  assert.equal(pickExpression({ weather: 'sunny', isIncongruent: true }), 'calm');
});

test('5가지 표정 모두 규칙으로 도달 가능하고, 이유가 붙는다', () => {
  const seen = new Map();
  for (const weather of WEATHERS) for (const focusState of FOCUS) for (const onBreak of [false, true]) {
    for (const isIncongruent of [false, true]) for (const weatherMs of [0, RAIN_CONCERN_MS]) {
      const r = explainExpression({ weather, focusState, onBreak, isIncongruent, weatherMs });
      assert.ok(r.reason.length > 0);
      seen.set(r.expression, r.reason);
    }
  }
  assert.deepEqual([...seen.keys()].sort(), [...EXPRESSIONS].sort());
});
