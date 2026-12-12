// 집중 상태 판정 (PLAN 3.3 신체 표지 가설, 3.3.1 학습 정서 피드백) — 9-1단계
// 근거: 다마지오의 신체 표지 가설. 본인이 의식하기 전에 몸(눈꺼풀·턱·고개·자리)에 먼저 나타나는 신호로 상태를 추정한다.
// 상태 4가지 + 판정 안 함: focused(집중) | drowsy(졸림) | away(자리 비움) | restless(산만) | unknown(알 수 없음)
//
// 개인정보 규칙: 이 파일은 프레임마다 "숫자"만 받는다(블렌드셰이프 점수 몇 개, 머리 각도·위치).
//   영상·이미지·랜드마크 좌표는 받지도 저장하지도 않는다. 기록은 최근 60초 숫자 배열(메모리)뿐이고 외부로 보내지 않는다.
// 이 파일은 DOM을 건드리지 않는다(Node 테스트 가능). 화면은 ui.js, 기록은 timeline.js가 state.focus를 읽는다.
import { state } from './state.js';

/* ==================== 조정용 상수 (모든 문턱·창 길이) ==================== */
// --- 눈 감김 ---
// 기준선 보정 값 = (eyeBlink − 기준선) / (1 − 기준선). 사람·안경마다 뜬 눈의 eyeBlink가 0.05~0.4로 달라서 무표정 2초 평균을 뺀다.
export const EYE_CLOSED_TH = 0.5;            // 보정 값이 이 이상이면 "감김". 0.5 = 뜬 눈과 완전히 감은 눈의 중간
export const EYE_CLOSED_TH_HEAD_DOWN = 0.75; // 고개를 숙이면 아래를 보느라 눈꺼풀이 내려와 eyeBlink가 오른다(책 읽기) → 더 확실히 감겨야 감김
export const BASELINE_BLINK_MAX = 0.5;       // 기준선을 맞출 때 눈을 감고 있었더라도 기준선이 이보다 높아지지 않게 막는다
export const EYES_CLOSED_MS = 1500;          // 눈 감김이 1.5초 넘게 이어지면 졸음 근거(보통 깜빡임은 0.1~0.4초)
// --- PERCLOS ---
export const PERCLOS_WINDOW_MS = 60000;      // 최근 60초 중 눈이 감긴 시간 비율
export const PERCLOS_DROWSY = 0.15;          // 15% 이상이면 졸음. 정상 깜빡임만 있으면 보통 3~8%
export const PERCLOS_WITH_YAWN = 0.08;       // 하품이 반복되면 이보다 낮은 PERCLOS로도 졸음(하품 + 눈 감김 반복)
export const MIN_FACE_MS = 5000;             // 최근 60초에 얼굴이 잡힌 시간이 5초보다 적으면 정보 부족 → unknown
export const PERCLOS_MIN_MS = 30000;         // PERCLOS로 졸음을 판정하려면 얼굴 시간이 30초는 쌓여야 한다(짧으면 한 번 감은 것도 비율이 커짐). 그 전에는 '연속 감김' 규칙만
// --- 하품 ---
export const YAWN_JAW_TH = 0.5;              // jawOpen(기준선 뺀 값)이 이 이상: 말할 때(0.1~0.3)보다 크게 벌린 입
export const YAWN_MS = 1500;                 // 1.5초 넘게 벌리고 있으면 하품 1회(말하기·감탄은 보통 1초 안에 닫힌다)
export const YAWN_REPEAT = 2;                // 최근 5분 하품이 2회 이상이면 "하품 반복"
// --- 고개 숙임 (단독으로는 졸음 판정에 쓰지 않는다: 책·노트를 보며 숙이는 경우가 많다) ---
export const HEAD_DOWN_DEG = 15;             // 기준선 자세보다 15도 이상 아래로 숙이면 "숙임"
export const HEAD_DOWN_CLOSED_MS = 1000;     // 숙임 + 눈 감김(더 높은 문턱)이 1초 이어지면 졸음 근거(고개가 떨어지며 조는 모습)
export const PITCH_DOWN_SIGN = 1;            // 회전 행렬에서 구한 pitch의 부호. 고개를 숙였을 때 개발용 패널 pitch가 −로 나오면 −1로 바꾼다(실제 카메라로 확인 필요)
// --- 자리 비움 ---
export const AWAY_MS = 5000;                 // 얼굴이 5초 넘게 안 잡히면 자리 비움(잠깐 고개 돌림·손으로 가림은 제외)
// --- 산만 ---
// 최근 10초 머리 좌우 각도(yaw)·좌우/위아래 위치의 표준편차. pitch(위아래 끄덕임)는 넣지 않는다:
// 책과 화면을 번갈아 보면 pitch가 크게 바뀌는데, 그건 공부하는 모습이지 산만함이 아니다.
export const RESTLESS_WINDOW_MS = 10000;
export const RESTLESS_YAW_STD_DEG = 7;       // 좌우로 고개를 계속 돌리면 7도 이상. 화면을 보며 생기는 흔들림은 보통 1~3도
export const RESTLESS_POS_STD = 3;           // 머리 위치(얼굴 모델 단위, 약 cm) 표준편차 3 이상: 몸을 계속 움직임
export const RESTLESS_MIN_MS = 5000;         // 10초 창에 얼굴이 5초 이상 있어야 계산
// --- 혼란 신호 (이해도가 아니다) ---
// browDown(AU4 눈썹 내림)과 eyeSquint(AU7 눈 가늘게)가 함께 3초 이상 유지 → "혼란을 시사하는 표정 신호" 1회.
// 표정으로 이해도를 직접 잴 수 없다. 집중해서 노려보거나, 눈이 부시거나, 화가 나도 같은 모양이 된다. 그래서 "혼란 신호"라고만 부른다.
// 9-2단계 완화: 9-1 실제 카메라 시험에서 찌푸리고 4초를 유지해도 거의 안 잡혔다.
//   이전 조건은 "browDown ≥ 0.25 그리고 eyeSquint ≥ 0.2"를 3초 동안 모든 프레임에서 만족해야 했다
//   (한 신호가 약하거나 한 프레임만 흔들려도 처음부터 다시 셈).
//   지금: 두 신호가 각각 최소값 이상이고 합이 문턱 이상(한쪽이 약해도 다른 쪽이 보완), 짧은 끊김(깜빡임 정도)은 허용.
//   오탐 방지: 최소값을 둘 다 요구한다(웃으면 eyeSquint만 오르고, 눈썹만 찡그리면 browDown만 오름). 지속 시간 3초는 그대로.
//   실제 카메라에서의 효과는 확인하지 못했다. 개발용 패널의 browDown·eyeSquint 값을 보고 조정한다.
export const CONFUSION_MIN_EACH = 0.12;      // 기준선 뺀 browDown·eyeSquint 각각의 최소값
export const CONFUSION_SUM_TH = 0.4;         // 두 값의 합 문턱 (이전 조건의 합 0.45보다 소폭 낮음)
// 9-2b 조정: 완화 뒤에도 실제 카메라에서 안 잡혔다. 사용자가 4초 유지하며 본 값: browDown 0.10, eyeSquint 0.42, 합 0.52
//   → browDown이 최소값 0.12에 못 미친 것이 원인(이 사람은 눈썹 신호가 약하게 나온다).
//   전체 최소값을 내리지 않고 "약한 눈썹" 조건을 하나 더 둔다: 눈썹 최소값은 낮추되(0.07) 눈은 0.35 이상 뚜렷하게 가늘고 합도 더 높게(0.47)
//   일 때만. 웃는 중(mouthSmile)에는 적용하지 않는다(웃으면 눈이 가늘어져 eyeSquint가 크게 오른다). 지속 3초는 그대로.
export const CONFUSION_WEAK_BROW_MIN = 0.07;  // 약한 눈썹 조건의 browDown 최소값 (관찰값 0.10에 흔들림 여유)
export const CONFUSION_WEAK_SQUINT_MIN = 0.35; // 약한 눈썹 조건의 eyeSquint 최소값 (눈썹만 강하게 찌푸린 경우를 제외, 관찰값 0.42)
export const CONFUSION_WEAK_SUM_TH = 0.47;    // 약한 눈썹 조건의 합 문턱 (관찰값 0.52에 흔들림 여유)
export const CONFUSION_SMILE_VETO = 0.3;      // 기준선 뺀 mouthSmile이 이 이상이면 약한 눈썹 조건을 쓰지 않음
export const CONFUSION_GAP_MS = 300;         // 이 시간 이하의 끊김은 이어진 것으로 본다(깜빡임 0.1~0.4초, 인식 잡음)
export const CONFUSION_MS = 3000;
// --- 공통 ---
export const COUNT_WINDOW_MS = 5 * 60 * 1000; // 하품·자리 비움·혼란 신호 횟수: 최근 5분
export const STATE_HOLD_MS = 3000;            // 히스테리시스: 새 판정이 3초 이어져야 상태를 바꾼다
export const MAX_FRAME_DT_MS = 200;           // 프레임 간격이 이보다 길면(탭 전환 등) 이만큼만 센다
// --- 집중 점수 (판단 보조용 추정치, 측정값이 아님) ---
// 100에서 시작해 감점. 가중치 합이 100을 넘을 수 있고 0~100으로 자른다.
export const SCORE_W = {
  perclos: 60,      // PERCLOS 0 → 0점, PERCLOS_SCORE_FULL 이상 → −60
  eyesClosed: 20,   // 지금 눈을 1.5초 넘게 감고 있으면 −20
  yawn: 10,         // 최근 5분 하품 1회당 −10 (최대 −30)
  yawnMax: 30,
  awayNow: 60,      // 지금 자리 비움이면 −60
  awayCount: 10,    // 최근 5분 자리 비움 1회당 −10 (최대 −30)
  awayMax: 30,
  restless: 30,     // 산만 지수 0.5 → 0점, 1.5 이상 → −30
};
export const PERCLOS_SCORE_FULL = 0.3;
export const SCORE_TAU_MS = 5000;             // 지수이동평균 시간 상수: 약 5초에 걸쳐 따라간다
export const UPDATE_MS = 200;                 // state.focus 갱신 간격
/* ======================================================================= */

