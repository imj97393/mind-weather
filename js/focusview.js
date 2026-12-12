// 집중 모드 화면 (9-2단계): 포모도로, 집중 상태 칩, 구름이, 배경 소리, 집중 시간 요약.
// state.focus·state.emotion은 읽기만 한다(판정은 focus.js). 요약은 이 탭 메모리에만 있다. localStorage에는 타이머 분 설정만 저장한다.
import { state } from './state.js';
import { FOCUS_NAMES, FOCUS_ICONS } from './focus.js';
import { isDrowsySustained } from './persona.js';
import { recordEvent, EVENT, onJournalClear } from './timeline.js';
import { createCloud, explainExpression, EXPRESSIONS, EXPRESSION_NAMES } from './cloud.js';
import {
  Pomodoro, SessionStats, normalizeSettings, formatClock, formatDuration, summaryLine,
  CYCLES_PER_LONG, LONG_BREAK_MIN,
} from './pomodoro.js';
import { startInterventionSession } from './intervention.js';
import { playNoise, setVolume, holdNoise, playChime, unlockAudio, isSupported, DEFAULT_VOLUME, NOISE_TYPES } from './sound.js';

/* ==================== 설정 상수 ==================== */
const SETTINGS_KEY = 'mw_pomodoro';  // 분 설정만 저장
const TICK_MS = 250;                 // 화면 갱신·요약 표본 간격
const SUMMARY_KEEP = 4;              // 화면에 남기는 집중 시간 요약 수
const RING_LENGTH = 2 * Math.PI * 92; // 원형 진행 표시 둘레(반지름 92)
const PREVIEW_MS = 3000;             // 표정 미리보기를 누르면 이 시간만 보여 주고 실제 표정으로 돌아간다
/* =================================================== */

const PHASE_NAMES = { focus: '집중 시간', short: '짧은 휴식', long: '긴 휴식' };
const $ = (id) => document.getElementById(id);

let timer = null;
let stats = null;          // 지금 집중 시간의 누적(SessionStats)
let summaries = [];        // { round, reason, result }
let lastSampleAt = 0;
let bigCloud = null;
let smallCloud = null;
let preview = null;        // { expression, until } — 화면에서만 쓴다(상태·기록·프롬프트에 넣지 않음)
const shown = {};

function put(key, value, apply) {
  if (shown[key] === value) return;
  shown[key] = value;
  apply(value);
}

function loadSettings() {
  try { return normalizeSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') ?? {}); }
  catch { return normalizeSettings(); }
}
function saveSettings(s) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* 저장이 막혀 있어도 타이머는 동작 */ }
}

/* ---------- 타이머 사건 → 마음 일지, 요약, 알림 ---------- */
function handle(events) {
  let notice = null; // 한꺼번에 여러 구간이 끝났으면(오래 숨었던 탭) 마지막 알림만
  for (const e of events) {
    if (e.type === 'focusStart') {
      stats = new SessionStats();
      lastSampleAt = Date.now();
      startInterventionSession(`pomo-${e.round}-${e.at}`); // 구름이 말풍선 횟수(세션당 4회)·닫기 쉬기를 새로 (9-3)
      recordEvent(EVENT.POMODORO, { action: 'start', round: e.round, minutes: e.minutes });
    } else if (e.type === 'focusEnd') {
      const result = (stats ?? new SessionStats()).result(e.elapsedMs);
      stats = null;
      summaries = [{ round: e.round, reason: e.reason, result }, ...summaries].slice(0, SUMMARY_KEEP);
      recordEvent(EVENT.POMODORO, { action: 'end', round: e.round, reason: e.reason, ...result });
      renderSummaries();
      if (e.reason === 'done') notice = ['집중 시간이 끝났어요. 쉬어 갈 시간이에요.', 'focus'];
    } else if (e.type === 'breakStart') {
      recordEvent(EVENT.POMODORO, { action: 'breakStart', round: e.round, minutes: e.minutes, long: e.long });
    } else if (e.type === 'breakEnd' && e.reason === 'done') {
      notice = ['휴식이 끝났어요. 준비되면 시작을 눌러 주세요.', 'break'];
    }
  }
  if (notice) announce(...notice);
}

// 구간이 끝났을 때: 화면 변화 + (사용자가 켠 경우만) 알림음
function announce(text, kind) {
  $('pomo-banner').textContent = text;
  $('pomo-banner').hidden = false;
  const card = $('pomo-card');
  card.classList.remove('is-done');
  void card.offsetWidth; // 애니메이션 다시 시작
  card.classList.add('is-done');
  if (state.app.mode !== 'focus') $('tab-focus').classList.add('has-alert');
  if ($('pomo-chime').checked) playChime(kind);
}

function act(method) {
  $('pomo-banner').hidden = true;
  if ($('pomo-chime').checked) unlockAudio(); // 클릭 안에서 준비해 두어야 나중에 알림음이 난다
  sample();
  handle(timer[method](Date.now()));
  render();
}

