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
    focusState: 'focused',     // focused | drowsy | away | restless
    textEmotion: null,
    textValence: null,
    occType: null,
    isIncongruent: false,
    persona: null,             // coach | comfort | focus | energy | explorer (persona.js가 1초마다 날씨로 정함)
    trend: null,               // 최근 30초 쾌(V) 추세: up | down | flat, 표본이 부족하면 null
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
    mode: 'weather',           // weather | focus | tools | timeline
    consent: null,             // null(아직 안 물음) | 'granted' | 'declined'
    cameraOn: false,
    simulate: false,           // 개발용 감정 시뮬레이션이 켜져 있으면 카메라 결과 대신 쓴다
    weatherAuto: true,         // 개발용: true면 배경이 state.emotion.weather를 따르고, false면 manualWeather로 고정
    manualWeather: 'fog',      // 개발용 수동 날씨
  },
};