export const FOCUS_STATES = ['focused', 'drowsy', 'away', 'restless', 'unknown'];
export const FOCUS_NAMES = { focused: '집중', drowsy: '졸림', away: '자리 비움', restless: '산만', unknown: '알 수 없음' };
export const FOCUS_ICONS = { focused: '🎯', drowsy: '😪', away: '🚶', restless: '🌀', unknown: '❔' };

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const RAD = 180 / Math.PI;

/* ---------- 블렌드셰이프 → 집중 신호 (숫자 4개) ---------- */
export function focusSignalsFrom(categories, matrix) {
  const b = {};
  for (const c of categories) b[c.categoryName] = c.score;
  const pair = (n) => ((b[`${n}Left`] ?? 0) + (b[`${n}Right`] ?? 0)) / 2;
  const pose = poseFromMatrix(matrix);
  return {
    blink: pair('eyeBlink'),     // 눈 감김
    jaw: b.jawOpen ?? 0,         // 입 벌림(하품)
    brow: pair('browDown'),      // AU4
    squint: pair('eyeSquint'),   // AU7
    smile: pair('mouthSmile'),   // AU12 (혼란 신호에서 웃음을 제외하는 데만 씀)
    pitch: pose?.pitch ?? null,  // 도, +면 아래(PITCH_DOWN_SIGN 적용)
    yaw: pose?.yaw ?? null,
    tx: pose?.tx ?? null,
    ty: pose?.ty ?? null,
  };
}

