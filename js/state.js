// 앱 전체의 단일 상태 객체. UI·프롬프트·로그는 이 객체만 읽는다. (CLAUDE.md 3장)

export const state = {
  emotion: {
    currentEmotion: null,      // joy | sad | angry | surprise | fear | neutral, 표정 정보가 없으면 null
    probs: { joy: 0, sad: 0, angry: 0, surprise: 0, fear: 0, neutral: 0 }, // softmax 확률(합 1)
    scores: { joy: 0, sad: 0, angry: 0, surprise: 0, fear: 0, neutral: 0 }, // softmax 전 원점수(0~1, 디버그·조정용)
    confidence: 0,             // 0~1, 섀넌 엔트로피 기반 확신도
    source: null,              // 'camera' | 'sim'(개발용 시뮬레이션) | null(정보 없음)
    updatedAt: 0,              // 마지막으로 바뀐 시각(ms)
    valence: null,             // -1~1, 다음 단계(PLAN 3.2)에서 채움
    arousal: null,             // -1~1, 다음 단계(PLAN 3.2)에서 채움
    weather: 'fog',            // sunny | breeze | rain | storm | fog
    focusState: 'focused',     // focused | drowsy | away | restless
    textEmotion: null,
    textValence: null,
    occType: null,
    isIncongruent: false,
    persona: null,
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
  },
};
