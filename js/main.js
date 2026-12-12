// 앱 시작점: 각 모듈을 초기화한다.
import { initVision } from './vision.js';
import { initUI, openAffectLabel } from './ui.js';
import { startAffectLoop } from './emotion.js';
import { startTrendTracker } from './persona.js';
import { initTimeline } from './timeline.js';
import { initDictionary } from './dictionary.js';
import { startFocusLoop, setConfusionHandler } from './focus.js';
import { recordEvent, EVENT } from './timeline.js';
import { initFocusView } from './focusview.js';
import { initIntervention } from './intervention.js';
import { initRiskView } from './riskview.js';
import { initTools } from './tools.js';

initVision();
startAffectLoop(); // V-A·날씨 계산 (100ms마다)
startTrendTracker(); // 최근 30초 V 추세·페르소나 (1초마다)
initUI();
initTimeline(); // 마음 일지: 1초마다 로그(메모리에만), 탭이 보일 때 2초마다 그래프
initDictionary(); // 감정 사전: 단어 둘러보기 + 마음 이름 붙이기 (글은 저장하지 않음)
initTools(); // 감정 사전 아래 마음 전환 도구: 호흡·응원·음악·마음 색 (10단계)
setConfusionHandler((d) => recordEvent(EVENT.CONFUSION, d)); // 혼란 신호 → 마음 일지 이벤트(🤔)
startFocusLoop(); // 집중 상태 판정 (200ms마다 state.focus 갱신, 9-1단계)
initFocusView(); // 집중 모드 화면: 포모도로·구름이·배경 소리 (9-2단계)
initIntervention(); // 위험 점수(최근 5분, 1초마다)와 구름이 단계별 개입 (9-3단계, 내 컴퓨터 안에서만 계산)
initRiskView({ openDictionary: openAffectLabel }); // 말풍선·개입 끄기 토글·처음 안내·개발용 시뮬레이션