/* ---------- 1. 요약 표본 ---------- */
function sample() {
  const now = Date.now();
  const dt = now - lastSampleAt;
  lastSampleAt = now;
  if (!stats || timer.phase !== 'focus' || timer.status !== 'running') return;
  stats.add(dt, { state: state.focus.state, source: state.focus.source, hidden: document.visibilityState === 'hidden' });
}

function tick() {
  sample();
  handle(timer.tick(Date.now()));
  render();
}

/* ---------- 2. 화면 ---------- */
function render() {
  const now = Date.now();
  const { phase, status } = timer;
  state.app.onBreak = phase !== 'focus' && status !== 'idle'; // 휴식 중에는 구름이가 개입하지 않는다 (intervention.js)
  const clock = formatClock(timer.remainingMs(now));
  put('clock', clock, (t) => { $('pomo-time').textContent = t; });
  put('ring', Math.round(timer.progress(now) * 1000), (p) => {
    $('pomo-ring').style.strokeDashoffset = String(RING_LENGTH * (1 - p / 1000));
  });
  const phaseText = `${PHASE_NAMES[phase]}${status === 'paused' ? ' · 일시정지' : status === 'idle' ? ' · 대기' : ''}`;
  put('phase', phaseText, (t) => { $('pomo-phase').textContent = t; });
  put('phaseKey', phase, (p) => { $('pomo-card').dataset.phase = p; });
  const inCycle = timer.completed % CYCLES_PER_LONG || (phase === 'long' ? CYCLES_PER_LONG : 0);
  put('round', `${inCycle}|${timer.completed}`, () => {
    $('pomo-round').textContent = `이번 묶음 ${inCycle}/${CYCLES_PER_LONG} 마침 · 긴 휴식 ${LONG_BREAK_MIN}분`;
  });
  put('startLabel', status, (s) => {
    $('pomo-start').textContent = s === 'paused' ? '이어서 하기' : '시작';
    $('pomo-start').disabled = s === 'running';
    $('pomo-pause').disabled = s !== 'running';
  });

  renderChip();
  renderCloud(now);
}

// 집중 상태 칩: 카메라가 없으면 "카메라 꺼짐"만 표시하고 나머지 기능은 그대로 쓴다
function renderChip() {
  const f = state.focus;
  const off = !state.app.cameraOn && f.source !== 'sim';
  const name = off ? '카메라 꺼짐' : (FOCUS_NAMES[f.state] ?? FOCUS_NAMES.unknown);
  put('chipName', name, (t) => { $('fm-state').textContent = t; });
  put('chipState', off ? 'unknown' : f.state, (s) => {
    $('fm-chip').dataset.state = s;
    $('fm-icon').textContent = off ? '📷' : (FOCUS_ICONS[s] ?? FOCUS_ICONS.unknown);
  });
  const score = off || f.state === 'unknown' ? null : f.score;
  put('chipScore', score, (n) => {
    $('fm-fill').style.transform = `scaleX(${(n ?? 0) / 100})`;
    $('fm-meter').setAttribute('aria-valuenow', String(n ?? 0));
    $('fm-score').textContent = n === null ? '—' : `${n}점`;
    $('fm-meter').hidden = n === null;
  });
  const conf = f.confusion ?? { active: false, count5m: 0 };
  put('chipConf', off ? 'off' : `${conf.active}|${conf.count5m}`, () => {
    $('fm-confusion').hidden = off || (!conf.active && !conf.count5m);
    $('fm-confusion').textContent = conf.active ? '🤔 혼란 신호 보임' : `🤔 혼란 신호 최근 5분 ${conf.count5m}회`;
  });
  const note = off
    ? '타이머·소리·구름이는 카메라 없이도 쓸 수 있어요.'
    : `추정이에요 · 측정이 아니라 몸의 신호로 짐작한 값${f.source === 'sim' ? ' (시뮬레이션)' : ''}`;
  put('chipNote', note, (t) => { $('fm-note').textContent = t; });
}

function renderCloud(now) {
  const em = state.emotion;
  const f = state.focus;
  // 졸림은 "이어질 때"만 깨우기 (깨우는 친구형 페르소나와 같은 기준)
  const focusState = f.state === 'drowsy' && !isDrowsySustained(f) ? 'focused' : f.state;
  const onBreak = timer.phase !== 'focus' && timer.status !== 'idle';
  const rf = state.risk.face; // 9-3 구름이 개입 표정(1단계 다정한 표정, 졸림이 주원인이면 기지개)
  const real = explainExpression({
    weather: em.weather, focusState, onBreak, isIncongruent: em.isIncongruent,
    weatherMs: em.weatherSince ? now - em.weatherSince : 0,
    riskFace: rf && Date.now() < rf.until && !state.app.interventionOff ? rf : null,
  });
  if (preview && now >= preview.until) preview = null;
  const big = preview ? { expression: preview.expression, reason: '미리보기 3초' } : real;
  bigCloud.set(big.expression);
  smallCloud.set(real.expression); // 마음 날씨 탭의 작은 구름이는 미리보기의 영향을 받지 않는다
  put('why', `지금 표정: ${EXPRESSION_NAMES[big.expression]} (이유: ${big.reason})`, (t) => { $('cloud-why').textContent = t; });
}