/* ---------- 얼굴 변환 행렬(4×4) → 머리 각도·위치 ----------
   MediaPipe 결과 facialTransformationMatrixes[0]: { rows, columns, data(16개, 1차원) }.
   공식 문서는 data가 행 우선인지 열 우선인지 적지 않아서, 이동 성분(카메라까지 거리 z, 크기가 큼)이
   있는 자리로 판단한다: 열 우선이면 data[14], 행 우선이면 data[11]. */
export function poseFromMatrix(m) {
  const d = m?.data;
  if (!d || d.length < 16 || !d.every(Number.isFinite)) return null;
  const colMajor = Math.abs(d[14]) >= Math.abs(d[11]);
  const at = (r, c) => (colMajor ? d[c * 4 + r] : d[r * 4 + c]);
  const r21 = at(2, 1);
  const r22 = at(2, 2);
  return {
    pitch: PITCH_DOWN_SIGN * Math.atan2(r21, r22) * RAD,        // x축 회전(끄덕임)
    yaw: Math.atan2(-at(2, 0), Math.hypot(r21, r22)) * RAD,      // y축 회전(좌우)
    tx: at(0, 3),
    ty: at(1, 3),
  };
}

function std(values) {
  if (values.length < 2) return 0;
  const m = values.reduce((s, x) => s + x, 0) / values.length;
  return Math.sqrt(values.reduce((s, x) => s + (x - m) ** 2, 0) / values.length);
}

