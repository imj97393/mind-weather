// 웹캠 + MediaPipe Face Landmarker (PLAN.md 3장)
// 규칙: 영상·이미지·랜드마크 좌표는 브라우저 밖으로 보내지 않고, 어디에도 저장하지 않는다.
//       네트워크로 받는 것은 라이브러리·wasm·모델 파일뿐이다(내려받기만 함).
// 이 파일은 <video>와 <canvas>만 직접 그린다. 안내 문구·막대는 ui.js가 state를 읽어 그린다.
import { state } from './state.js';
import {
  blendshapesToAU, Calibrator, correctAU, smoothAU, scoreEmotions, analyzeScores,
  setEmotion, clearEmotion,
} from './emotion.js';
import { recordEvent, EVENT } from './timeline.js';
import {
  focusSignalsFrom, focusBeginBaseline, focusAddBaseline, focusEndBaseline, focusAddFrame, focusReset,
} from './focus.js';

// 버전을 고정한다. 바꿀 때는 이 줄과 index.html의 CSP(connect-src) 주소를 같이 고친다.
const MP_VERSION = '1.3.0';
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
// 공식 float16 모델 (Google MediaPipe 모델 저장소)
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const DETECT_INTERVAL_MS = 33; // 감지는 최대 약 30회/초. 화면이 느리면 그만큼 프레임을 건너뛴다
const AU_SMOOTHING = 0.35;     // AU 지수 이동 평균 계수
const MAX_DT_MS = 100;         // 기준선 시간 계산에서 한 번에 더할 수 있는 최대 간격

let video;
let canvas;
let ctx;
let stream = null;
let landmarker = null;
let landmarkerPromise = null;
let drawGroups = [];
let session = 0;               // 켜기/끄기가 겹칠 때 오래된 작업을 무시하기 위한 번호
let rafId = 0;
let lastDetect = 0;
let lastVideoTime = -1;
let lastTimestamp = 0;
let fpsFrames = 0;
let fpsStart = 0;
let smoothed = null;
const calibrator = new Calibrator();

export function initVision() {
  video = document.getElementById('cam-video');
  canvas = document.getElementById('cam-overlay');
  ctx = canvas.getContext('2d');
  // 탭을 닫거나 다른 페이지로 갈 때 카메라를 확실히 끈다.
  window.addEventListener('pagehide', stopCamera);
}

function setVision(status, message = '') {
  state.vision.status = status;
  state.vision.message = message;
}

/* ---------- 카메라 켜기 ---------- */
export async function startCamera() {
  if (state.app.consent !== 'granted') return; // 동의 전에는 절대 켜지 않는다
  if (stream || state.vision.status === 'starting') return;

  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    setVision('error', '이 주소에서는 카메라를 쓸 수 없어요. https 주소(GitHub Pages)나 localhost에서 열어 주세요.');
    return;
  }

  const my = ++session;
  setVision('starting', '카메라를 여는 중이에요. 브라우저가 물어보면 "허용"을 눌러 주세요.');

  let newStream;
  try {
    newStream = await openStream();
  } catch (err) {
    console.warn('[vision] 카메라 열기 실패:', err);
    if (my === session) setVision('error', cameraErrorMessage(err));
    return;
  }
  if (my !== session) { // 기다리는 사이 사용자가 껐다
    newStream.getTracks().forEach((t) => t.stop());
    return;
  }

  stream = newStream;
  stream.getVideoTracks().forEach((t) => {
    t.addEventListener('ended', () => {
      stopCamera();
      setVision('error', '카메라 연결이 끊어졌어요. 다시 켜 주세요.');
    });
  });
  video.srcObject = stream;
  try {
    await video.play();
  } catch (err) {
    console.warn('[vision] 영상 재생 실패:', err);
  }
  state.app.cameraOn = true;
  state.vision.faceDetected = null;

  setVision('loading', '얼굴 읽는 모델을 불러오는 중이에요');
  try {
    await loadLandmarker();
  } catch (err) {
    console.error('[vision] 모델 불러오기 실패:', err);
    if (my === session) setVision('error', modelErrorMessage(err));
    return; // 영상은 그대로 보이고, 감정 인식만 하지 않는다
  }
  if (my !== session) return;

  startCalibration();
  lastVideoTime = -1;
  fpsStart = performance.now();
  fpsFrames = 0;
  rafId = requestAnimationFrame(loop);
}

