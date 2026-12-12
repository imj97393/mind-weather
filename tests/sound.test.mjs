// 9-2d: 배경 소리 재생기(크기 예약 순서·크로스페이드·정리)와 빗소리 구성. 가짜 AudioContext — 실제로 들리는 소리는 확인하지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import * as snd from '../js/sound.js';

class Param {
  constructor(v) { this.value = v; this.log = []; }
  setValueAtTime(v, t) { this.log.push(['set', v, t]); }
  linearRampToValueAtTime(v, t) { this.log.push(['lin', v, t]); }
  exponentialRampToValueAtTime(v, t) { this.log.push(['exp', v, t]); }
  cancelScheduledValues(t) { this.log.push(['cancel', t]); }
}
function fakeContext({ state = 'running' } = {}) {
  const made = [];
  const node = (kind, extra = {}) => {
    const n = { kind, outs: [], disconnected: false, connect(to) { this.outs.push(to); return to; }, disconnect() { this.disconnected = true; }, ...extra };
    made.push(n);
    return n;
  };
  let resolve;
  const ac = {
    state, currentTime: 0, sampleRate: 8000, made, destination: { kind: 'destination' },
    resume() { return new Promise((r) => { resolve = () => { this.state = 'running'; r(); }; }); },
    finishResume: async () => { resolve(); await new Promise((r) => setImmediate(r)); },
    createGain: () => node('gain', { gain: new Param(1) }), // 실제 GainNode처럼 기본값 1
    createBiquadFilter: () => node('biquad', { frequency: new Param(350), Q: new Param(1) }),
    createBufferSource: () => node('source', { start() { this.started = true; }, stop(t) { this.stopAt = t; } }),
    createOscillator: () => node('osc', { frequency: new Param(440), start() {}, stop() {} }),
    createBuffer: (c, n) => { const d = new Float32Array(n); return { getChannelData: () => d }; },
    createDynamicsCompressor: () => node('compressor', Object.fromEntries(['threshold', 'knee', 'ratio', 'attack', 'release'].map((k) => [k, new Param(0)]))),
    createWaveShaper: () => node('shaper', { curve: null }),
  };
  return ac;
}

function setup(options) {
  const ac = fakeContext(options);
  const timers = [];
  const loops = new Set();
  const voices = [];
  const player = snd.createPlayer({
    createContext: () => ac,
    createScape: (c, type, out) => {
      const v = { type, out, stoppedAt: null };
      voices.push(v);
      return { schedule() {}, stop: (t) => { v.stoppedAt = t; } };
    },
    setTimer: (f, ms) => timers.push({ f, ms }),
    setLoop: (f) => { const id = {}; loops.add(id); return id; },
    clearLoop: (id) => loops.delete(id),
  });
  const flush = () => timers.splice(0).forEach((t) => t.f());
  const active = () => voices.filter((v) => v.stoppedAt === null);
  return { ac, player, voices, loops, flush, active };
}

test('새 소리는 0에서 시작: 연결 전 gain 0, 예약은 cancel → 현재값 0 → ramp', () => {
  const { player, voices } = setup();
  player.play('white');
  const g = voices[0].out;
  assert.equal(g.gain.value, 0);
  const log = g.gain.log;
  assert.deepEqual(log[0], ['set', 0, 0]);
  assert.deepEqual(log.slice(1).map((e) => e[0]), ['cancel', 'set', 'lin']);
  assert.equal(log[2][1], 0); // gain.value(기본 1이던 값)를 읽지 않는다
  assert.ok(Math.abs(log[3][1] - snd.volumeToGain(snd.DEFAULT_VOLUME)) < 1e-9);
  assert.equal(log[3][2], snd.FADE_S);
});

test('페이드 도중에 바꾸면 그 순간의 값에서 이어 간다(볼륨 슬라이더·숨김)', () => {
  const { ac, player, voices } = setup();
  player.play('pink');
  ac.currentTime = snd.FADE_S / 2;
  player.setVolume(100);
  const log = voices[0].out.gain.log;
  const [cancel, set, lin] = log.slice(-3);
  assert.equal(cancel[0], 'cancel');
  assert.ok(Math.abs(set[1] - snd.volumeToGain(snd.DEFAULT_VOLUME) / 2) < 1e-9);
  assert.equal(lin[1], snd.volumeToGain(100));
  assert.ok(Math.abs(lin[2] - (ac.currentTime + snd.VOLUME_SMOOTH_S)) < 1e-9);
});

test('같은 소리를 연타해도 소리는 1개', () => {
  const { player, voices, loops, active } = setup();
  for (let i = 0; i < 10; i++) player.play('rain');
  assert.equal(voices.length, 1);
  assert.equal(active().length, 1);
  assert.equal(loops.size, 1);
});