/* 한 프레임이 혼란 신호의 모양인가 (기준선 뺀 값). 둘 중 하나: 기본 조건 | 약한 눈썹 조건(웃지 않을 때만) */
export function isConfusionLook(brow, squint, smile = 0) {
  const sum = brow + squint;
  if (brow >= CONFUSION_MIN_EACH && squint >= CONFUSION_MIN_EACH && sum >= CONFUSION_SUM_TH) return true;
  return smile < CONFUSION_SMILE_VETO && brow >= CONFUSION_WEAK_BROW_MIN && squint >= CONFUSION_WEAK_SQUINT_MIN
    && sum >= CONFUSION_WEAK_SUM_TH;
}

/* ---------- 판정기 (시각 t는 ms, 밖에서 넣는다 → 테스트에서 가짜 시간 사용) ---------- */
export class FocusTracker {
  constructor() {
    this.onConfusion = null; // 혼란 신호 1회가 생길 때 부를 함수 (main.js가 마음 일지 기록을 연결)
    this.reset();
  }

  reset() {
    this.frames = [];        // { t, dt, face, closed, headDown, yaw, tx, ty } — 숫자만, 최근 60초
    this.yawns = [];         // 하품 시각
    this.aways = [];         // 자리 비움 시작 시각(5초를 넘긴 순간)
    this.confusions = [];    // 혼란 신호 시각
    this.baseline = null;
    this.baseAcc = null;
    this.lastFrameAt = null;
    this.closedSince = null;
    this.jawSince = null;
    this.yawnCounted = false;
    this.noFaceSince = null;
    this.awayCounted = false;
    this.confSince = null;
    this.confLastHit = null; // 혼란 조건을 마지막으로 만족한 시각 (짧은 끊김 허용용)
    this.confCounted = false;
    this.last = null;        // 마지막 프레임의 보정 값(개발용 표시)
    this.state = 'unknown';
    this.since = null;       // 지금 상태가 시작된 시각
    this.pending = null;
    this.pendingSince = 0;
    this.lastRaw = 'unknown';
    this.score = null;
    this.lastEvalAt = null;
  }

  /* 기준선: vision.js의 "무표정 2초"와 같은 프레임으로 맞춘다 */
  beginBaseline() {
    this.baseline = null;
    this.baseAcc = { n: 0, blink: 0, jaw: 0, brow: 0, squint: 0, smile: 0, pitch: 0, pn: 0, yaw: 0 };
    this.frames = [];
    this.lastFrameAt = null;
    this.closedSince = null;
    this.jawSince = null;
    this.confSince = null;
    this.noFaceSince = null;
  }

  addBaseline(sig) {
    if (!this.baseAcc || !sig) return;
    const a = this.baseAcc;
    a.n += 1;
    a.blink += sig.blink; a.jaw += sig.jaw; a.brow += sig.brow; a.squint += sig.squint; a.smile += sig.smile ?? 0;
    if (sig.pitch !== null) { a.pitch += sig.pitch; a.yaw += sig.yaw; a.pn += 1; }
  }

  endBaseline() {
    const a = this.baseAcc;
    if (!a || !a.n) { this.setBaseline({}); return; }
    this.setBaseline({
      blink: a.blink / a.n, jaw: a.jaw / a.n, brow: a.brow / a.n, squint: a.squint / a.n, smile: a.smile / a.n,
      pitch: a.pn ? a.pitch / a.pn : 0, yaw: a.pn ? a.yaw / a.pn : 0,
    });
  }

