// 앱 전체의 단일 상태 객체. UI·프롬프트·로그는 이 객체만 읽는다. (CLAUDE.md 3장)

export const state = {
  emotion: {
    currentEmotion: 'neutral', // joy | sad | angry | surprise | fear | neutral
    probs: { joy: 0, sad: 0, angry: 0, surprise: 0, fear: 0, neutral: 1 },
    confidence: 0,             // 0~1, 섀넌 엔트로피 기반 확신도
    valence: 0,                // -1~1
    arousal: 0,                // -1~1
    weather: 'fog',            // sunny | breeze | rain | storm | fog
    focusState: 'focused',     // focused | drowsy | away | restless
    textEmotion: null,
    textValence: null,
    occType: null,
    isIncongruent: false,
    persona: null,
  },

  // 화면 상태 (정서 변수가 아닌 것)
  app: {
    mode: 'weather',           // weather | focus | tools | timeline
    consent: null,             // null(아직 안 물음) | 'granted' | 'declined'
    cameraOn: false,
  },
};