test('전환은 크로스페이드, 끝난 소리는 stop·disconnect', () => {
  const { player, voices, loops, flush } = setup();
  player.play('pink');
  player.play('white');
  const [oldV, newV] = voices;
  assert.deepEqual(oldV.out.gain.log.at(-1).slice(0, 2), ['lin', 0]);
  assert.equal(oldV.out.gain.log.at(-1)[2], snd.FADE_S);
  assert.ok(oldV.stoppedAt >= snd.FADE_S); // 페이드가 끝난 뒤에 stop
  assert.equal(newV.out.gain.log.at(-1)[2], snd.FADE_S);
  assert.equal(loops.size, 1);
  flush();
  assert.ok(oldV.out.disconnected);
  assert.ok(!newV.out.disconnected);
  assert.deepEqual(player.voices(), { current: 'white', fading: null });
});

test('빠르게 여러 번 바꿔도 소리가 쌓이지 않는다(지금 1 + 사라지는 것 1)', () => {
  const { player, voices, loops, flush, active } = setup();
  for (const t of ['white', 'pink', 'rain', 'library', 'white', 'pink']) player.play(t);
  assert.equal(active().length, 1);
  assert.equal(loops.size, 1);
  // 마지막 직전 것만 긴 페이드, 그보다 오래된 것은 KILL_S 안에 꺼진다
  for (const v of voices.slice(0, -2)) assert.ok(v.stoppedAt <= snd.KILL_S + 0.03, v.type);
  flush();
  assert.equal(voices.filter((v) => !v.out.disconnected).length, 1);
});

test('끄기는 페이드아웃 뒤 stop', () => {
  const { player, voices, flush } = setup();
  player.play('library');
  player.play('off');
  assert.equal(player.current(), 'off');
  assert.equal(voices[0].out.gain.log.at(-1)[1], 0);
  assert.ok(voices[0].stoppedAt >= snd.FADE_S);
  assert.ok(!voices[0].out.disconnected);
  flush();
  assert.ok(voices[0].out.disconnected);
});

test('suspended면 resume이 끝난 뒤에 만들고 페이드, 그 사이 마지막 선택만 적용', async () => {
  const { ac, player, voices } = setup({ state: 'suspended' });
  assert.equal(player.play('pink'), true);
  player.play('white');
  assert.equal(voices.length, 0);
  ac.currentTime = 3;
  await ac.finishResume();
  assert.deepEqual(voices.map((v) => v.type), ['white']);
  assert.equal(voices[0].out.gain.log.at(-1)[2], 3 + snd.FADE_S);
});

test('마스터: 리미터 → 보정 → 상한 → 출력, 배경 소리는 리미터로', () => {
  const { ac, player, voices } = setup();
  player.play('white');
  const limiter = ac.made.find((n) => n.kind === 'compressor');
  assert.equal(voices[0].out.outs[0], limiter);
  assert.equal(limiter.threshold.value, snd.LIMITER.threshold);
  const shaper = limiter.outs[0].outs[0];
  assert.equal(shaper.kind, 'shaper');
  assert.equal(shaper.outs[0], ac.destination);
  assert.ok(Math.max(...shaper.curve) <= snd.OUTPUT_CEILING + 1e-6);
  assert.ok(Math.min(...shaper.curve) >= -snd.OUTPUT_CEILING - 1e-6);
  assert.ok(snd.makeupCancelGain() < 1); // 컴프레서 자동 증폭을 되돌린다
});

test('알림음 gain도 0에서 시작', () => {
  const ac = fakeContext();
  snd.scheduleChime(ac, ac.destination, 'focus', 1);
  for (const g of ac.made.filter((n) => n.kind === 'gain')) assert.equal(g.gain.value, 0);
});

test('빗소리에는 음높이 있는 발진기가 없고, 방울은 150~600Hz 저역통과·0에서 시작', () => {
  const ac = fakeContext();
  const scape = snd.createSoundscape(ac, 'rain', ac.destination);
  scape.schedule(20);
  assert.equal(ac.made.filter((n) => n.kind === 'osc').length, 0);
  const drops = ac.made.filter((n) => n.kind === 'biquad' && n.type === 'lowpass' && n.frequency.value <= 600 && n.frequency.value >= 150 && n.Q.value < 0);
  assert.ok(drops.length > 20 * snd.DROPS_PER_S_RANGE[0] * 0.5, `방울 ${drops.length}`);
  for (const f of drops.slice(0, 20)) {
    const g = f.outs[0].gain;
    const [first, attack] = g.log;
    assert.deepEqual(first.slice(0, 2), ['set', 0]);
    const a = attack[2] - first[2];
    assert.ok(a >= snd.DROP_ATTACK_S[0] - 1e-9 && a <= snd.DROP_ATTACK_S[1] + 1e-9);
  }
});

test('반복 이음매: 끝 → 처음의 차이가 보통 표본 간 차이 수준', () => {
  const ac = fakeContext();
  for (const type of ['white', 'pink', 'brown']) {
    const d = snd.noiseBuffer(ac, type).getChannelData(0);
    let max = 0;
    for (let i = 1; i < d.length; i++) max = Math.max(max, Math.abs(d[i] - d[i - 1]));
    assert.ok(Math.abs(d[0] - d[d.length - 1]) <= max, type);
  }
});