  setBaseline(b) {
    this.baseAcc = null;
    this.baseline = {
      blink: Math.min(BASELINE_BLINK_MAX, b.blink ?? 0),
      jaw: b.jaw ?? 0, brow: b.brow ?? 0, squint: b.squint ?? 0, smile: b.smile ?? 0, pitch: b.pitch ?? 0, yaw: b.yaw ?? 0,
    };
  }

  get calibrated() { return this.baseline !== null; }

  /* 프레임 하나: sig = focusSignalsFrom(...) 또는 null(얼굴 없음) */
  addFrame(t, sig) {
    const dt = this.lastFrameAt === null ? 0 : Math.min(Math.max(0, t - this.lastFrameAt), MAX_FRAME_DT_MS);
    this.lastFrameAt = t;
    if (!this.baseline) return;

    if (!sig) {
      this.noFaceSince ??= t;
      if (!this.awayCounted && t - this.noFaceSince >= AWAY_MS) {
        this.aways.push(t);
        this.awayCounted = true;
      }
      this.closedSince = null;
      this.jawSince = null; this.yawnCounted = false;
      this.confSince = null; this.confCounted = false;
      this.last = null;
      this.frames.push({ t, dt, face: false });
      this.prune(t);
      return;
    }
    this.noFaceSince = null;
    this.awayCounted = false;

    const B = this.baseline;
    const eye = clamp01((sig.blink - B.blink) / (1 - B.blink));
    const jaw = Math.max(0, sig.jaw - B.jaw);
    const brow = Math.max(0, sig.brow - B.brow);
    const squint = Math.max(0, sig.squint - B.squint);
    const smile = Math.max(0, (sig.smile ?? 0) - B.smile);
    const hasPose = sig.pitch !== null && sig.pitch !== undefined;
    const pitch = hasPose ? sig.pitch - B.pitch : null;
    const yaw = hasPose ? sig.yaw - B.yaw : null;
    const headDown = pitch !== null && pitch >= HEAD_DOWN_DEG;
    const closed = eye >= (headDown ? EYE_CLOSED_TH_HEAD_DOWN : EYE_CLOSED_TH);

    if (closed) this.closedSince ??= t; else this.closedSince = null;

    if (jaw >= YAWN_JAW_TH) {
      this.jawSince ??= t;
      if (!this.yawnCounted && t - this.jawSince >= YAWN_MS) {
        this.yawns.push(t);
        this.yawnCounted = true;
      }
    } else {
      this.jawSince = null;
      this.yawnCounted = false;
    }

    // 끊김이 허용 시간보다 길면(탭 전환 포함) 처음부터 다시 센다
    if (this.confSince !== null && t - this.confLastHit > CONFUSION_GAP_MS) {
      this.confSince = null;
      this.confCounted = false;
    }
    if (isConfusionLook(brow, squint, smile)) {
      this.confSince ??= t;
      this.confLastHit = t;
      if (!this.confCounted && t - this.confSince >= CONFUSION_MS) {
        this.confusions.push(t);
        this.confCounted = true;
        this.onConfusion?.({ heldS: Math.round((t - this.confSince) / 100) / 10, count5m: this.countSince(this.confusions, t) });
      }
    }

    this.last = { eye, jaw, brow, squint, smile, pitch, yaw, headDown, closed };
    this.frames.push({ t, dt, face: true, closed, headDown, yaw, tx: hasPose ? sig.tx : null, ty: hasPose ? sig.ty : null });
    this.prune(t);
  }

  prune(t) {
    while (this.frames.length && t - this.frames[0].t > PERCLOS_WINDOW_MS) this.frames.shift();
    for (const list of [this.yawns, this.aways, this.confusions]) {
      while (list.length && t - list[0] > COUNT_WINDOW_MS) list.shift();
    }
  }

  countSince(list, now) { return list.filter((x) => now - x <= COUNT_WINDOW_MS).length; }

