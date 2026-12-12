// 앱 전체의 단일 상태 객체. UI·프롬프트·로그는 이 객체만 읽는다. (CLAUDE.md 3장)

export const state = {
  emotion: {
    currentEmotion: null,      // joy | sad | angry | surprise | fear | neutral, 표정 정보가 없으면 null
    probs: { joy: 0, sad: 0, angry: 0, surprise: 0, fear: 0, neutral: 0 }, // softmax 확률(합 1)
    scores: { joy: 0, sad: 0, angry: 0, surprise: 0, fear: 0, neutral: 0 }, // softmax 전 원점수(0~1, 디버그·조정용)
    confidence: 0,             // 0~1, 섀넌 엔트로피 기반 확신도
    source: null,              // 'camera' | 'sim'(개발용 시뮬레이션) | null(정보 없음)
    updatedAt: 0,              // 마지막으로 바뀐 시각(ms)
    valence: null,             // -1~1 쾌, 6감정 확률의 좌표 가중합 + EMA (PLAN 3.2). 표정 정보가 없으면 null
    arousal: null,             // -1~1 각성, 위와 같음
    weather: 'fog',            // sunny | breeze | rain | storm | fog (히스테리시스를 거친 확정 날씨)
    ambiguousValence: false,   // true면 놀람이 1등인데 쾌/불쾌 방향을 알 수 없음 (5단계 챗봇이 되물을 때 사용)
    weatherCause: 'noData',    // quadrant | ambiguousSurprise | center | lowConfidence | noFace | noData — 지금 날씨가 된 이유
    weatherPending: null,      // 바뀌기를 기다리는 날씨 후보(2초 유지되면 확정), 없으면 null
    weatherSince: 0,           // 지금 날씨가 시작된 시각(Date.now() ms). persona.js가 1초마다 갱신 ("같은 날씨가 길게" 판단)
    focusState: 'unknown',     // focused | drowsy | away | restless | unknown — state.focus.state의 복사본(focus.js)
    focusScore: null,          // 0~100 집중 점수(추정) — state.focus.score의 복사본, 판정 안 하면 null
    riskScore: null,           // 0~100 포기 위험 점수(추정) — state.risk.score의 복사본(실제 신호만), 판단 보류·카메라 꺼짐이면 null
    // 텍스트 감정 (state.text의 핵심 값을 같은 이름으로 복사해 둔다. 프롬프트·로그가 state.emotion 하나만 읽게)
    textEmotion: null,         // 기쁨 | 슬픔 | 화남 | 놀람 | 두려움 | 평온 | 중립
    textValence: null,         // -1~1
    occType: null,             // '사건의 결과: 슬픔' 등 (textlex.js OCC_TYPES)
    // 표정-텍스트 불일치 (textemotion.js가 메시지를 보낼 때 판정, 다음 메시지까지 유지)
    isIncongruent: false,
    incongruenceType: null,    // masking | calm | reverse | weak (불일치일 때만), 일치면 null
    incongruenceGap: null,     // |faceV − textV|
    faceVAtSend: null,         // 전송 직전 3초 동안의 표정 V(EMA 값) 평균. 표정 정보가 없으면 null
    faceAAtSend: null,         // 같은 3초의 표정 A 평균 (마음 지도에 점선을 그릴 때만 씀)
    textV: null,               // 판정에 쓴 말의 V (= textValence)
    incongruenceReason: null,  // 판정 이유 한 줄 (예: "표정 정보 없음 (카메라 꺼짐)")
    incongruenceConditions: null, // { conf, sign, gap } 각 조건 통과 여부
    surpriseDirection: null,   // 놀람 모호일 때 말로 정한 방향: positive | negative | null
    textMarkerAt: 0,           // 마지막 판정 시각(ms) — 마음 지도 ◆ 마커를 몇 초 보여 주고 지운다
    persona: null,             // deep | wake | coach | comfort | focus | energy | explorer (불일치면 deep, 졸림이 이어지면 wake, 아니면 날씨로 1초마다)
    trend: null,               // 최근 30초 쾌(V) 추세: up | down | flat, 표본이 부족하면 null
  },

  // 집중 상태 판정 (focus.js, 9-1단계). 숫자만 담는다(영상·이미지 없음)
  focus: {
    state: 'unknown',          // focused | drowsy | away | restless | unknown(카메라 꺼짐·정보 부족 → 판정 안 함)
    score: null,               // 0~100 집중 점수. 측정이 아니라 추정(판단 보조용)
    perclos: null,             // 최근 60초 중 눈이 감긴 시간 비율(0~1)
    yawnCount5m: 0,            // 최근 5분 하품 횟수
    awayCount5m: 0,            // 최근 5분 자리 비움 횟수
    confusion: { active: false, count5m: 0 }, // 혼란 신호(이해도 아님): 지금 유지 중인지, 최근 5분 횟수
    headPitch: null,           // 기준선 대비 고개 숙임 각도(도, +면 아래)
    source: null,              // 'camera' | 'sim' | null
  },

  // 포기 위험 점수와 구름이 개입 (risk.js·intervention.js, 9-3단계). 내 컴퓨터 안에서 숫자로만 계산, 외부로 보내지 않음
  risk: {
    status: 'off',             // ok | hold(판단 보류: 최근 5분 얼굴 정보 60% 미만) | off(카메라 꺼짐) — 실제 신호 기준
    score: null,               // 0~100 실제 신호 점수(추정, 진단 아님). status가 ok일 때만 숫자 (state.emotion.riskScore와 같음)
    parts: null,               // 항목별 { raw, norm, points }
    cause: null,               // 가장 크게 기여한 항목: vDrop | drowsy | away | confusion | incongruence
    reason: '',                // 화면에 보여 줄 짧은 설명
    sim: null,                 // 개발용 시뮬레이션 { score, cause } — 실제 점수와 섞지 않는다(로그는 따로 기록)
    face: null,                // 개입으로 바꾼 구름이 표정 { expression, stage, until(Date.now ms) }
    bubble: null,              // 지금 보여 주는 말풍선 { stage, kind, message, until, eventId, sim }
    lastBlock: null,           // 개입하지 않은 이유(개발용)
  },

  // 마지막 메시지의 텍스트 감정 (textemotion.js)
  text: {
    emotion: null,             // 기쁨 | 슬픔 | 화남 | 놀람 | 두려움 | 평온 | 중립
    valence: null,             // -1~1
    occType: null,
    source: null,              // 'dict'(사전) | 'gemini'
    reason: null,              // 판단 근거
    note: null,                // 경로 안내(예: "Gemini 응답으로 덮어씀", "오프라인 강제 → 사전 결과")
  },

  // 카메라·얼굴 인식 진행 상황 (vision.js가 쓰고, ui.js가 읽어 안내 문구를 그린다)
  vision: {
    status: 'off',             // off | starting | loading | calibrating | running | error
    message: '',               // 사용자에게 보여 줄 한국어 안내
    faceDetected: null,        // true | false | null(아직 모름)
    calibProgress: 0,          // 0~1, 무표정 기준선 측정 진행률
    fps: 0,                    // 초당 얼굴 인식 횟수(개발용 성능 확인)
  },

  // 화면 상태 (정서 변수가 아닌 것)
  app: {
    mode: 'weather',           // weather | focus | dictionary(감정 사전) | timeline
    consent: null,             // null(아직 안 물음) | 'granted' | 'declined'
    cameraOn: false,
    simulate: false,           // 개발용 감정 시뮬레이션이 켜져 있으면 카메라 결과 대신 쓴다
    weatherAuto: true,         // 개발용: true면 배경이 state.emotion.weather를 따르고, false면 manualWeather로 고정
    manualWeather: 'fog',      // 개발용 수동 날씨
    forceOffline: false,       // 개발용: true면 Gemini를 부르지 않고 사전·오프라인 답변만 쓴다
    qualityFirst: false,       // 개발용 "응답 품질 우선(시연용)": true면 3.8 → 3.6 → Flash-Lite → Gemma 순서 (localStorage mw_quality_first, 기본 꺼짐)
    onBreak: false,            // 뽀모도로 휴식 중(focusview.js가 씀) — 이때는 구름이가 개입하지 않는다
    interventionOff: false,    // "구름이 개입 끄기" (localStorage mw_intervention_off). 꺼도 점수는 계산한다
    saveCalls: false,          // 개발용 "AI 호출 절약 모드": true면 구름이 채팅·감정 사전 정리가 Gemini 대신 오프라인 답변·템플릿 (한도 보존용, 기본 꺼짐)
  },
};
