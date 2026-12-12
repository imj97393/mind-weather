// 혼란 신호 문턱(9-2 완화)과 9-1 판정이 그대로인지 확인. 인공 신호이며 실제 얼굴 시험이 아니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FocusTracker, simulatedSignal } from '../js/focus.js';

const STEP = 33;
const neutral = { blink: 0.08, jaw: 0, brow: 0, squint: 0, pitch: 0, yaw: 0, tx: 0, ty: 0 };
// fn(ms) → 신호. 반환: 마지막 판정과 혼란 횟수
function run(ms, fn, baseline = {}) {
  const tr = new FocusTracker();
  tr.setBaseline(baseline);
  let last;
  for (let t = 0; t <= ms; t += STEP) {
    tr.addFrame(t, fn(t));
    last = tr.evaluate(t);
  }
  return last;
}
const face = (brow, squint, smile = 0) => () => ({ ...neutral, brow, squint, smile });

test('두 신호가 함께 뚜렷하면 1회', () => assert.equal(run(4000, face(0.5, 0.45)).confusion.count5m, 1));
test('한쪽이 약해도 합이 넘으면 잡는다', () => {
  assert.equal(run(4000, face(0.16, 0.3)).confusion.count5m, 1);
  assert.equal(run(4000, face(0.3, 0.14)).confusion.count5m, 1);
});
test('평소 읽는 표정·웃음·눈썹만 내림은 잡지 않는다', () => {
  assert.equal(run(10000, face(0.08, 0.15)).confusion.count5m, 0);
  assert.equal(run(10000, face(0.05, 0.6)).confusion.count5m, 0);
  assert.equal(run(10000, face(0.6, 0.05)).confusion.count5m, 0);
  assert.equal(run(10000, face(0.15, 0.2)).confusion.count5m, 0);
});
test('기준선을 뺀 값으로 본다(원래 눈이 가늘고 눈썹이 낮은 얼굴)', () => {
  assert.equal(run(10000, face(0.3, 0.35), { brow: 0.25, squint: 0.3 }).confusion.count5m, 0);
});
test('3초 미만은 0회', () => assert.equal(run(6000, (t) => ({ ...neutral, ...(t < 2500 ? { brow: 0.5, squint: 0.45 } : {}) })).confusion.count5m, 0));
test('0.2초 끊김은 이어서 센다, 0.6초 끊김은 다시 센다', () => {
  const gap = (len) => (t) => ({ ...neutral, ...(t >= 1500 && t < 1500 + len ? {} : { brow: 0.4, squint: 0.3 }) });
  assert.equal(run(3500, gap(200)).confusion.count5m, 1);
  assert.equal(run(3500, gap(600)).confusion.count5m, 0);
});
test('프레임이 한참 끊긴 뒤(탭 전환)에는 다시 센다', () => {
  const tr = new FocusTracker();
  tr.setBaseline({});
  tr.addFrame(0, { ...neutral, brow: 0.5, squint: 0.4 });
  tr.addFrame(60000, { ...neutral, brow: 0.5, squint: 0.4 });
  assert.equal(tr.evaluate(60000).confusion.count5m, 0);
});
test('9-1 시뮬레이션 신호의 판정은 그대로', () => {
  for (const [kind, expected] of [['focused', 'focused'], ['drowsy', 'drowsy'], ['away', 'away'], ['restless', 'restless'], ['confusion', 'focused']]) {
    const r = run(45000, (t) => simulatedSignal(kind, t));
    assert.equal(r.state, expected, kind);
    assert.equal(r.confusion.count5m > 0, kind === 'confusion', kind);
  }
});

test('9-2b: 실제 관찰값(browDown 0.10, eyeSquint 0.42) 4초 → 1회, 값이 조금 흔들려도 잡힘', () => {
  assert.equal(run(4000, face(0.10, 0.42)).confusion.count5m, 1);
  assert.equal(run(4000, (t) => ({ ...neutral, brow: 0.10 + 0.02 * Math.sin(t / 90), squint: 0.42 + 0.02 * Math.cos(t / 70) })).confusion.count5m, 1);
});
test('9-2b: 약한 눈썹 조건의 오탐 방지 (웃음·눈만 가늘게·눈썹만·읽는 표정 2분)', () => {
  assert.equal(run(10000, face(0.10, 0.55, 0.6)).confusion.count5m, 0); // 눈썹이 조금 내려간 웃음
  assert.equal(run(10000, face(0.04, 0.6)).confusion.count5m, 0);       // 눈만 가늘게
  assert.equal(run(10000, face(0.3, 0.05)).confusion.count5m, 0);       // 눈썹만
  assert.equal(run(120000, face(0.08, 0.3)).confusion.count5m, 0);      // 읽는 표정(눈이 다소 가늘어진 경우)
  assert.equal(run(10000, face(0.10, 0.42, 0.45), { smile: 0.2 }).confusion.count5m, 1); // 원래 입꼬리가 올라간 얼굴은 기준선을 뺀다
});