async function openStream() {
  const base = { audio: false };
  try {
    return await navigator.mediaDevices.getUserMedia({
      ...base,
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    });
  } catch (err) {
    // 조건이 맞지 않는 카메라만 있는 경우 아무 카메라나 다시 시도
    if (err.name === 'OverconstrainedError') return navigator.mediaDevices.getUserMedia({ ...base, video: true });
    throw err;
  }
}

function cameraErrorMessage(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return '카메라 권한이 거부됐어요. 주소창 왼쪽의 아이콘에서 카메라를 "허용"으로 바꾼 뒤 다시 눌러 주세요.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return '연결된 카메라를 찾지 못했어요. 카메라 없이도 대화는 할 수 있어요.';
    case 'NotReadableError':
    case 'AbortError':
      return '다른 프로그램(화상 회의 등)이 카메라를 쓰고 있는 것 같아요. 그 프로그램을 닫고 다시 눌러 주세요.';
    default:
      return `카메라를 켜지 못했어요. (${err?.name || '알 수 없는 오류'})`;
  }
}

/* ---------- MediaPipe Face Landmarker 불러오기 (한 번만, 실패하면 다음에 다시 시도) ---------- */
function loadLandmarker() {
  if (landmarker) return Promise.resolve(landmarker);
  landmarkerPromise ??= createLandmarker().catch((err) => {
    landmarkerPromise = null;
    throw err;
  });
  return landmarkerPromise;
}

function stageError(stage, cause) {
  const err = new Error(`${stage}: ${cause?.message || cause}`);
  err.stage = stage;
  err.cause = cause;
  return err;
}

async function createLandmarker() {
  if (typeof WebAssembly !== 'object') throw stageError('wasm-support', 'WebAssembly 없음');

  let vision;
  try {
    vision = await import(`${MP_BASE}/vision_bundle.mjs`);
  } catch (err) {
    throw stageError('library', err);
  }

  let fileset;
  try {
    fileset = await vision.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
  } catch (err) {
    throw stageError('wasm', err);
  }

  const options = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: true,
    // 9-1단계: 머리 기울기(pitch/yaw)용 4×4 얼굴 변환 행렬 (공식 문서 옵션 이름 확인). 숫자 16개만 쓰고 저장하지 않는다
    outputFacialTransformationMatrixes: true,
  });

  try {
    landmarker = await vision.FaceLandmarker.createFromOptions(fileset, options('GPU'));
  } catch (gpuErr) {
    console.warn('[vision] GPU로 만들지 못해 CPU로 다시 시도합니다:', gpuErr);
    try {
      landmarker = await vision.FaceLandmarker.createFromOptions(fileset, options('CPU'));
    } catch (err) {
      throw stageError('model', err);
    }
  }

  const FL = vision.FaceLandmarker;
  drawGroups = [
    { lines: FL.FACE_LANDMARKS_FACE_OVAL, color: 'rgba(255, 255, 255, 0.75)' },
    { lines: [...FL.FACE_LANDMARKS_LEFT_EYEBROW, ...FL.FACE_LANDMARKS_RIGHT_EYEBROW], color: '#ffd45c' },
    { lines: [...FL.FACE_LANDMARKS_LEFT_EYE, ...FL.FACE_LANDMARKS_RIGHT_EYE], color: '#7fe3ff' },
    { lines: FL.FACE_LANDMARKS_LIPS, color: '#ff9fb8' },
  ];
  return landmarker;
}

function modelErrorMessage(err) {
  switch (err?.stage) {
    case 'wasm-support':
      return '이 브라우저는 얼굴 인식에 필요한 기능(WebAssembly)을 지원하지 않아요. 최신 Chrome이나 Edge에서 열어 주세요.';
    case 'library':
    case 'wasm':
      return '얼굴 인식 라이브러리를 받지 못했어요. 인터넷 연결을 확인하고 카메라를 껐다 다시 켜 주세요.';
    case 'model':
      return '얼굴 읽는 모델을 준비하지 못했어요. 인터넷 연결을 확인하고 카메라를 껐다 다시 켜 주세요.';
    default:
      return '얼굴 인식을 시작하지 못했어요. 페이지를 새로 고친 뒤 다시 시도해 주세요.';
  }
}

/* ---------- 기준선 ---------- */
function startCalibration(reason = 'cameraStart') {
  recordEvent(EVENT.BASELINE, { reason }); // 마음 일지: 기준선을 (다시) 맞춘 시점
  calibrator.reset();
  focusBeginBaseline(); // 집중 판정의 눈 감김·입·눈썹·고개 기준선도 같은 2초로 다시 맞춘다
  smoothed = null;
  state.vision.calibProgress = 0;
  if (!state.app.simulate) clearEmotion();
  setVision('calibrating', '무표정으로 2초만 있어 주세요');
}