function initPreview() {
  $('cloud-preview').replaceChildren(...EXPRESSIONS.map((expression) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cloud-pick';
    const art = document.createElement('span');
    art.setAttribute('aria-hidden', 'true');
    createCloud(art).set(expression);
    const name = document.createElement('span');
    name.textContent = EXPRESSION_NAMES[expression];
    btn.append(art, name);
    btn.addEventListener('click', () => {
      preview = { expression, until: Date.now() + PREVIEW_MS };
      render();
    });
    return btn;
  }));
}

function renderSummaries() {
  $('sum-empty').hidden = summaries.length > 0;
  $('session-list').replaceChildren(...summaries.map(({ round, reason, result: r }) => {
    const li = document.createElement('li');
    const head = document.createElement('b');
    head.textContent = `집중 ${round}회차 · ${formatDuration(r.elapsedMs)}${reason === 'skip' ? ' (건너뜀)' : reason === 'reset' ? ' (초기화)' : ''}`;
    const nums = document.createElement('span');
    const measured = r.focusRatio !== null;
    nums.textContent = measured
      ? `집중 상태 ${r.focusRatio}% · 졸림 ${r.drowsyCount}회 · 자리 비움 ${r.awayCount}회${r.unmeasuredMs >= 1000 ? ` · 측정 안 함 ${formatDuration(r.unmeasuredMs)}` : ''}${r.simulated ? ' · 시뮬레이션' : ''}`
      : '집중 상태·졸림·자리 비움: 측정 안 함';
    const line = document.createElement('small');
    line.textContent = summaryLine(r);
    li.append(head, nums, line);
    return li;
  }));
}

/* ---------- 3. 소리 ---------- */
function applyHold() {
  const away = state.app.mode !== 'focus' || document.visibilityState === 'hidden';
  holdNoise(!$('noise-keep').checked && away);
}

function initSound() {
  const volume = $('noise-volume');
  volume.value = String(DEFAULT_VOLUME);
  $('noise-volume-value').textContent = String(DEFAULT_VOLUME);
  volume.addEventListener('input', () => {
    setVolume(volume.value);
    $('noise-volume-value').textContent = volume.value;
  });
  const press = (type) => {
    document.querySelectorAll('#noise-buttons [data-noise]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.noise === type)));
  };
  $('noise-buttons').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-noise]');
    if (!btn) return;
    const type = btn.dataset.noise;
    let ok = false;
    try { ok = playNoise(type); } catch (err) { console.warn('[소리] 재생 실패:', err); }
    press(ok ? type : 'off');
    $('noise-status').textContent = !ok ? '이 브라우저에서는 소리를 만들 수 없어요.' : type === 'off' ? '소리 꺼짐' : `${NOISE_TYPES[type]} 켜짐`;
    applyHold();
  });
  if (!isSupported()) $('noise-status').textContent = '이 브라우저에서는 소리를 만들 수 없어요.';
  $('noise-keep').addEventListener('change', applyHold);
  $('pomo-chime').addEventListener('change', () => { if ($('pomo-chime').checked) { unlockAudio(); playChime('focus'); } });
  document.querySelectorAll('[data-chime]').forEach((b) => b.addEventListener('click', () => { unlockAudio(); playChime(b.dataset.chime); }));
}

// ui.js의 setMode()가 탭을 바꿀 때 부른다
export function onModeChange(mode) {
  if (!timer) return;
  if (mode === 'focus') $('tab-focus').classList.remove('has-alert');
  applyHold();
}

export function initFocusView() {
  const settings = loadSettings();
  timer = new Pomodoro(settings);
  bigCloud = createCloud($('cloud-big'));
  smallCloud = createCloud($('cloud-small'));
  $('pomo-ring').style.strokeDasharray = String(RING_LENGTH);

  $('pomo-focus-min').value = settings.focusMin;
  $('pomo-break-min').value = settings.breakMin;
  const onSetting = () => {
    const next = normalizeSettings({ focusMin: $('pomo-focus-min').value, breakMin: $('pomo-break-min').value });
    $('pomo-focus-min').value = next.focusMin;
    $('pomo-break-min').value = next.breakMin;
    timer.setSettings(next);
    saveSettings(next);
    render();
  };
  $('pomo-focus-min').addEventListener('change', onSetting);
  $('pomo-break-min').addEventListener('change', onSetting);

  $('pomo-start').addEventListener('click', () => act('start'));
  $('pomo-pause').addEventListener('click', () => act('pause'));
  $('pomo-skip').addEventListener('click', () => act('skip'));
  $('pomo-reset').addEventListener('click', () => act('reset'));
  initSound();
  initPreview();

  // "기록 모두 지우기"·동의 철회 때 요약도 지운다
  onJournalClear(() => { summaries = []; if (stats) stats = new SessionStats(); renderSummaries(); });
  document.addEventListener('visibilitychange', () => { applyHold(); tick(); });
  lastSampleAt = Date.now();
  setInterval(tick, TICK_MS);
  renderSummaries();
  render();
}
