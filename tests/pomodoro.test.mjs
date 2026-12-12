// 실행: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Pomodoro, SessionStats, normalizeSettings, formatClock, summaryLine,
} from '../js/pomodoro.js';

const MIN = 60000;
const T0 = 1_700_000_000_000;
const types = (ev) => ev.map((e) => e.type);

test('기본값 25/5분, 범위를 벗어난 값은 잘라낸다', () => {
  assert.deepEqual(normalizeSettings(), { focusMin: 25, breakMin: 5 });
  assert.deepEqual(normalizeSettings({ focusMin: 5, breakMin: 99 }), { focusMin: 15, breakMin: 15 });
  assert.deepEqual(normalizeSettings({ focusMin: '80', breakMin: 'x' }), { focusMin: 50, breakMin: 5 });
  assert.deepEqual(normalizeSettings({ focusMin: '', breakMin: null }), { focusMin: 25, breakMin: 5 });
});

test('남은 시간은 시각 차이로 계산한다(호출이 없어도 어긋나지 않음)', () => {
  const p = new Pomodoro();
  assert.deepEqual(types(p.start(T0)), ['focusStart']);
  assert.equal(p.remainingMs(T0 + 10 * MIN), 15 * MIN);
  assert.equal(formatClock(p.remainingMs(T0 + 10 * MIN + 500)), '15:00');
  assert.equal(p.progress(T0 + 12.5 * MIN), 0.5);
});

test('일시정지한 시간은 빼고 이어서 간다', () => {
  const p = new Pomodoro();
  p.start(T0);
  p.pause(T0 + 5 * MIN);
  assert.equal(p.remainingMs(T0 + 60 * MIN), 20 * MIN);
  assert.deepEqual(p.start(T0 + 60 * MIN), []); // 이어서 하기는 새 시작이 아님
  assert.deepEqual(p.tick(T0 + 79 * MIN), []);
  const ev = p.tick(T0 + 80 * MIN);
  assert.deepEqual(types(ev), ['focusEnd', 'breakStart']);
  assert.equal(ev[0].elapsedMs, 25 * MIN);
});

test('집중이 끝나면 휴식 자동 시작, 오래 숨었다 돌아와도 휴식은 집중 종료 시각 기준', () => {
  const p = new Pomodoro();
  p.start(T0);
  const ev = p.tick(T0 + 27 * MIN);
  assert.equal(ev[1].at, T0 + 25 * MIN);
  assert.equal(p.remainingMs(T0 + 27 * MIN), 3 * MIN);
  const late = new Pomodoro();
  late.start(T0);
  assert.deepEqual(types(late.tick(T0 + 90 * MIN)), ['focusEnd', 'breakStart', 'breakEnd']);
  assert.equal(late.phase, 'focus');
  assert.equal(late.status, 'idle'); // 다음 집중은 사용자가 시작
});

test('집중 4회 뒤에만 긴 휴식 15분', () => {
  const p = new Pomodoro();
  let now = T0;
  const breaks = [];
  for (let i = 0; i < 8; i++) {
    p.start(now);
    now += 25 * MIN;
    const b = p.tick(now).find((e) => e.type === 'breakStart');
    breaks.push(b.minutes);
    now += b.minutes * MIN;
    p.tick(now);
  }
  assert.deepEqual(breaks, [5, 5, 5, 15, 5, 5, 5, 15]);
});

test('건너뛰기: 진행 중 집중은 1회로 세고, 시작 전 집중은 세지 않는다', () => {
  const p = new Pomodoro();
  assert.deepEqual(p.skip(T0), []);
  assert.equal(p.completed, 0);
  assert.equal(p.phase, 'short');
  assert.deepEqual(p.skip(T0), []);
  assert.equal(p.phase, 'focus');
  p.start(T0);
  const ev = p.skip(T0 + 2 * MIN);
  assert.deepEqual(types(ev), ['focusEnd', 'breakStart']);
  assert.equal(ev[0].reason, 'skip');
  assert.equal(ev[0].elapsedMs, 2 * MIN);
  assert.equal(p.completed, 1);
  assert.deepEqual(types(p.skip(T0 + 3 * MIN)), ['breakEnd']);
});

test('초기화: 진행 중이던 집중은 종료 사건을 남기고 처음으로', () => {
  const p = new Pomodoro();
  p.start(T0);
  const ev = p.reset(T0 + MIN);
  assert.equal(ev[0].reason, 'reset');
  assert.equal(ev[0].elapsedMs, MIN);
  assert.equal(p.completed, 0);
  assert.equal(p.status, 'idle');
  assert.deepEqual(p.reset(T0 + MIN), []);
});

test('설정 변경: 대기 중이면 바로, 진행 중이면 다음 구간부터', () => {
  const p = new Pomodoro();
  p.setSettings({ focusMin: 30, breakMin: 10 });
  assert.equal(p.remainingMs(T0), 30 * MIN);
  p.start(T0);
  p.setSettings({ focusMin: 15, breakMin: 3 });
  assert.equal(p.remainingMs(T0), 30 * MIN);
  p.tick(T0 + 30 * MIN);
  assert.equal(p.remainingMs(T0 + 30 * MIN), 3 * MIN);
});

test('요약: 비율·횟수, 카메라 꺼짐·숨은 탭·긴 간격은 측정 안 함', () => {
  const s = new SessionStats();
  const run = (n, sample) => { for (let i = 0; i < n; i++) s.add(250, sample); };
  run(240, { state: 'focused', source: 'camera' });             // 60초
  run(40, { state: 'drowsy', source: 'camera' });               // 10초
  run(40, { state: 'focused', source: 'camera' });
  run(40, { state: 'drowsy', source: 'camera' });
  run(40, { state: 'away', source: 'camera' });
  run(100, { state: 'unknown', source: null });                 // 카메라 꺼짐
  run(100, { state: 'focused', source: 'camera', hidden: true });
  s.add(60000, { state: 'focused', source: 'camera' });
  const r = s.result(180000);
  assert.equal(r.drowsyCount, 2);
  assert.equal(r.awayCount, 1);
  assert.equal(r.measuredMs, 100000);
  assert.equal(r.unmeasuredMs, 80000);
  assert.equal(r.focusRatio, 70);
});

test('요약: 카메라가 계속 꺼져 있었으면 측정 안 함, 평가 문구 없음', () => {
  const r = new SessionStats().result(25 * MIN);
  assert.equal(r.focusRatio, null);
  assert.match(summaryLine(r), /측정 안 함/);
  assert.doesNotMatch(summaryLine({ ...r, focusRatio: 10, measuredMs: MIN }), /잘했|못했|좋아|아쉬/);
});
