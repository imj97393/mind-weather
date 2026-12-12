// 배경 소리와 알림음 (9-2단계). 음원 파일·CDN 없이 Web Audio로 그 자리에서 만든다.
// AudioContext는 사용자가 버튼을 누른 뒤에만 만든다(브라우저 자동재생 정책 + 갑자기 소리가 나지 않게).

/* ==================== 조정용 상수 ==================== */
export const DEFAULT_VOLUME = 20;       // 0~100. 청각 부담이 없게 낮게 시작
export const MAX_GAIN = 0.5;            // 볼륨 100일 때의 최대 증폭(클리핑·큰 소리 방지)
export const FADE_S = 1.2;              // 켜고 끌 때 페이드 시간: 갑자기 시작·끊기면 놀란다
export const BUFFER_S = 6;              // 잡음 반복 길이: 짧으면 반복이 귀에 들린다
export const LOOKAHEAD_S = 1.5;         // 불규칙한 소리를 미리 예약하는 길이: 백그라운드 탭은 타이머가 1초 간격이 된다
export const SCHEDULE_TICK_MS = 500;
// 빗소리: 낮은 빗줄기 바탕 + 또렷한 빗방울 + 가끔 먼 천둥 (화이트·핑크처럼 고른 "쉬—"가 아니게)
export const DROPS_PER_S_RANGE = [8, 20];   // 빗방울 빈도(초당). 몇 초마다 바뀌어 비가 굵어졌다 가늘어진다
export const THUNDER_EVERY_S = [25, 70];    // 천둥 간격
export const THUNDER_FIRST_S = [10, 20];    // 첫 천둥(고른 직후에도 알아챌 수 있게 조금 빨리)
export const THUNDER_GAIN = 0.22;           // 아주 약하게: 놀라지 않게
// 독서실: 낮은 공기 소리 + 가끔 종이 넘김·딸깍
export const PAGE_EVERY_S = [20, 60];       // 종이 넘기는 간격
export const PAGE_FIRST_S = [6, 12];        // 첫 종이 소리
export const CLICK_EVERY_S = [4, 14];       // 펜·키보드 딸깍 묶음 간격
// 알림음(종소리): 배경 소리 볼륨 슬라이더와 별개의 고정 크기
export const CHIME_GAIN = 0.28;             // 음 하나의 최대 크기(중간). 3음이 겹쳐도 1을 넘지 않는다
export const CHIME_ATTACK_S = 0.05;         // 페이드 인: 갑자기 시작하지 않게
export const CHIME_NOTE_GAP_S = 0.55;
export const CHIME_DECAY_S = 2.8;           // 음 하나가 사라지는 시간 → 전체 약 3.5~4초
export const CHIME_NOTES = {
  focus: [523.25, 659.25, 783.99],          // 집중 끝: 도–미–솔(5옥타브, 올라감 = 쉬어요)
  break: [493.88, 392.0, 293.66],           // 휴식 끝: 시–솔–레(낮게 내려감 = 다시 앉아요)
};
export const NOISE_TYPES = { off: '끔', white: '화이트 노이즈', pink: '핑크 노이즈', rain: '빗소리', library: '독서실' };
/* ===================================================== */

export const volumeToGain = (v) => (Math.max(0, Math.min(100, v)) / 100) ** 2 * MAX_GAIN; // 귀는 로그에 가깝게 느낀다 → 제곱 곡선

let ctx = null;
let current = null;   // { type, gain, stop() }
let volume = DEFAULT_VOLUME;
let held = false;     // "탭을 떠나면 끄기"로 잠시 멈춘 상태

export function isSupported() {
  return typeof window !== 'undefined' && !!(window.AudioContext || window.webkitAudioContext);
}

