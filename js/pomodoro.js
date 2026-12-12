// 포모도로 타이머와 집중 시간 요약의 계산 (9-2단계). DOM·저장소를 건드리지 않는다(Node 테스트 가능).
// 시간은 전부 Date.now() 같은 "지금 시각(ms)"을 밖에서 받아, 끝나는 시각(endAt)과의 차이로 계산한다.
// 그래서 브라우저 탭이 백그라운드라 타이머 호출이 늦어져도 남은 시간이 어긋나지 않는다.

/* ==================== 조정용 상수 ==================== */
export const FOCUS_MIN_DEFAULT = 25;   // 집중 25분: 포모도로 기법의 기본값
export const FOCUS_MIN_RANGE = [15, 50]; // 사용자가 바꿀 수 있는 범위(분)
export const BREAK_MIN_DEFAULT = 5;    // 짧은 휴식 5분: 포모도로 기본값
export const BREAK_MIN_RANGE = [3, 15];
export const LONG_BREAK_MIN = 15;      // 긴 휴식 15분
export const CYCLES_PER_LONG = 4;      // 집중 4회마다 긴 휴식
export const SAMPLE_MAX_GAP_MS = 1500; // 요약 표본 간격이 이보다 길면(탭이 숨어 타이머가 느려짐 등) 그 시간은 "측정 안 함"
/* ===================================================== */

export function clampMinutes(value, [lo, hi], fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || value === '' || value === null) return fallback;
  return Math.min(hi, Math.max(lo, n));
}

export function normalizeSettings(s = {}) {
  return {
    focusMin: clampMinutes(s.focusMin, FOCUS_MIN_RANGE, FOCUS_MIN_DEFAULT),
    breakMin: clampMinutes(s.breakMin, BREAK_MIN_RANGE, BREAK_MIN_DEFAULT),
  };
}

export function formatClock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/* ---------- 타이머 ----------
   phase: focus | short | long, status: idle | running | paused
   집중이 끝나면 휴식은 자동 시작, 휴식이 끝나면 다음 집중은 사용자가 시작 버튼을 누른다(자리에 없는데 시간이 가지 않게).
   모든 조작 함수는 일어난 사건 목록을 돌려준다: focusStart | focusEnd | breakStart | breakEnd */
export class Pomodoro {
  constructor(settings) {
    this.settings = normalizeSettings(settings);
    this.phase = 'focus';
    this.status = 'idle';
    this.completed = 0;   // 끝까지 갔거나 시작한 뒤 건너뛴 집중 횟수 (초기화하면 0)
    this.endAt = 0;
    this.leftMs = this.phaseMs('focus');
    this.totalMs = this.leftMs;
  }

  phaseMs(phase) {
    const min = phase === 'focus' ? this.settings.focusMin : phase === 'short' ? this.settings.breakMin : LONG_BREAK_MIN;
    return min * 60000;
  }

  // 지금 몇 번째 집중인지 (1부터). 휴식 중에는 방금 끝난 집중 번호
  get round() { return this.phase === 'focus' ? this.completed + 1 : this.completed; }

  // 설정 변경: 시작 전이면 바로 반영, 진행·일시정지 중이면 다음 구간부터
  setSettings(settings) {
    this.settings = normalizeSettings(settings);
    if (this.status === 'idle') { this.totalMs = this.phaseMs(this.phase); this.leftMs = this.totalMs; }
  }

  remainingMs(now) { return this.status === 'running' ? Math.max(0, this.endAt - now) : this.leftMs; }
  progress(now) { return this.totalMs ? 1 - this.remainingMs(now) / this.totalMs : 0; }

  _startEvent(at) {
    const minutes = this.totalMs / 60000;
    return this.phase === 'focus'
      ? { type: 'focusStart', at, round: this.round, minutes }
      : { type: 'breakStart', at, round: this.round, minutes, long: this.phase === 'long' };
  }

  _run(now) {
    this.status = 'running';
    this.endAt = now + this.leftMs;
  }

  _load(phase) {
    this.phase = phase;
    this.status = 'idle';
    this.totalMs = this.phaseMs(phase);
    this.leftMs = this.totalMs;
  }

  start(now) {
    if (this.status === 'running') return [];
    if (this.status === 'paused') { this._run(now); return []; }
    this._load(this.phase);
    this._run(now);
    return [this._startEvent(now)];
  }

