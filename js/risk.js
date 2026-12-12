// 포기 위험 점수와 단계별 개입 규칙 (PLAN 3.3.1, 수업 에듀테크 사례 Q34) — 9-3단계
// 이 파일은 DOM·저장소·시계를 건드리지 않는 순수 함수와 작은 클래스만 둔다(Node 테스트 가능).
//
// 점수의 뜻: 진단이 아니다. "지금 조금 힘들어 보이는 정도"를 최근 5분의 숫자 신호로 짐작한 값이다.
//   건강·정신 상태를 판정하지 않고, 위기 안내(109)와도 섞지 않는다(위기 안내는 crisis.js가 글로만 판단).
// 구름이는 "감시하는 도구"가 아니라 "옆자리 공부 친구": 개입은 표정 → 짧은 응원 → 감정 사전 제안 순으로 작게,
//   쿨다운·횟수 제한·닫으면 쉬기를 두고, 사용자가 언제든 끌 수 있다.

/* ==================== 조정용 상수 (AI 초안, 사용자 검토 필요 — notes/ai_usage.md 9-3 표) ==================== */
export const RISK_WINDOW_S = 300;           // 최근 5분 신호로 계산(PLAN 3.3.1 "최근 5분 기준")
export const MIN_FACE_RATIO = 0.6;          // 5분 중 얼굴(표정 V)이 있는 시간이 60% 미만이면 "판단 보류": 자료가 적으면 한두 순간이 점수를 크게 흔든다
// 가중치(합 1): V 하락이 가장 크다 — 기분이 가라앉는 흐름이 포기와 가장 직접 이어진다고 보았다.
//   졸림은 공부를 이어 가기 어려운 몸 신호라 다음. 자리 비움·혼란·불일치는 각각 단독으로는 애매해 같게 낮춘다.
export const RISK_WEIGHTS = { vDrop: 0.30, drowsy: 0.25, away: 0.15, confusion: 0.15, incongruence: 0.15 };
// 정규화 기준: 이 값이면 그 항목이 가득(1) 찬다. 넘으면 1로 자른다.
export const V_DROP_FULL = 0.4;             // 처음 1분 평균 V보다 마지막 1분 평균 V가 0.4 내려가면 1 (V 범위 −1~1의 1/5 — 햇살 → 안개 정도의 변화)
export const V_EDGE_S = 60;                 // "5분 전"과 "지금"을 각각 1분 평균으로 비교(한 순간의 잡음을 줄인다)
export const V_EDGE_MIN_SAMPLES = 10;       // 그 1분 안에 표정 V가 10초 미만이면 V 하락은 0으로 둔다
export const DROWSY_FULL = 0.5;             // 얼굴이 보인 시간 중 졸림이 50%면 1 (5분 중 2분 반 졸림이면 충분히 큰 신호)
export const AWAY_FULL = 3;                 // 5분에 자리 비움 3번이면 1 (한 번은 물 마시기·화장실일 수 있다)
export const CONFUSION_FULL = 3;            // 5분에 혼란 신호 3번이면 1 (혼란 신호는 이해도가 아니라 표정 신호일 뿐이라 한 번은 약하게)
export const INCONGRUENCE_FULL = 2;         // 5분에 말·표정 불일치 2번이면 1 (대화는 자주 하지 않으므로 낮게)
// 단계 문턱(PLAN 3.3.1): 30 표정 / 50 말풍선 응원 / 70 감정 사전 제안
export const STAGE_THRESHOLDS = [30, 50, 70];
// 개입 빈도 제한
export const STAGE_COOLDOWN_MS = 5 * 60 * 1000;   // 같은 단계(또는 더 높은 단계)를 한 번 하면 5분은 다시 하지 않는다
export const MAX_BUBBLES_PER_SESSION = 4;         // 집중 세션(뽀모도로 1회)당 말풍선 최대 4번 — 25분에 4번이면 6분에 한 번 꼴
export const DISMISS_SNOOZE_MS = 15 * 60 * 1000;  // 말풍선을 닫으면 그 세션에서 같은 단계를 15분 쉰다
export const FACE_SHOW_MS = 60 * 1000;            // 1단계 다정한 표정을 유지하는 시간
export const BUBBLE_SHOW_MS = 30 * 1000;          // 말풍선을 보여 주는 시간(지나면 저절로 접힘 — 닫기로 세지 않음)
/* ================================================================================================= */

