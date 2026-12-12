// 9-3단계: 위험 점수와 단계별 개입 규칙 (인공 숫자 신호. 실제 얼굴·카메라 시험이 아니다)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRisk, stageOf, InterventionPolicy, pickMessage, MESSAGES, FORBIDDEN_WORDS, RISK_WEIGHTS,
  RISK_WINDOW_S, MIN_FACE_RATIO, V_DROP_FULL, STAGE_COOLDOWN_MS, MAX_BUBBLES_PER_SESSION, DISMISS_SNOOZE_MS,
  TONE_OF_CAUSE, faceForIntervention,
} from '../js/risk.js';
import { explainExpression } from '../js/cloud.js';

// 5분(300줄) 로그를 만든다. faceSec: 얼굴이 있는 초 수(앞에서부터), v(t), focus(t)
function rows({ faceSec = 300, v = () => 0.2, focus = () => 'focused' } = {}) {
  const out = [];
  for (let t = 1; t <= RISK_WINDOW_S; t++) {
    const has = t > RISK_WINDOW_S - faceSec;
    out.push({ t, valence: has ? v(t) : null, focusState: has ? focus(t) : 'unknown' });
  }
  return out;
}
const base = { nowT: RISK_WINDOW_S, cameraOn: true };
const MIN = 60 * 1000;

/* ---------- 점수 ---------- */
test('가중치 합은 1, 신호가 없으면 0점', () => {
  assert.equal(Math.round(Object.values(RISK_WEIGHTS).reduce((a, b) => a + b, 0) * 1000), 1000);
  const r = computeRisk({ ...base, rows: rows() });
  assert.equal(r.status, 'ok');
  assert.equal(r.score, 0);
  assert.equal(r.cause, null);
});

test('모든 항목이 가득 차면 100점, 넘쳐도 100을 넘지 않음', () => {
  const r = computeRisk({
    ...base,
    rows: rows({ v: (t) => (t <= 60 ? 0.6 : -0.6), focus: () => 'drowsy' }),
    awayCount: 9, confusionCount: 9, incongruenceCount: 9,
  });
  assert.equal(r.score, 100);
  for (const p of Object.values(r.parts)) assert.ok(p.norm <= 1);
});

test('항목별 점수 = 100 × 가중치 × 정규화 (경계값)', () => {
  // V 하락이 정확히 V_DROP_FULL → 30점
  const vOnly = computeRisk({ ...base, rows: rows({ v: (t) => (t <= 60 ? 0.3 : 0.3 - V_DROP_FULL) }) });
  assert.equal(vOnly.score, 30);
  assert.equal(vOnly.cause, 'vDrop');
  // V가 오르면 하락 0
  assert.equal(computeRisk({ ...base, rows: rows({ v: (t) => (t <= 60 ? -0.5 : 0.5) }) }).score, 0);
  // 졸림 50% → 25점
  assert.equal(computeRisk({ ...base, rows: rows({ focus: (t) => (t % 2 ? 'drowsy' : 'focused') }) }).score, 25);
  // 자리 비움 3회 → 15점, 혼란 3회 → 15점, 불일치 2회 → 15점
  assert.equal(computeRisk({ ...base, rows: rows(), awayCount: 3 }).score, 15);
  assert.equal(computeRisk({ ...base, rows: rows(), confusionCount: 3 }).score, 15);
  assert.equal(computeRisk({ ...base, rows: rows(), incongruenceCount: 2 }).score, 15);
  // 졸림 + 혼란: 주원인은 점수가 큰 졸림
  assert.equal(computeRisk({ ...base, rows: rows({ focus: () => 'drowsy' }), confusionCount: 1 }).cause, 'drowsy');
});

test('얼굴 정보 60% 미만이면 판단 보류, 60%면 계산', () => {
  const need = Math.round(RISK_WINDOW_S * MIN_FACE_RATIO); // 180초
  const hold = computeRisk({ ...base, rows: rows({ faceSec: need - 1 }), awayCount: 3 });
  assert.equal(hold.status, 'hold');
  assert.equal(hold.score, null);
  assert.match(hold.reason, /판단 보류/);
  const ok = computeRisk({ ...base, rows: rows({ faceSec: need }), awayCount: 3 });
  assert.equal(ok.status, 'ok');
  assert.equal(ok.score, 15);
  assert.equal(computeRisk({ ...base, rows: [] }).status, 'hold'); // 기록이 없을 때도 보류
});