// 사용자 클릭 안에서 불러야 한다
export function unlockAudio() {
  if (!isSupported()) return null;
  ctx ??= new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

const between = ([lo, hi]) => lo + Math.random() * (hi - lo);

function noiseBuffer(ac, type) {
  const n = Math.floor(ac.sampleRate * BUFFER_S);
  const buf = ac.createBuffer(1, n, ac.sampleRate);
  const d = buf.getChannelData(0);
  if (type === 'white') {
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * 0.35;
    return buf;
  }
  if (type === 'brown') { // 갈색 노이즈: 흰 잡음을 누적 → 낮은 소리 위주
    let last = 0;
    for (let i = 0; i < n; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = last * 3.5;
    }
    const drift = d[n - 1] - d[0]; // 반복 이음매에서 "틱" 소리가 나지 않게 처음과 끝을 맞춘다
    for (let i = 0; i < n; i++) d[i] -= (drift * i) / (n - 1);
    return buf;
  }
  // 핑크 노이즈: Paul Kellet의 필터 근사(주파수가 높을수록 작아져 화이트보다 부드럽다)
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  return buf;
}

function filter(ac, type, freq, q) {
  const f = ac.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  if (q !== undefined) f.Q.value = q;
  return f;
}

function level(ac, value) {
  const g = ac.createGain();
  g.gain.value = value;
  return g;
}

function loopSource(ac, buffer) {
  const src = ac.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  return src;
}

// 짧은 잡음 한 조각을 필터·크기 곡선에 통과시킨다. points: [시각(초, at 기준), 크기] — 처음과 끝은 0에 가깝게
function burst(ac, out, noise, at, { type = 'bandpass', freq, q = 1, points }) {
  const src = loopSource(ac, noise);
  const f = filter(ac, type, freq[0][1], q);
  for (const [t, hz] of freq) f.frequency.linearRampToValueAtTime(hz, at + t);
  f.frequency.setValueAtTime(freq[0][1], at);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  for (const [t, v] of points) g.gain.linearRampToValueAtTime(v, at + t);
  const end = points[points.length - 1][0];
  src.connect(f).connect(g).connect(out);
  src.start(at, Math.random() * (BUFFER_S - end - 0.1)); // 매번 다른 지점
  src.stop(at + end + 0.02);
}

// 빗방울: 밴드패스 잡음 짧은 버스트. 음높이·크기·길이 무작위
function raindrop(ac, out, noise, at) {
  const freq = 700 * 6 ** Math.random();                // 700~4200Hz (로그 균등)
  const dur = 0.012 + Math.random() * 0.03;
  const amp = 1.2 + Math.random() ** 2 * 4;              // 좁은 밴드패스를 거치면 작아지므로 크게. 대부분 작고 가끔 또렷하게
  burst(ac, out, noise, at, { freq: [[0, freq]], q: 7, points: [[0.002, amp], [dur, 0.0001]] });
}

function thunder(ac, out, brown, at) {
  const rise = between([0.8, 1.8]);
  const len = between([4, 5.5]);
  burst(ac, out, brown, at, {
    type: 'lowpass', freq: [[0, 130], [len, 60]], q: 0.7,
    points: [[rise, THUNDER_GAIN], [rise + 0.5, THUNDER_GAIN * 0.5], [rise + 1.1, THUNDER_GAIN * 0.8], [len, 0.0001]],
  });
}

// 종이 넘김: 필터 잡음의 주파수가 올라갔다 내려오는 "사락—"
function pageTurn(ac, out, noise, at) {
  burst(ac, out, noise, at, {
    freq: [[0, 1400], [0.25, 4800], [0.6, 2200]], q: 0.9,
    points: [[0.08, 0.45], [0.2, 0.14], [0.36, 0.55], [0.62, 0.0001]],
  });
}

// 펜·키보드: 아주 짧은 딸깍 1~5번
function clicks(ac, out, noise, at) {
  const count = 1 + Math.floor(Math.random() * 5);
  let t = at;
  for (let i = 0; i < count; i++) {
    burst(ac, out, noise, t, { freq: [[0, between([1800, 3200])]], q: 2.5, points: [[0.001, between([0.5, 1.1])], [0.014, 0.0001]] });
    t += between([0.09, 0.28]);
  }
}

// 다음 시각이 되면 play를 부르고 gap()만큼 뒤로 미룬다
function every(first, gap, play) {
  let next = null;
  return (now, until) => {
    next ??= now + first;
    next = Math.max(next, now);
    while (next < until) { play(next); next += gap(); }
  };
}

/* 한 가지 배경 소리의 노드를 만든다. ac는 AudioContext 또는 OfflineAudioContext(소리 분석 시험용).
   schedule(until): until(초)까지의 불규칙한 소리를 예약한다. */
export function createSoundscape(ac, type, out) {
  const sources = [];
  const events = [];
  const bed = (bufferType, gain, ...filters) => {
    const src = loopSource(ac, noiseBuffer(ac, bufferType));
    [...filters, level(ac, gain), out].reduce((from, to) => from.connect(to), src);
    sources.push(src);
  };
  if (type === 'white') bed('white', 1);
  else if (type === 'pink') bed('pink', 1);
  else if (type === 'rain') {
    const noise = noiseBuffer(ac, 'white');
    const brown = noiseBuffer(ac, 'brown');
    bed('brown', 0.4, filter(ac, 'lowpass', 900));                              // 낮은 빗줄기
    bed('pink', 0.12, filter(ac, 'highpass', 400), filter(ac, 'lowpass', 2500)); // 옅은 빗발
    let rate = between(DROPS_PER_S_RANGE);
    let rateUntil = 0;
    events.push(every(0.05, () => -Math.log(1 - Math.random()) / rate, (t) => {
      if (t >= rateUntil) { rate = between(DROPS_PER_S_RANGE); rateUntil = t + between([3, 8]); }
      raindrop(ac, out, noise, t);
    }));
    events.push(every(between(THUNDER_FIRST_S), () => between(THUNDER_EVERY_S), (t) => thunder(ac, out, brown, t)));
  } else if (type === 'library') {
    const noise = noiseBuffer(ac, 'white');
    bed('brown', 0.35, filter(ac, 'lowpass', 260), filter(ac, 'lowpass', 500)); // 공기·에어컨 저역
    events.push(every(between(PAGE_FIRST_S), () => between(PAGE_EVERY_S), (t) => pageTurn(ac, out, noise, t)));
    events.push(every(between([2, 6]), () => between(CLICK_EVERY_S), (t) => clicks(ac, out, noise, t)));
  }
  sources.forEach((s) => s.start());
  return {
    schedule(until) { events.forEach((e) => e(ac.currentTime, until)); },
    stop(at) { sources.forEach((s) => s.stop(at)); },
  };
}

function build(type) {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, ctx.currentTime);
  gain.connect(ctx.destination);
  const scape = createSoundscape(ctx, type, gain);
  const fill = () => scape.schedule(ctx.currentTime + LOOKAHEAD_S);
  fill();
  const timer = setInterval(fill, SCHEDULE_TICK_MS);
  return {
    type,
    gain,
    stop() {
      ramp(gain, 0, FADE_S);
      clearInterval(timer);
      scape.stop(ctx.currentTime + FADE_S + 0.05);
      setTimeout(() => gain.disconnect(), (FADE_S + 0.3) * 1000);
    },
  };
}

