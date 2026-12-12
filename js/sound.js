// 배경 소리와 알림음 (9-2단계). 음원 파일·CDN 없이 Web Audio로 그 자리에서 만든다.
// AudioContext는 사용자가 버튼을 누른 뒤에만 만든다(브라우저 자동재생 정책 + 갑자기 소리가 나지 않게).

/* ==================== 조정용 상수 ==================== */
export const DEFAULT_VOLUME = 20;       // 0~100. 청각 부담이 없게 낮게 시작
export const MAX_GAIN = 0.5;            // 볼륨 100일 때의 최대 증폭(클리핑·큰 소리 방지)
export const FADE_S = 1.2;              // 켜고 끌 때 페이드 시간: 갑자기 시작·끊기면 놀란다
export const BUFFER_S = 6;              // 잡음 반복 길이: 짧으면 반복이 귀에 들린다
export const DROP_LOOKAHEAD_S = 1.5;    // 물방울을 미리 예약하는 길이: 백그라운드 탭은 타이머가 1초 간격이 된다
export const DROP_TICK_MS = 500;
export const DROPS_PER_S = 9;           // 빗방울 평균 빈도
export const CHIME_GAIN = 0.12;         // 알림음 크기(부드럽게)
export const NOISE_TYPES = { off: '끔', white: '화이트 노이즈', pink: '핑크 노이즈', rain: '빗소리' };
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

function noiseBuffer(type) {
  const n = Math.floor(ctx.sampleRate * BUFFER_S);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  if (type === 'white') {
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * 0.35;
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

function filter(type, freq) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  return f;
}

// 물방울 하나: 짧게 음이 떨어지는 사인파
function scheduleDrop(out, at) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  const f0 = 900 + Math.random() * 2200;
  const dur = 0.03 + Math.random() * 0.05;
  osc.frequency.setValueAtTime(f0, at);
  osc.frequency.exponentialRampToValueAtTime(f0 * 0.6, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(0.02 + Math.random() * 0.07, at + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(g).connect(out);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

function build(type) {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, ctx.currentTime);
  gain.connect(ctx.destination);
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(type === 'white' ? 'white' : 'pink');
  src.loop = true;
  let timer = 0;
  if (type === 'rain') {
    src.connect(filter('highpass', 350)).connect(filter('lowpass', 5000)).connect(gain);
    let next = ctx.currentTime + 0.1;
    const fill = () => {
      next = Math.max(next, ctx.currentTime);
      while (next < ctx.currentTime + DROP_LOOKAHEAD_S) {
        scheduleDrop(gain, next);
        next += -Math.log(1 - Math.random()) / DROPS_PER_S; // 불규칙한 간격
      }
    };
    fill();
    timer = setInterval(fill, DROP_TICK_MS);
  } else {
    src.connect(gain);
  }
  src.start();
  return {
    type,
    gain,
    stop() {
      ramp(gain, 0, FADE_S);
      clearInterval(timer);
      src.stop(ctx.currentTime + FADE_S + 0.05);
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

// 부드러운 두 음 알림. unlockAudio()를 거치지 않았으면 조용히 넘어간다
export function playChime() {
  if (!ctx) return false;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  [[660, 0], [880, 0.28]].forEach(([freq, delay]) => {
    const at = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(CHIME_GAIN, at + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
    osc.connect(g).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 1);
  });
  return true;
}