  /* 지금까지의 신호로 원판정 → 히스테리시스 → 점수. 반환 값을 state.focus에 쓴다 */
  evaluate(now) {
    let faceMs = 0;
    let closedMs = 0;
    for (const f of this.frames) {
      if (!f.face) continue;
      faceMs += f.dt;
      if (f.closed) closedMs += f.dt;
    }
    const perclos = faceMs >= MIN_FACE_MS ? closedMs / faceMs : null;
    const closedDur = this.closedSince === null ? 0 : now - this.closedSince;
    const noFaceDur = this.noFaceSince === null ? 0 : now - this.noFaceSince;
    const yawnCount5m = this.countSince(this.yawns, now);
    const awayCount5m = this.countSince(this.aways, now);
    const confusionCount5m = this.countSince(this.confusions, now);
    const confusionActive = this.confSince !== null && now - this.confSince >= CONFUSION_MS;
    const restlessIndex = this.restlessIndex(now);
    const headDown = !!this.last?.headDown;

    // 1) 원판정 (우선순위: away > drowsy > restless > focused, 정보 부족이면 unknown)
    let raw;
    let reason;
    if (!this.baseline) { raw = 'unknown'; reason = '기준선 없음'; }
    else if (noFaceDur >= AWAY_MS) { raw = 'away'; reason = `얼굴 없음 ${(noFaceDur / 1000).toFixed(1)}초`; }
    else if (noFaceDur > 0) { raw = this.lastRaw; reason = '얼굴 잠깐 없음(5초 전까지는 이전 판정 유지)'; }
    else if (perclos === null) { raw = 'unknown'; reason = '얼굴 정보 부족(5초 미만)'; }
    else if (faceMs >= PERCLOS_MIN_MS && perclos >= PERCLOS_DROWSY) { raw = 'drowsy'; reason = `PERCLOS ${(perclos * 100).toFixed(0)}%`; }
    else if (closedDur >= EYES_CLOSED_MS) { raw = 'drowsy'; reason = `눈 감김 ${(closedDur / 1000).toFixed(1)}초 연속`; }
    else if (headDown && closedDur >= HEAD_DOWN_CLOSED_MS) { raw = 'drowsy'; reason = '고개 숙임 + 눈 감김'; }
    else if (faceMs >= PERCLOS_MIN_MS && yawnCount5m >= YAWN_REPEAT && perclos >= PERCLOS_WITH_YAWN) { raw = 'drowsy'; reason = `하품 ${yawnCount5m}회 + 눈 감김 반복`; }
    else if (restlessIndex !== null && restlessIndex >= 1) { raw = 'restless'; reason = `머리 움직임 지수 ${restlessIndex.toFixed(2)}`; }
    else { raw = 'focused'; reason = headDown ? '고개 숙임만 있음(책 보기일 수 있어 졸음으로 보지 않음)' : '특이 신호 없음'; }
    this.lastRaw = raw;

    // 2) 히스테리시스: 같은 원판정이 3초 이어져야 바꾼다. 기준선이 없으면(카메라 꺼짐 등) 바로 unknown
    if (!this.baseline) {
      this.commit('unknown', now);
    } else if (raw === this.state) {
      this.pending = null;
    } else if (this.pending !== raw) {
      this.pending = raw;
      this.pendingSince = now;
    } else if (now - this.pendingSince >= STATE_HOLD_MS) {
      this.commit(raw, now);
    }

    // 3) 집중 점수: 감점 → 목표 점수 → 지수이동평균
    const dt = this.lastEvalAt === null ? 0 : Math.max(0, now - this.lastEvalAt);
    this.lastEvalAt = now;
    if (this.state === 'unknown') {
      this.score = null;
    } else {
      const W = SCORE_W;
      let target = 100;
      target -= W.perclos * clamp01((perclos ?? 0) / PERCLOS_SCORE_FULL);
      if (closedDur >= EYES_CLOSED_MS) target -= W.eyesClosed;
      target -= Math.min(W.yawnMax, W.yawn * yawnCount5m);
      if (noFaceDur >= AWAY_MS) target -= W.awayNow;
      target -= Math.min(W.awayMax, W.awayCount * awayCount5m);
      if (restlessIndex !== null) target -= W.restless * clamp01(restlessIndex - 0.5);
      target = Math.max(0, Math.min(100, target));
      this.score = this.score === null ? target : this.score + (target - this.score) * (1 - Math.exp(-dt / SCORE_TAU_MS));
    }

    return {
      state: this.state,
      score: this.score === null ? null : Math.round(this.score),
      perclos: perclos === null ? null : Math.round(perclos * 1000) / 1000,
      yawnCount5m,
      awayCount5m,
      confusion: { active: confusionActive, count5m: confusionCount5m },
      headPitch: this.last?.pitch === null || this.last?.pitch === undefined ? null : Math.round(this.last.pitch * 10) / 10,
      // 아래는 개발용 패널 표시용 (숫자만)
      rawState: raw,
      reason,
      pending: this.pending,
      since: this.since,
      eyeClosure: this.last ? Math.round(this.last.eye * 100) / 100 : null,
      closedSec: Math.round(closedDur / 100) / 10,
      noFaceSec: Math.round(noFaceDur / 100) / 10,
      restlessIndex: restlessIndex === null ? null : Math.round(restlessIndex * 100) / 100,
      headDown,
      browDown: this.last ? Math.round(this.last.brow * 100) / 100 : null,   // 기준선 뺀 AU4
      eyeSquint: this.last ? Math.round(this.last.squint * 100) / 100 : null, // 기준선 뺀 AU7
      mouthSmile: this.last ? Math.round(this.last.smile * 100) / 100 : null,
    };
  }

