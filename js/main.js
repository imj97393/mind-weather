// 앱 시작점: 각 모듈을 초기화한다.
import { initVision } from './vision.js';
import { initUI } from './ui.js';
import { startAffectLoop } from './emotion.js';
import { startTrendTracker } from './persona.js';
import { initTimeline } from './timeline.js';
import { initAffectLabel } from './affectlabel.js';
import { initWordBrowser } from './wordbrowser.js';

initVision();
startAffectLoop(); // V-A·날씨 계산 (100ms마다)
startTrendTracker(); // 최근 30초 V 추세·페르소나 (1초마다)
initUI();
initTimeline(); // 마음 일지: 1초마다 로그(메모리에만), 탭이 보일 때 2초마다 그래프
initAffectLabel(); // 감정 사전: 마음 이름 붙이기 (글은 저장하지 않음)
initWordBrowser(); // 감정 사전: 감정 단어 둘러보기