  pause(now) {
    if (this.status !== 'running') return [];
    const events = this.tick(now);
    if (this.status === 'running') {
      this.leftMs = this.remainingMs(now);
      this.status = 'paused';
    }
    return events;
  }

  // 구간을 끝낸다. at = 끝난 시각
  _finish(at, reason) {
    const events = [];
    const elapsedMs = this.totalMs - (this.status === 'running' ? Math.max(0, this.endAt - at) : this.leftMs);
    if (this.phase === 'focus') {
      const started = this.status !== 'idle';
      if (started) { // 시작하지 않은 집중을 건너뛴 것은 횟수에 넣지 않는다
        this.completed += 1;
        events.push({ type: 'focusEnd', at, round: this.completed, reason, elapsedMs });
      }
      this._load(started && this.completed % CYCLES_PER_LONG === 0 ? 'long' : 'short');
      if (started) { // 휴식 자동 시작
        this._run(at);
        events.push(this._startEvent(at));
      }
    } else {
      if (this.status !== 'idle') events.push({ type: 'breakEnd', at, round: this.completed, reason, long: this.phase === 'long' });
      this._load('focus');
    }
    return events;
  }

  tick(now) {
    const events = [];
    // 오래 숨어 있었다면 집중 → 휴식까지 한 번에 지나갈 수 있다. 휴식 시작 시각은 "집중이 끝난 시각"
    while (this.status === 'running' && now >= this.endAt) events.push(...this._finish(this.endAt, 'done'));
    return events;
  }

  skip(now) {
    const events = this.tick(now);
    if (events.length) return events; // 방금 저절로 끝났으면 한 번 더 넘기지 않는다
    return this._finish(now, 'skip');
  }

  reset(now) {
    const events = this.tick(now);
    if (this.phase === 'focus' && this.status !== 'idle') {
      const elapsedMs = this.totalMs - this.remainingMs(now);
      events.push({ type: 'focusEnd', at: now, round: this.round, reason: 'reset', elapsedMs });
    }
    this.completed = 0;
    this._load('focus');
    return events;
  }
}

/* ---------- 집중 시간 요약 ----------
   state.focus를 주기적으로 읽어 누적한다(판정은 바꾸지 않는다). 카메라가 꺼졌거나 판정이 없던 시간은 "측정 안 함". */
export class SessionStats {
  constructor() {
    this.measuredMs = 0;
    this.focusedMs = 0;
    this.drowsyCount = 0;
    this.awayCount = 0;
    this.prev = null;
    this.simulated = false;
  }

  // dtMs: 직전 표본 뒤 흐른 시간, sample: { state, source, hidden }
  add(dtMs, { state, source, hidden = false } = {}) {
    const measurable = (source === 'camera' && !hidden) || source === 'sim';
    if (!measurable || !state || state === 'unknown' || !(dtMs > 0) || dtMs > SAMPLE_MAX_GAP_MS) return;
    if (source === 'sim') this.simulated = true;
    this.measuredMs += dtMs;
    if (state === 'focused') this.focusedMs += dtMs;
    if (state === 'drowsy' && this.prev !== 'drowsy') this.drowsyCount += 1;
    if (state === 'away' && this.prev !== 'away') this.awayCount += 1;
    this.prev = state;
  }

  // elapsedMs: 이번 집중 시간의 실제 길이(일시정지 제외)
  result(elapsedMs) {
    const measuredMs = Math.min(this.measuredMs, elapsedMs);
    return {
      elapsedMs,
      measuredMs,
      unmeasuredMs: Math.max(0, elapsedMs - measuredMs),
      focusRatio: this.measuredMs > 0 ? Math.round((this.focusedMs / this.measuredMs) * 100) : null,
      drowsyCount: this.drowsyCount,
      awayCount: this.awayCount,
      simulated: this.simulated,
    };
  }
}

export function formatDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  return m ? `${m}분${s % 60 ? ` ${s % 60}초` : ''}` : `${s}초`;
}

// 평가 문구 없이 숫자와 담담한 한 줄만
export function summaryLine(r) {
  if (r.focusRatio === null) return `이번 집중 시간 ${formatDuration(r.elapsedMs)}은 측정 안 함이에요.`;
  return `카메라로 본 ${formatDuration(r.measuredMs)} 가운데 집중 상태는 ${r.focusRatio}%였어요.`;
}
