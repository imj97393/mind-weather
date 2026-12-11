// 웹캠 + MediaPipe Face Landmarker (다음 단계에서 구현)
// 규칙: 영상·이미지·랜드마크 좌표는 브라우저 밖으로 보내지 않는다.
import { state } from './state.js';

export async function startCamera() {
  // TODO: 동의(state.app.consent === 'granted') 후에만 getUserMedia 호출
  state.app.cameraOn = false;
  return false;
}

export function stopCamera() {
  // TODO: 스트림 트랙 정지
  state.app.cameraOn = false;
}