export const RISK_PARTS = ['vDrop', 'drowsy', 'away', 'confusion', 'incongruence'];
export const RISK_PART_NAMES = { vDrop: '쾌(V) 하락', drowsy: '졸림', away: '자리 비움', confusion: '혼란 신호', incongruence: '말·표정 불일치' };
export const STAGE_NAMES = { 1: '다정한 표정', 2: '응원 한마디', 3: '감정 사전 제안' };
// 주원인 → 말투. 졸림은 깨우는 톤, 자리 비움·혼란은 부드러운 안내 톤, V 하락·불일치는 다정한 응원 톤(AI가 정함)
export const TONE_OF_CAUSE = { drowsy: 'wake', away: 'guide', confusion: 'guide', vDrop: 'warm', incongruence: 'warm' };
export const TONE_NAMES = { wake: '깨우는 톤', guide: '부드러운 안내 톤', warm: '다정한 응원 톤' };
export const RISK_DISCLAIMER = '지금 조금 힘들어 보이는 정도를 숫자로 짐작한 값이에요. 진단이 아니에요.';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/* ---------- 1. 점수 ----------
   rows: 1초 로그 줄 [{ t(초), valence(null이면 얼굴 없음), focusState }] — 데모·시뮬레이션 줄은 부르는 쪽에서 뺀다
   nowT: 지금 경과 초(마지막 줄의 t). counts: 최근 5분 자리 비움·혼란 신호·불일치 횟수
   반환: { status: 'ok'|'hold'|'off', score(0~100|null), faceRatio, parts{항목: {raw, norm, points}}, cause, reason } */
export function computeRisk({ rows = [], nowT = 0, cameraOn = true, awayCount = 0, confusionCount = 0, incongruenceCount = 0 } = {}) {
  if (!cameraOn) return { status: 'off', score: null, faceRatio: null, parts: null, cause: null, reason: '카메라 꺼짐 — 점수 없음' };
  const from = nowT - RISK_WINDOW_S;
  const win = rows.filter((r) => r.t > from && r.t <= nowT);
  const face = win.filter((r) => typeof r.valence === 'number');
  const faceRatio = face.length / RISK_WINDOW_S;
  if (faceRatio < MIN_FACE_RATIO) {
    return {
      status: 'hold', score: null, faceRatio, parts: null, cause: null,
      reason: `판단 보류 — 최근 5분 얼굴 정보 ${Math.round(faceRatio * 100)}% (${Math.round(MIN_FACE_RATIO * 100)}% 필요)`,
    };
  }
  const early = face.filter((r) => r.t <= from + V_EDGE_S).map((r) => r.valence);
  const late = face.filter((r) => r.t > nowT - V_EDGE_S).map((r) => r.valence);
  const vDrop = early.length >= V_EDGE_MIN_SAMPLES && late.length >= V_EDGE_MIN_SAMPLES ? Math.max(0, mean(early) - mean(late)) : 0;
  const known = face.filter((r) => r.focusState && r.focusState !== 'unknown');
  const drowsy = known.length ? known.filter((r) => r.focusState === 'drowsy').length / known.length : 0;
  const raw = { vDrop, drowsy, away: awayCount, confusion: confusionCount, incongruence: incongruenceCount };
  const full = { vDrop: V_DROP_FULL, drowsy: DROWSY_FULL, away: AWAY_FULL, confusion: CONFUSION_FULL, incongruence: INCONGRUENCE_FULL };
  const parts = {};
  let total = 0;
  let cause = null;
  for (const k of RISK_PARTS) {
    const norm = clamp01((raw[k] || 0) / full[k]);
    const points = 100 * RISK_WEIGHTS[k] * norm;
    parts[k] = { raw: Math.round((raw[k] || 0) * 100) / 100, norm: Math.round(norm * 100) / 100, points: Math.round(points * 10) / 10 };
    total += points;
    if (points > 0 && (!cause || points > parts[cause].points)) cause = k;
  }
  const score = Math.round(Math.min(100, total));
  return { status: 'ok', score, faceRatio, parts, cause, reason: `최근 5분 얼굴 정보 ${Math.round(faceRatio * 100)}%` };
}

export function stageOf(score) {
  if (typeof score !== 'number') return 0;
  let s = 0;
  STAGE_THRESHOLDS.forEach((th, i) => { if (score >= th) s = i + 1; });
  return s;
}

/* ---------- 2. 문구 ----------
   규칙: 존댓말, 판단·평가·진단 표현 없음("~해 보여요", "상태가", "문제" 등 쓰지 않음), 질문은 최대 1개, 짧게.
   같은 문구는 연속으로 쓰지 않는다. */
export const MESSAGES = {
  wake: [
    '기지개 한 번 쭉 켜고 갈까요?',
    '물 한 모금 마시고 오면 개운해질 거예요.',
    '잠깐 일어나서 어깨를 크게 돌려 봐요.',
    '창밖을 10초만 바라보고 와도 눈이 쉬어요.',
    '자세를 한 번 바꿔 보는 건 어때요?',
    '1분만 눈을 감고 쉬어 가도 괜찮아요.',
  ],
  guide: [
    '천천히 다시 시작해도 괜찮아요.',
    '어려운 부분은 한 줄씩 나눠 봐도 좋아요.',
    '막히는 곳은 표시만 해 두고 다음으로 넘어가도 괜찮아요.',
    '지금 할 일을 아주 작게 하나만 정해 볼까요?',
    '쉬어 가도 괜찮아요. 저는 여기 있을게요.',
    '속도보다 이어 가는 게 더 중요해요.',
  ],
  warm: [
    '쉬어 가도 괜찮아요.',
    '여기까지 온 것만으로도 충분히 애쓰고 있어요.',
    '숨 한 번 길게 내쉬고 가요.',
    '오늘은 조금 천천히 가도 괜찮아요.',
    '저는 옆에서 같이 있을게요. 천천히 해요.',
    '어깨 힘을 잠깐 빼 볼까요?',
  ],
  suggest: [ // 3단계: 감정 사전 제안(버튼과 함께)
    '감정 사전에서 지금 마음에 이름 붙여 볼래요?',
    '잠깐 멈추고, 감정 사전에서 지금 마음에 이름 붙여 볼래요?',
    '천천히 해도 괜찮아요. 감정 사전에서 지금 마음에 이름 붙여 볼래요?',
  ],
};
// 문구 검사에 쓰는 금지 표현(판단·평가·진단). tests/risk.test.mjs가 모든 문구를 검사한다
export const FORBIDDEN_WORDS = ['진단', '우울', '증상', '장애', '문제', '위험', '상태가', '보여요', '같아요', '잘못', '왜 ', '해야', '집중 안'];