  commit(s, now) {
    if (this.state !== s) { this.state = s; this.since = now; }
    this.pending = null;
  }

  restlessIndex(now) {
    const recent = this.frames.filter((f) => f.face && f.yaw !== null && now - f.t <= RESTLESS_WINDOW_MS);
    const ms = recent.reduce((s, f) => s + f.dt, 0);
    if (ms < RESTLESS_MIN_MS) return null;
    const yawStd = std(recent.map((f) => f.yaw));
    const posStd = Math.max(std(recent.map((f) => f.tx)), std(recent.map((f) => f.ty)));
    return Math.max(yawStd / RESTLESS_YAW_STD_DEG, posStd / RESTLESS_POS_STD);
  }
}

/* ---------- 개발용 시뮬레이션 신호 (카메라 없이 같은 판정기를 그대로 돌린다, Node 테스트도 이것을 쓴다) ----------
   kind: focused | drowsy | away | restless | confusion. t는 시뮬레이션 시작부터의 ms. 기준선 0 기준의 원값을 돌려준다. */
export function simulatedSignal(kind, t) {
  const s = t / 1000;
  const blinkOn = (s % 4) < 0.15; // 4초마다 0.15초 깜빡임 (PERCLOS 약 4%)
  const base = {
    blink: blinkOn ? 0.9 : 0.08, jaw: 0.03, brow: 0.03, squint: 0.08,
    pitch: 2 * Math.sin(s / 3), yaw: 2 * Math.sin(s / 2.3), tx: 0.4 * Math.sin(s / 2), ty: 0.3 * Math.cos(s / 2.7),
  };
  switch (kind) {
    case 'drowsy': { // 2.5초 감고 1초 뜨기 반복, 20초마다 하품 2.5초, 고개가 천천히 떨어짐
      const closed = (s % 3.5) < 2.5;
      const yawn = (s % 20) >= 10 && (s % 20) < 12.5;
      return { ...base, blink: closed ? 0.85 : 0.2, jaw: yawn ? 0.75 : 0.03, pitch: Math.min(20, 5 + s) };
    }
    case 'away':
      return null;
    case 'restless':
      return { ...base, yaw: 22 * Math.sin(s * 4) + 6 * Math.sin(s * 9.7), tx: 4 * Math.sin(s * 3.1) };
    case 'confusion':
      return { ...base, brow: 0.5, squint: 0.45 };
    default:
      return base;
  }
}

/* ==================== 앱 연결 (브라우저) ==================== */
const tracker = new FocusTracker();
const simTracker = new FocusTracker();
let sim = null;      // { kind, t0, simT } — 개발용 집중 상태 시뮬레이션
let loopTimer = 0;
const SIM_STEP_MS = 33;
const CONFUSION_SIM_MS = 5000; // "혼란 신호" 버튼: 5초 찌푸린 뒤 집중 신호로 돌아감