test('카메라가 꺼져 있으면 점수 없음', () => {
  const r = computeRisk({ ...base, cameraOn: false, rows: rows(), awayCount: 3 });
  assert.equal(r.status, 'off');
  assert.equal(r.score, null);
});

test('단계 경계: 29/30, 49/50, 69/70', () => {
  assert.deepEqual([0, 29, 30, 49, 50, 69, 70, 100, null].map(stageOf), [0, 0, 1, 1, 2, 2, 3, 3, 0]);
});

/* ---------- 개입 정책 ---------- */
const ok = (score, extra = {}) => ({ status: 'ok', score, cause: 'drowsy', rng: () => 0, ...extra });

test('30 → 표정만(말 없음), 50 → 응원 말풍선, 70 → 감정 사전 제안', () => {
  const p = new InterventionPolicy();
  const d1 = p.decide({ now: 0, ...ok(35) });
  assert.equal(d1.kind, 'face');
  assert.equal(d1.message, null);
  const d2 = p.decide({ now: 1000, ...ok(55) });
  assert.equal(d2.kind, 'bubble');
  assert.ok(d2.message);
  const d3 = p.decide({ now: 2000, ...ok(75) });
  assert.equal(d3.kind, 'suggest');
  assert.match(d3.message, /감정 사전에서 지금 마음에 이름 붙여 볼래요\?/);
});

test('쿨다운 5분: 같은 단계는 4분 59초 뒤 안 되고 5분 뒤 됨, 높은 단계 직후 낮은 단계도 쉼', () => {
  const p = new InterventionPolicy();
  assert.ok(p.decide({ now: 0, ...ok(55) }));
  assert.equal(p.decide({ now: STAGE_COOLDOWN_MS - 1000, ...ok(55) }), null);
  assert.match(p.lastBlock, /쿨다운/);
  assert.equal(p.decide({ now: STAGE_COOLDOWN_MS - 1000, ...ok(35) }), null); // 2단계 직후라 1단계 표정도 쉼
  assert.equal(p.decide({ now: STAGE_COOLDOWN_MS, ...ok(55) }).stage, 2);
});

test('세션당 말풍선 최대 횟수, 다 쓰면 표정만, 새 세션이면 다시', () => {
  const p = new InterventionPolicy();
  let t = 0;
  for (let i = 0; i < MAX_BUBBLES_PER_SESSION; i++) {
    assert.equal(p.decide({ now: t, ...ok(55) }).kind, 'bubble');
    t += STAGE_COOLDOWN_MS;
  }
  const after = p.decide({ now: t, ...ok(55) });
  assert.equal(after.kind, 'face'); // 말풍선은 막히고 1단계 표정으로 내려감
  t += STAGE_COOLDOWN_MS;
  p.startSession('next');
  assert.equal(p.decide({ now: t, ...ok(55) }).kind, 'bubble');
});

test('말풍선을 닫으면 그 세션에서 같은 단계 15분 쉬기', () => {
  const p = new InterventionPolicy();
  const d = p.decide({ now: 0, ...ok(55) });
  p.dismiss(d.stage, 1000);
  const t = STAGE_COOLDOWN_MS + 1000; // 쿨다운은 지났지만 닫기 쉬기 중
  const again = p.decide({ now: t, ...ok(55) });
  assert.equal(again.kind, 'face');
  assert.equal(p.decide({ now: 1000 + DISMISS_SNOOZE_MS, ...ok(55) }).kind, 'bubble');
});

