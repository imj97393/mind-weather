// 앱 시작점: 각 모듈을 초기화한다.
import { initVision } from './vision.js';
import { initUI } from './ui.js';
import { startAffectLoop } from './emotion.js';

initVision();
startAffectLoop(); // V-A·날씨 계산 (100ms마다)
initUI();
