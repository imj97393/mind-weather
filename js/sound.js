// 배경 소리와 알림음 (9-2단계). 음원 파일·CDN 없이 Web Audio로 그 자리에서 만든다.
// AudioContext는 사용자가 버튼을 누른 뒤에만 만든다(브라우저 자동재생 정책 + 갑자기 소리가 나지 않게).

/* ==================== 조정용 상수 ==================== */
export const DEFAULT_VOLUME = 20;       // 0~100. 청각 부담이 없게 낮게 시작
export const MAX_GAIN = 0.5;            // 볼륨 100일 때의 최대 증폭(클리핑·큰 소리 방지)
// 소리별 체감 크기 보정(9-2d). 같은 볼륨에서 비슷하게 들리게 K 가중(사람 귀 감도 근사) 크기를 Node 계산으로 맞췄다
export const SOUND_TRIM = { white: 0.4, pink: 0.71, rain: 1.58, library: 2.8 };
export const OUTPUT_CEILING = 0.8;      // 최종 출력의 절대 상한(0~1). 어떤 경우에도 이보다 큰 값은 잘라 낸다
export const LIMITER = { threshold: -6, knee: 0, ratio: 20, attack: 0.003, release: 0.25 }; // 마스터 리미터(DynamicsCompressor)
export const FADE_S = 1.2;              // 켜고 끌 때·소리를 바꿀 때 페이드(크로스페이드) 시간
export const KILL_S = 0.05;             // 빠르게 연속으로 누를 때, 이미 사라지던 소리를 마저 끄는 시간
export const VOLUME_SMOOTH_S = 0.15;    // 볼륨 슬라이더 평활 시간
export const BUFFER_S = 10;             // 잡음 반복 길이: 짧으면 반복이 귀에 들린다
export const SEAM_S = 0.5;              // 반복 이음매를 겹쳐 섞는(크로스페이드) 길이: 클릭 방지
export const LOOKAHEAD_S = 1.5;         // 불규칙한 소리를 미리 예약하는 길이: 백그라운드 탭은 타이머가 1초 간격이 된다
export const SCHEDULE_TICK_MS = 500;
// 빗소리(9-2d): 음높이가 있는 소리(사인파)를 모두 없애고 노이즈 3겹으로만 만든다
export const RAIN_BED_BAND_HZ = [400, 3000];     // 바닥층 "샤아": 핑크 노이즈를 이 대역만 남김
export const RAIN_BED_GAIN = 0.8;
export const RAIN_TEXTURE_HP_HZ = 4000;          // 고역 질감층(빗줄기): 이보다 높은 소리만
export const RAIN_TEXTURE_GAIN_RANGE = [0.02, 0.07]; // 아주 작게, 이 범위를 무작위로 흔든다
export const RAIN_TEXTURE_MOD_HZ = [0.3, 1];     // 흔드는 빠르기
export const RAIN_DROPS_ON = true;               // 방울층이 거슬리면 false
export const DROPS_PER_S_RANGE = [3, 8];         // 방울 빈도(초당). 몇 초마다 바뀐다
export const DROP_CUTOFF_HZ = [150, 600];        // 저역통과 주파수(무작위). 낮아서 "톡"이 아니라 "툭"
export const DROP_LEN_S = [0.06, 0.15];
export const DROP_ATTACK_S = [0.005, 0.015];     // 날카로운 시작(클릭)이 생기지 않게
export const DROP_GAIN_RANGE = [0.3, 0.8];
export const RAIN_THUNDER_ON = true;             // 천둥이 거슬리면 false
export const THUNDER_EVERY_S = [30, 80];         // 천둥 간격
export const THUNDER_FIRST_S = [12, 25];         // 첫 천둥
export const THUNDER_GAIN = 0.075;               // 아주 약하게. 빗소리 보정(×1.58)을 거쳐 실제 약 0.12
// 독서실: 아주 낮은 공기 소리 + 가끔 부드러운 종이 넘김 (9-2c: 딸깍·키보드 제거)
export const LIBRARY_AIR_GAIN = 0.3;             // 공기 소리 크기
export const PAGE_EVERY_S = [20, 60];            // 종이 넘기는 간격
export const PAGE_FIRST_S = [8, 15];             // 첫 종이 소리
export const PAGE_LEN_S = [0.4, 0.8];            // 종이 넘김 길이: 서서히 커졌다 줄어든다
export const PAGE_GAIN = 0.11;                  // 종이 넘김 최대 크기(작게). 독서실 보정(×2.8)을 거쳐 실제 약 0.3
export const PAGE_CENTER_HZ = [1800, 3200];      // 밴드패스 중심 주파수(무작위)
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

const between = ([lo, hi]) => lo + Math.random() * (hi - lo);