test('끄기·휴식·판단 보류·점수 없음·보이지 않는 탭에서는 개입 없음', () => {
  const cases = [
    [{ enabled: false }, /꺼짐/],
    [{ onBreak: true }, /휴식/],
    [{ status: 'hold', score: null }, /보류/],
    [{ status: 'off', score: null }, /점수 없음/],
    [{ visible: false }, /보이지 않는/],
  ];
  for (const [extra, why] of cases) {
    const p = new InterventionPolicy();
    assert.equal(p.decide({ now: 0, ...ok(80), ...extra }), null);
    assert.match(p.lastBlock, why);
  }
  // 끄기는 점수 계산과 무관: 같은 입력의 점수는 그대로 나온다
  assert.equal(computeRisk({ ...base, rows: rows(), awayCount: 3 }).score, 15);
});

test('감정 사전 3분 쿨다운 중이면 3단계 대신 2단계, 자리 비움 중이면 말풍선 대신 표정', () => {
  const p = new InterventionPolicy();
  assert.equal(p.decide({ now: 0, ...ok(80), labelCooldownOk: false }).stage, 2);
  const q = new InterventionPolicy();
  assert.equal(q.decide({ now: 0, ...ok(80), present: false }).kind, 'face');
});

test('주원인에 따라 말투: 졸림 → 깨우는 톤(기지개 표정), 자리 비움·혼란 → 안내 톤', () => {
  assert.equal(TONE_OF_CAUSE.drowsy, 'wake');
  assert.equal(TONE_OF_CAUSE.away, 'guide');
  assert.equal(TONE_OF_CAUSE.confusion, 'guide');
  const p = new InterventionPolicy();
  const d = p.decide({ now: 0, ...ok(55, { cause: 'confusion' }) });
  assert.equal(d.tone, 'guide');
  assert.ok(MESSAGES.guide.includes(d.message));
  assert.equal(faceForIntervention({ stage: 2, tone: 'wake' }), 'wake');
  assert.equal(faceForIntervention({ stage: 1, tone: 'wake' }), 'concern'); // 1단계는 늘 다정한 표정
  assert.equal(faceForIntervention({ stage: 2, tone: 'guide' }), 'concern');
});

/* ---------- 문구 ---------- */
test('문구 풀 6개 이상, 존댓말, 질문 최대 1개, 판단·진단 표현 없음', () => {
  for (const tone of ['wake', 'guide', 'warm']) assert.ok(MESSAGES[tone].length >= 6, tone);
  for (const [pool, list] of Object.entries(MESSAGES)) {
    for (const m of list) {
      assert.ok((m.match(/\?/g) ?? []).length <= 1, `질문 2개 이상: ${m}`);
      assert.match(m, /(요|요\?|요\.)$/, `존댓말 끝맺음: ${m}`);
      for (const w of FORBIDDEN_WORDS) assert.ok(!m.includes(w), `금지 표현 "${w}": ${m} (${pool})`);
      assert.ok(!/109|상담|병원/.test(m), `위기 안내와 섞지 않음: ${m}`);
    }
  }
});

test('같은 문구 연속 금지 (1000번 고르기 + 정책 연속 말풍선)', () => {
  let last = null;
  for (let i = 0; i < 1000; i++) {
    const m = pickMessage('wake', last);
    assert.notEqual(m, last);
    last = m;
  }
  // rng가 늘 0이어도(가장 나쁜 경우) 정책이 연달아 같은 문구를 쓰지 않는다
  const p = new InterventionPolicy();
  let prev = null;
  for (let i = 0; i < MAX_BUBBLES_PER_SESSION; i++) {
    const d = p.decide({ now: i * STAGE_COOLDOWN_MS, ...ok(55) });
    assert.notEqual(d.message, prev);
    prev = d.message;
  }
});

/* ---------- 구름이 표정 우선순위 ---------- */
test('표정: 휴식 > 졸림 > 구름이 개입 > 불일치 > 날씨', () => {
  const rf = { expression: 'concern', stage: 1 };
  assert.equal(explainExpression({ onBreak: true, riskFace: rf }).expression, 'rest');
  assert.equal(explainExpression({ focusState: 'drowsy', riskFace: rf }).expression, 'wake');
  const e = explainExpression({ weather: 'sunny', isIncongruent: true, riskFace: rf });
  assert.equal(e.expression, 'concern');
  assert.match(e.reason, /구름이 개입 1단계/);
  assert.equal(explainExpression({ weather: 'sunny', riskFace: null }).expression, 'cheer');
});