function ramp(node, to, seconds) {
  const g = node.gain;
  const t = ctx.currentTime;
  const from = g.value;
  g.cancelScheduledValues(t);
  g.setValueAtTime(from, t);
  g.linearRampToValueAtTime(to, t + seconds);
}

export function playNoise(type) {
  if (type === 'off') { current?.stop(); current = null; return true; }
  if (!unlockAudio()) return false;
  if (current?.type === type) return true;
  current?.stop();
  current = build(type);
  held = false;
  ramp(current.gain, volumeToGain(volume), FADE_S);
  return true;
}

export function setVolume(v) {
  volume = Math.max(0, Math.min(100, Number(v) || 0));
  if (current && !held) ramp(current.gain, volumeToGain(volume), 0.2);
}

export function currentNoise() { return current?.type ?? 'off'; }

// 화면을 떠날 때 잠시 조용히(true) / 돌아오면 다시(false)
export function holdNoise(on) {
  if (held === on) return;
  held = on;
  if (current) ramp(current.gain, on ? 0 : volumeToGain(volume), FADE_S);
}

// 종소리 3음(사인파 + 감쇠). kind: 'focus'(집중 끝) | 'break'(휴식 끝). at: 시작 시각(초)
export function scheduleChime(ac, out, kind, at) {
  (CHIME_NOTES[kind] ?? CHIME_NOTES.focus).forEach((freq, i) => {
    const t = at + i * CHIME_NOTE_GAP_S;
    // 기본음 + 아주 약한 배음: 종처럼 들리되 날카롭지 않게
    [[1, CHIME_GAIN, CHIME_DECAY_S], [2, CHIME_GAIN * 0.12, CHIME_DECAY_S * 0.5]].forEach(([mult, peak, decay]) => {
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.frequency.value = freq * mult;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + CHIME_ATTACK_S);
      g.gain.exponentialRampToValueAtTime(0.001, t + decay);
      g.gain.linearRampToValueAtTime(0, t + decay + 0.1); // 끝도 부드럽게 0으로
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + decay + 0.12);
    });
  });
}

// unlockAudio()를 거치지 않았으면 조용히 넘어간다
export function playChime(kind = 'focus') {
  if (!ctx) return false;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  scheduleChime(ctx, ctx.destination, kind, ctx.currentTime + 0.05);
  return true;
}