// 잡음 원본(길이 n)
function rawNoise(type, n) {
  const d = new Float32Array(n);
  if (type === 'white') {
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * 0.35;
  } else if (type === 'brown') { // 갈색 노이즈: 흰 잡음을 누적 → 낮은 소리 위주
    let last = 0;
    for (let i = 0; i < n; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = last * 3.5;
    }
  } else { // 핑크 노이즈: Paul Kellet의 필터 근사(주파수가 높을수록 작아져 화이트보다 부드럽다)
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
  }
  return d;
}

/* 반복 재생용 버퍼: n보다 x만큼 길게 만든 뒤, 남는 꼬리를 앞부분에 겹쳐 섞는다.
   그러면 버퍼 끝(raw[n−1]) 다음 첫 표본이 raw[n]이 되어 원래 이어지던 소리라 "틱" 소리가 나지 않는다.
   서로 무관한 두 잡음을 섞으므로 크기가 유지되게 cos/sin(같은 에너지) 곡선을 쓴다. */
export function noiseBuffer(ac, type) {
  const n = Math.floor(ac.sampleRate * BUFFER_S);
  const x = Math.floor(ac.sampleRate * SEAM_S);
  const raw = rawNoise(type, n + x);
  const buf = ac.createBuffer(1, n, ac.sampleRate);
  const d = buf.getChannelData(0);
  d.set(raw.subarray(0, n));
  for (let i = 0; i < x; i++) {
    const a = (i / x) * (Math.PI / 2);
    d[i] = raw[i] * Math.sin(a) + raw[n + i] * Math.cos(a);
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
  f.frequency.setValueAtTime(freq[0][1], at);
  for (const [t, hz] of freq.slice(1)) f.frequency.linearRampToValueAtTime(hz, at + t);
  const g = level(ac, 0); // 0에서 시작
  g.gain.setValueAtTime(0, at);
  for (const [t, v] of points) g.gain.linearRampToValueAtTime(v, at + t);
  const end = points[points.length - 1][0];
  src.connect(f).connect(g).connect(out);
  src.start(at, Math.random() * (BUFFER_S - end - 0.1)); // 매번 다른 지점
  src.stop(at + end + 0.02);
}

// 빗방울: 낮게 거른 잡음의 부드러운 "툭". 음높이가 없고(사인파 없음), 공명이 생기지 않게 q를 낮춘다
function raindrop(ac, out, noise, at) {
  const len = between(DROP_LEN_S);
  const attack = between(DROP_ATTACK_S);
  const peak = between(DROP_GAIN_RANGE);
  burst(ac, out, noise, at, {
    type: 'lowpass', freq: [[0, between(DROP_CUTOFF_HZ)]], q: -3,
    points: [[attack, peak], [attack + (len - attack) * 0.35, peak * 0.35], [len, 0]],
  });
}

function thunder(ac, out, brown, at) {
  const rise = between([0.8, 1.8]);
  const len = between([4, 5.5]);
  burst(ac, out, brown, at, {
    type: 'lowpass', freq: [[0, 130], [len, 60]], q: 0.7,
    points: [[rise, THUNDER_GAIN], [rise + 0.5, THUNDER_GAIN * 0.5], [rise + 1.1, THUNDER_GAIN * 0.8], [len, 0.0001]],
  });
}

// 종이 넘김: 밴드패스 잡음이 서서히 커졌다가 서서히 줄어드는 "사—락" 한 번 (0.4~0.8초, 작게)
function pageTurn(ac, out, noise, at) {
  const len = between(PAGE_LEN_S);
  const hz = between(PAGE_CENTER_HZ);
  burst(ac, out, noise, at, {
    freq: [[0, hz * 0.8], [len * 0.5, hz], [len, hz * 0.7]], q: 0.8,
    points: [[len * 0.45, PAGE_GAIN], [len, 0.0001]],
  });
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
   소리별 크기 보정(SOUND_TRIM)을 거쳐 out으로 나간다.
   schedule(until): until(초)까지의 불규칙한 소리를 예약한다. */
export function createSoundscape(ac, type, out) {
  const sources = [];
  const events = [];
  const bus = level(ac, SOUND_TRIM[type] ?? 1);
  bus.connect(out);
  const bed = (bufferType, gain, ...filters) => {
    const src = loopSource(ac, noiseBuffer(ac, bufferType));
    const g = level(ac, gain);
    [...filters, g, bus].reduce((from, to) => from.connect(to), src);
    sources.push(src);
    return g;
  };
  if (type === 'white') bed('white', 1);
  else if (type === 'pink') bed('pink', 1);
  else if (type === 'rain') {
    const [lo, hi] = RAIN_BED_BAND_HZ;
    bed('pink', RAIN_BED_GAIN, filter(ac, 'highpass', lo, -3), filter(ac, 'lowpass', hi, -3)); // 바닥 "샤아"
    const texture = bed('white', between(RAIN_TEXTURE_GAIN_RANGE),
      filter(ac, 'highpass', RAIN_TEXTURE_HP_HZ, -3), filter(ac, 'highpass', RAIN_TEXTURE_HP_HZ, -3));
    // 빗줄기: 크기를 0.3~1Hz로 무작위로 흔든다. 예약한 값을 기억해 두고 거기서 다음 값으로 이어 간다
    let prev = texture.gain.value;
    let span = 0;
    events.push(every(0, () => span, (t) => {
      span = 1 / between(RAIN_TEXTURE_MOD_HZ);
      const next = between(RAIN_TEXTURE_GAIN_RANGE);
      texture.gain.setValueAtTime(prev, t);
      texture.gain.linearRampToValueAtTime(next, t + span);
      prev = next;
    }));
    const soft = noiseBuffer(ac, 'pink');
    if (RAIN_DROPS_ON) {
      let rate = between(DROPS_PER_S_RANGE);
      let rateUntil = 0;
      events.push(every(0.05, () => -Math.log(1 - Math.random()) / rate, (t) => {
        if (t >= rateUntil) { rate = between(DROPS_PER_S_RANGE); rateUntil = t + between([3, 8]); }
        raindrop(ac, bus, soft, t);
      }));
    }
    if (RAIN_THUNDER_ON) {
      const brown = noiseBuffer(ac, 'brown');
      events.push(every(between(THUNDER_FIRST_S), () => between(THUNDER_EVERY_S), (t) => thunder(ac, bus, brown, t)));
    }
  } else if (type === 'library') {
    const noise = noiseBuffer(ac, 'white');
    bed('brown', LIBRARY_AIR_GAIN, filter(ac, 'lowpass', 260), filter(ac, 'lowpass', 500)); // 공기·에어컨 저역
    events.push(every(between(PAGE_FIRST_S), () => between(PAGE_EVERY_S), (t) => pageTurn(ac, bus, noise, t)));
  }
  sources.forEach((s) => s.start());
  return {
    schedule(until) { events.forEach((e) => e(ac.currentTime, until)); },
    stop(at) { sources.forEach((s) => s.stop(at)); },
  };
}

// 종소리 3음(사인파 + 감쇠). kind: 'focus'(집중 끝) | 'break'(휴식 끝). at: 시작 시각(초)
export function scheduleChime(ac, out, kind, at) {
  (CHIME_NOTES[kind] ?? CHIME_NOTES.focus).forEach((freq, i) => {
    const t = at + i * CHIME_NOTE_GAP_S;
    // 기본음 + 아주 약한 배음: 종처럼 들리되 날카롭지 않게
    [[1, CHIME_GAIN, CHIME_DECAY_S], [2, CHIME_GAIN * 0.12, CHIME_DECAY_S * 0.5]].forEach(([mult, peak, decay]) => {
      const osc = ac.createOscillator();
      const g = level(ac, 0);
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

/* ---------- 재생기 ----------
   소리 크기를 바꾸는 곳은 모두 이 규칙을 따른다: cancelScheduledValues → setValueAtTime(지금 값) → linearRamp.
   "지금 값"은 gain.value를 읽지 않고 우리가 예약한 내용으로 계산한다. 막 만든 GainNode의 gain.value는 렌더링 전이라
   기본값 1을 돌려줘서, 그 값에서 내려오면 "크게 튀었다 줄어드는" 소리가 된다(9-2d에서 고친 원인). */
function envelope(param) {
  let from = 0, to = 0, t0 = 0, t1 = 0;
  const valueAt = (t) => (t >= t1 ? to : t <= t0 ? from : from + ((to - from) * (t - t0)) / (t1 - t0));
  return {
    valueAt,
    rampTo(target, now, seconds) {
      const current = valueAt(now);
      param.cancelScheduledValues(now);
      param.setValueAtTime(current, now);
      param.linearRampToValueAtTime(target, now + seconds);
      from = current; to = target; t0 = now; t1 = now + seconds;
    },
  };
}

// 최종 출력 상한: 입력이 상한을 넘으면 그대로 잘라 내는 곡선(WaveShaper)
export function ceilingCurve(limit = OUTPUT_CEILING, size = 2049) {
  const curve = new Float32Array(size);
  for (let i = 0; i < size; i++) curve[i] = Math.max(-limit, Math.min(limit, (i / (size - 1)) * 2 - 1));
  return curve;
}

// DynamicsCompressor는 규격상 자동 보정 증폭(makeup)을 더한다. 조용한 소리가 커지지 않게 그만큼 되돌린다
export function makeupCancelGain({ threshold, ratio } = LIMITER) {
  const fullScaleDb = threshold - threshold / ratio; // 0dBFS 입력이 눌린 뒤의 크기(dB)
  return 10 ** ((fullScaleDb * 0.6) / 20);
}

// 모든 소리(배경음·알림음) → 리미터 → 보정 → 상한 → 스피커
function createMaster(ac) {
  const limiter = ac.createDynamicsCompressor();
  for (const [key, value] of Object.entries(LIMITER)) limiter[key].value = value;
  const shaper = ac.createWaveShaper();
  shaper.curve = ceilingCurve();
  limiter.connect(level(ac, makeupCancelGain())).connect(shaper).connect(ac.destination);
  return limiter;
}

/* 배경 소리 재생기. 소리 나는 것은 "지금 소리 1개 + 사라지는 소리 1개"를 넘지 않는다.
   인자는 Node 테스트에서 가짜 AudioContext·타이머를 넣으려고 받는다. */
export function createPlayer({
  createContext, createScape = createSoundscape,
  setTimer = (f, ms) => setTimeout(f, ms), setLoop = (f, ms) => setInterval(f, ms), clearLoop = (id) => clearInterval(id),
} = {}) {
  let ctx = null;
  let master = null;
  let current = null;  // 지금 소리
  let fading = null;   // 사라지는 중인 이전 소리
  let wanted = 'off';  // 마지막으로 누른 것(resume을 기다리는 동안 바뀔 수 있다)
  let volume = DEFAULT_VOLUME;
  let held = false;    // "탭을 떠나면 끄기"로 잠시 멈춘 상태
  const target = () => (held ? 0 : volumeToGain(volume));

  // 사용자 클릭 안에서 불러야 한다
  function unlock() {
    if (!ctx) {
      ctx = createContext();
      if (!ctx) return null;
      master = createMaster(ctx);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  // suspended면 resume이 끝난 뒤에 실행한다(멈춘 시계에 예약한 페이드가 건너뛰지 않게)
  function whenRunning(fn) {
    if (ctx.state !== 'suspended') return fn();
    ctx.resume().then(fn).catch((err) => console.warn('[소리] 재개 실패:', err));
  }

  function build(type) {
    const gain = level(ctx, 0); // 연결하기 전에 0
    const env = envelope(gain.gain);
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.connect(master);
    const scape = createScape(ctx, type, gain);
    const fill = () => scape.schedule(ctx.currentTime + LOOKAHEAD_S);
    fill();
    return { type, gain, env, scape, loop: setLoop(fill, SCHEDULE_TICK_MS) };
  }

  // 페이드아웃 → stop → disconnect
  function release(voice, seconds) {
    const now = ctx.currentTime;
    voice.env.rampTo(0, now, seconds);
    clearLoop(voice.loop);
    voice.scape.stop(now + seconds + 0.02);
    setTimer(() => {
      voice.gain.disconnect();
      if (fading === voice) fading = null;
    }, (seconds + 0.1) * 1000);
  }

  function apply() {
    if ((current?.type ?? 'off') === wanted) return;
    if (current) {
      if (fading) release(fading, KILL_S); // 겹쳐 쌓이지 않게 더 오래된 것은 바로 끈다
      fading = current;
      current = null;
      release(fading, FADE_S);
    }
    if (wanted === 'off') return;
    current = build(wanted);
    current.env.rampTo(target(), ctx.currentTime, FADE_S);
  }

  return {
    unlock,
    play(type) {
      wanted = type;
      if (type === 'off') { if (ctx) apply(); return true; }
      if (!unlock()) return false;
      held = false;
      whenRunning(apply);
      return true;
    },
    setVolume(v) {
      volume = Math.max(0, Math.min(100, Number(v) || 0));
      if (current && !held) current.env.rampTo(target(), ctx.currentTime, VOLUME_SMOOTH_S);
    },
    hold(on) {
      if (held === on) return;
      held = on;
      if (current) current.env.rampTo(target(), ctx.currentTime, FADE_S);
    },
    // unlock()을 거치지 않았으면 조용히 넘어간다
    chime(kind = 'focus') {
      if (!ctx) return false;
      whenRunning(() => scheduleChime(ctx, master, kind, ctx.currentTime + 0.05));
      return true;
    },
    current: () => current?.type ?? 'off',
    voices: () => ({ current: current?.type ?? null, fading: fading?.type ?? null }),
  };
}

export function isSupported() {
  return typeof window !== 'undefined' && !!(window.AudioContext || window.webkitAudioContext);
}

const player = createPlayer({
  createContext: () => (isSupported() ? new (window.AudioContext || window.webkitAudioContext)() : null),
});
export const unlockAudio = () => player.unlock();
export const playNoise = (type) => player.play(type);
export const setVolume = (v) => player.setVolume(v);
export const holdNoise = (on) => player.hold(on); // 화면을 떠날 때 잠시 조용히(true) / 돌아오면 다시(false)
export const currentNoise = () => player.current();
export const playChime = (kind) => player.chime(kind);