function emptyFocus(source = null) {
  return {
    state: 'unknown', score: null, perclos: null, yawnCount5m: 0, awayCount5m: 0,
    confusion: { active: false, count5m: 0 }, headPitch: null, source, since: null,
    rawState: 'unknown', reason: '카메라 꺼짐', pending: null, eyeClosure: null, closedSec: 0, noFaceSec: 0, restlessIndex: null, headDown: false,
    browDown: null, eyeSquint: null, mouthSmile: null,
  };
}

// vision.js가 부른다 (카메라 프레임)
export function focusBeginBaseline() { tracker.beginBaseline(); }
export function focusAddBaseline(sig) { tracker.addBaseline(sig); }
export function focusEndBaseline() { tracker.endBaseline(); }
export function focusAddFrame(t, sig) { if (!sim) tracker.addFrame(t, sig); }
export function focusReset() { tracker.reset(); if (!sim) applyFocus(emptyFocus()); }

// main.js가 마음 일지 기록을 연결한다 (focus.js가 timeline.js를 직접 부르지 않게 해서 Node 테스트를 쉽게)
export function setConfusionHandler(fn) {
  tracker.onConfusion = (d) => fn({ ...d, source: 'camera' });
  simTracker.onConfusion = (d) => fn({ ...d, source: 'sim' });
}

/* 개발용: 집중 상태 시뮬레이션. kind가 null이면 끄고 카메라 판정으로 돌아간다.
   켤 때(또는 "집중"을 누를 때) 지난 30초를 집중 신호로 미리 채워, 바로 "집중"에서 출발하고 PERCLOS도 바로 계산되게 한다. */
export function setFocusSim(kind) {
  const now = performance.now();
  if (!kind) { sim = null; applyFocus(state.app.cameraOn ? tracker.evaluate(now) : emptyFocus()); return; }
  if (!sim || kind === 'focused') {
    simTracker.reset();
    simTracker.setBaseline({});
    const PREFILL = PERCLOS_MIN_MS;
    for (let t = 0; t <= PREFILL; t += SIM_STEP_MS) {
      simTracker.addFrame(now - PREFILL + t, simulatedSignal('focused', t));
      simTracker.evaluate(now - PREFILL + t);
    }
    simTracker.commit('focused', now);
  }
  sim = { kind, t0: now, last: now };
}
export function getFocusSim() { return sim?.kind ?? null; }

function stepSim(now) {
  for (let t = sim.last + SIM_STEP_MS; t <= now; t += SIM_STEP_MS) {
    let kind = sim.kind;
    if (kind === 'confusion' && t - sim.t0 > CONFUSION_SIM_MS) kind = 'focused';
    simTracker.addFrame(t, simulatedSignal(kind, t - sim.t0));
    sim.last = t;
  }
  return simTracker.evaluate(now);
}

function applyFocus(f) {
  state.focus = f;
  // 로그·프롬프트가 state.emotion 하나로도 읽을 수 있게 핵심 값을 복사 (CLAUDE.md 3장)
  state.emotion.focusState = f.state;
  state.emotion.focusScore = f.score;
}

function tick() {
  const now = performance.now();
  if (sim) {
    applyFocus({ ...stepSim(now), source: 'sim' });
    return;
  }
  const v = state.vision;
  if (!state.app.cameraOn || v.status === 'off' || v.status === 'error' || !tracker.calibrated) {
    const f = emptyFocus();
    f.reason = !state.app.cameraOn ? '카메라 꺼짐' : v.status === 'calibrating' ? '기준선 맞추는 중' : '얼굴 인식 준비 중';
    applyFocus(f);
    return;
  }
  applyFocus({ ...tracker.evaluate(now), source: 'camera' });
}

export function startFocusLoop() {
  if (loopTimer) return;
  applyFocus(emptyFocus());
  loopTimer = setInterval(tick, UPDATE_MS);
}

export function getFocusTracker() { return tracker; } // 콘솔 확인용