export function recalibrate() {
  if (!state.app.cameraOn || !landmarker) return;
  startCalibration('manual');
}

/* ---------- 감지 루프 ---------- */
function loop(now) {
  rafId = requestAnimationFrame(loop);
  if (video.readyState < 2) return;
  if (now - lastDetect < DETECT_INTERVAL_MS) return;
  if (video.currentTime === lastVideoTime) return; // 새 프레임이 없으면 건너뛴다

  const dt = Math.min(now - lastDetect, MAX_DT_MS);
  lastDetect = now;
  lastVideoTime = video.currentTime;
  const timestamp = Math.max(now, lastTimestamp + 1); // VIDEO 모드는 시각이 계속 커져야 한다
  lastTimestamp = timestamp;

  let result;
  try {
    result = landmarker.detectForVideo(video, timestamp);
  } catch (err) {
    console.error('[vision] 감지 오류:', err);
    return;
  }
  handleResult(result, dt);
  countFps(now);
}

function handleResult(result, dt) {
  const face = result.faceLandmarks?.[0];
  const shapes = result.faceBlendshapes?.[0]?.categories;
  drawLandmarks(face);
  state.vision.faceDetected = Boolean(face && shapes);
  if (!state.vision.faceDetected) { // 얼굴이 없으면 마지막 감정을 그대로 두고 기준선 시간도 멈춘다
    if (calibrator.ready) focusAddFrame(performance.now(), null); // 집중 판정: 얼굴 없음 시간(자리 비움)
    return;
  }

  const au = blendshapesToAU(shapes);
  // 집중 신호: 블렌드셰이프 4개 + 변환 행렬에서 구한 각도·위치 (숫자만, 프레임은 보관하지 않음)
  const focusSig = focusSignalsFrom(shapes, result.facialTransformationMatrixes?.[0]);

  if (!calibrator.ready) {
    calibrator.add(au, dt);
    focusAddBaseline(focusSig);
    state.vision.calibProgress = calibrator.progress;
    if (calibrator.ready) {
      focusEndBaseline();
      setVision('running');
    }
    return;
  }
  focusAddFrame(performance.now(), focusSig);

  smoothed = smoothAU(smoothed, correctAU(au, calibrator.baseline), AU_SMOOTHING);
  if (state.app.simulate) return; // 시뮬레이션 중에는 state.emotion을 덮어쓰지 않는다
  setEmotion(analyzeScores(scoreEmotions(smoothed)), 'camera');
}

function countFps(now) {
  fpsFrames += 1;
  if (now - fpsStart >= 1000) {
    state.vision.fps = Math.round((fpsFrames * 1000) / (now - fpsStart));
    fpsFrames = 0;
    fpsStart = now;
  }
}

/* ---------- 랜드마크 그리기 ----------
   좌표는 원본(반전 전) 영상 기준 0~1 값이다. 캔버스를 영상과 같은 크기로 맞추고
   영상과 캔버스를 CSS로 함께 좌우 반전(scaleX(-1))하므로, 좌표를 따로 뒤집지 않아도 거울 화면과 정확히 겹친다. */
function drawLandmarks(face) {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  ctx.clearRect(0, 0, w, h);
  if (!face) return;

  ctx.lineWidth = Math.max(1, w / 320);
  ctx.lineJoin = 'round';
  for (const { lines, color } of drawGroups) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (const { start, end } of lines) {
      const a = face[start];
      const b = face[end];
      if (!a || !b) continue;
      ctx.moveTo(a.x * w, a.y * h);
      ctx.lineTo(b.x * w, b.y * h);
    }
    ctx.stroke();
  }
}

/* ---------- 카메라 끄기: 스트림을 완전히 정지 ---------- */
export function stopCamera() {
  session += 1;
  cancelAnimationFrame(rafId);
  rafId = 0;
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  if (video) {
    video.pause();
    video.srcObject = null;
  }
  if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);

  state.app.cameraOn = false;
  state.vision.faceDetected = null;
  state.vision.calibProgress = 0;
  state.vision.fps = 0;
  calibrator.reset();
  focusReset(); // 집중 판정 기록(최근 60초 숫자)도 지운다 → unknown
  smoothed = null;
  setVision('off');
  if (!state.app.simulate) clearEmotion();
}
