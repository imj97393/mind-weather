// 구름이 개입 화면 (9-3단계): 말풍선, "구름이 개입 끄기" 토글, 처음 한 번 안내, 위험 점수 표시, 개발용 시뮬레이션.
// 집중 모드와 마음 날씨 탭에 같은 내용을 그린다(data- 속성으로 두 곳을 함께 찾는다). 계산은 intervention.js·risk.js.
import { state } from './state.js';
import { RISK_DISCLAIMER, RISK_PART_NAMES, RISK_PARTS, STAGE_NAMES, TONE_NAMES, MAX_BUBBLES_PER_SESSION } from './risk.js';
import {
  onRiskChange, dismissBubble, acceptSuggestion, setInterventionOff, setRiskSim, resetInterventionLimits, getPolicy,
} from './intervention.js';

const NOTICE_KEY = 'mw_intervention_notice'; // 처음 안내를 봤는지('1'만 저장)
const $ = (id) => document.getElementById(id);
const all = (sel) => [...document.querySelectorAll(sel)];
let openDictionary = () => {};
let simCause = 'drowsy';
const shown = {};
const put = (key, value, apply) => { if (shown[key] !== value) { shown[key] = value; apply(value); } };

function noticeSeen() { try { return localStorage.getItem(NOTICE_KEY) === '1'; } catch { return false; } }

function riskLine() {
  const r = state.risk;
  const sim = r.sim ? ` · 시뮬레이션 ${r.sim.score}점 사용 중(실제 신호 아님)` : '';
  const off = state.app.interventionOff ? ' · 구름이 개입 꺼짐(점수만 계산해요)' : '';
  if (r.status === 'ok') return `위험 점수(추정) ${r.score}점 — ${RISK_DISCLAIMER}${sim}${off}`;
  if (r.status === 'hold') return `${r.reason}. 그동안은 구름이가 개입하지 않아요.${sim}${off}`;
  return `카메라가 꺼져 있어 위험 점수는 없어요.${sim}${off}`;
}

function render() {
  const r = state.risk;
  put('line', riskLine(), (t) => all('[data-risk-line]').forEach((el) => { el.textContent = t; }));
  put('off', state.app.interventionOff, (off) => all('[data-iv-off]').forEach((el) => { el.checked = off; }));
  put('notice', !state.app.interventionOff && !noticeSeen(), (show) => all('[data-iv-notice]').forEach((el) => { el.hidden = !show; }));

  const b = r.bubble && !state.app.interventionOff ? r.bubble : null;
  put('bubble', b ? `${b.eventId}|${b.message}` : '', () => {
    all('[data-bubble]').forEach((el) => {
      el.hidden = !b;
      if (!b) return;
      el.dataset.tone = b.tone;
      el.querySelector('[data-bubble-text]').textContent = b.message;
      el.querySelector('[data-bubble-go]').hidden = b.kind !== 'suggest';
    });
  });
  renderDev();
}

function renderDev() {
  if (!$('risk-raw')) return;
  const r = state.risk;
  const p = getPolicy();
  const rows = [
    ['실제 점수', r.status === 'ok' ? `${r.score}점` : r.status === 'hold' ? '판단 보류' : '없음(카메라 꺼짐)'],
    ['얼굴 정보(5분)', typeof r.faceRatio === 'number' ? `${Math.round(r.faceRatio * 100)}%` : '—'],
    ...RISK_PARTS.map((k) => [RISK_PART_NAMES[k], r.parts ? `${r.parts[k].raw} → ${r.parts[k].norm} → ${r.parts[k].points}점` : '—']),
    ['주원인', r.cause ? RISK_PART_NAMES[r.cause] : '—'],
    ['시뮬레이션', r.sim ? `${r.sim.score}점 · ${RISK_PART_NAMES[r.sim.cause]} 주원인` : '꺼짐'],
    ['이번 세션 말풍선', `${p.bubbles}/${MAX_BUBBLES_PER_SESSION}`],
    ['지금 개입 안 하는 이유', r.lastBlock ?? (r.bubble ? `${r.bubble.stage}단계 ${STAGE_NAMES[r.bubble.stage]} 보여 주는 중 (${TONE_NAMES[r.bubble.tone] ?? ''})` : '—')],
  ];
  put('dev', JSON.stringify(rows), () => {
    $('risk-raw').replaceChildren(...rows.flatMap(([k, v]) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      return [dt, dd];
    }));
  });
}

function initDev() {
  $('risk-sim')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-risk-sim]');
    if (!btn) return;
    const v = btn.dataset.riskSim;
    setRiskSim(v === '' ? null : Number(v), simCause);
    all('#risk-sim [data-risk-sim]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn && v !== '')));
    $('risk-sim-status').textContent = v === ''
      ? '시뮬레이션 꺼짐 — 실제 신호 점수로 판단해요.'
      : `위험 점수 ${v}점(${RISK_PART_NAMES[simCause]} 주원인)을 넣었어요. 마음 날씨·집중 모드 탭에서 구름이가 반응해요. 로그에는 "시뮬레이션"으로 따로 남아요.`;
  });
  $('risk-cause')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-risk-cause]');
    if (!btn) return;
    simCause = btn.dataset.riskCause;
    all('#risk-cause [data-risk-cause]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    if (state.risk.sim) setRiskSim(state.risk.sim.score, simCause);
  });
  $('risk-reset')?.addEventListener('click', () => {
    resetInterventionLimits();
    $('risk-sim-status').textContent = '쿨다운·말풍선 횟수·닫기 쉬기를 초기화했어요(시연용).';
  });
}

// opts.openDictionary: 감정 사전 탭을 여는 함수(ui.js openAffectLabel)
export function initRiskView(opts = {}) {
  openDictionary = opts.openDictionary ?? openDictionary;
  all('[data-iv-off]').forEach((el) => el.addEventListener('change', () => setInterventionOff(el.checked)));
  all('[data-iv-notice-ok]').forEach((el) => el.addEventListener('click', () => {
    try { localStorage.setItem(NOTICE_KEY, '1'); } catch { /* 저장이 막히면 이번에만 닫는다 */ }
    all('[data-iv-notice]').forEach((n) => { n.hidden = true; });
    shown.notice = false;
  }));
  all('[data-bubble-close]').forEach((el) => el.addEventListener('click', dismissBubble));
  all('[data-bubble-go]').forEach((el) => el.addEventListener('click', () => { acceptSuggestion(); openDictionary(); }));
  initDev();
  onRiskChange(render);
  render();
}