export function pickMessage(pool, last = null, rng = Math.random) {
  const list = MESSAGES[pool] ?? MESSAGES.warm;
  const choices = list.length > 1 ? list.filter((m) => m !== last) : list;
  return choices[Math.floor(rng() * choices.length) % choices.length];
}

/* ---------- 3. 개입 정책 ----------
   decide()는 지금 개입할지 정하고, 하기로 했으면 기록(쿨다운·횟수)까지 한다. 개입하지 않으면 null, 이유는 lastBlock.
   kind: 'face'(1단계, 말 없음) | 'bubble'(2단계) | 'suggest'(3단계, 감정 사전 버튼) */
export class InterventionPolicy {
  constructor() {
    this.lastAt = { 1: -Infinity, 2: -Infinity, 3: -Infinity };
    this.lastMessage = null;
    this.startSession('free');
  }

  // 집중 세션이 바뀌면 말풍선 횟수와 "닫기 쉬기"를 새로 시작한다(쿨다운은 시간 기준이라 그대로)
  startSession(id) {
    this.sessionId = id;
    this.bubbles = 0;
    this.snoozedUntil = { 2: -Infinity, 3: -Infinity };
  }

  dismiss(stage, now) {
    if (stage >= 2) this.snoozedUntil[stage] = now + DISMISS_SNOOZE_MS;
  }

  // 지금 stage를 쿨다운이 막는가: 같은 단계나 더 높은 단계를 5분 안에 했으면 막는다(높은 단계 직후 낮은 단계가 또 뜨지 않게)
  cooling(stage, now) {
    for (let k = stage; k <= 3; k++) if (now - this.lastAt[k] < STAGE_COOLDOWN_MS) return true;
    return false;
  }

  /* input: { now, status, score, cause, enabled, onBreak, visible, present, labelCooldownOk, rng } */
  decide({ now, status, score, cause = null, enabled = true, onBreak = false, visible = true, present = true, labelCooldownOk = true, rng = Math.random }) {
    const block = (why) => { this.lastBlock = why; return null; };
    if (!enabled) return block('구름이 개입 꺼짐');
    if (status !== 'ok') return block(status === 'hold' ? '판단 보류' : '점수 없음');
    if (onBreak) return block('휴식 중');
    if (!visible) return block('구름이가 보이지 않는 탭');
    const top = stageOf(score);
    if (!top) return block('점수 30 미만');
    const reasons = [];
    for (let s = top; s >= 1; s--) {
      if (this.cooling(s, now)) { reasons.push(`${s}단계 쿨다운`); continue; }
      if (s >= 2) {
        if (!present) { reasons.push('자리 비움 중'); continue; }
        if (this.bubbles >= MAX_BUBBLES_PER_SESSION) { reasons.push(`세션 말풍선 ${MAX_BUBBLES_PER_SESSION}회`); continue; }
        if (now < this.snoozedUntil[s]) { reasons.push(`${s}단계 닫음(15분 쉬기)`); continue; }
        if (s === 3 && !labelCooldownOk) { reasons.push('감정 사전 제안 3분 쿨다운'); continue; }
      }
      const tone = TONE_OF_CAUSE[cause] ?? 'warm';
      const kind = s === 1 ? 'face' : s === 2 ? 'bubble' : 'suggest';
      const message = kind === 'face' ? null : pickMessage(kind === 'suggest' ? 'suggest' : tone, this.lastMessage, rng);
      this.lastAt[s] = now;
      if (message) { this.bubbles += 1; this.lastMessage = message; }
      this.lastBlock = null;
      return { stage: s, kind, tone, cause, score, message, sessionId: this.sessionId };
    }
    return block(reasons.join(', '));
  }
}

// 개입할 때 구름이 표정: 1단계는 늘 다정한 표정(말 없음). 2·3단계에서 졸림이 주원인이면 깨우기(기지개), 그 밖에는 다정한 표정
export const faceForIntervention = (d) => (d.stage >= 2 && d.tone === 'wake' ? 'wake' : 'concern');
