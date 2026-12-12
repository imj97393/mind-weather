# 외부 전송 감사: 라이브러리와 앱이 보내는 요청 목록

작성: 2026-12-12 (8단계 보정). 공개 가능한 문서이며 키·개인정보는 없다.
확인 방법: 앱 코드(`js/*.js`) 검색, MediaPipe Tasks Vision 1.3.0 배포 파일(`vision_bundle.mjs`, `wasm/vision_wasm_internal.js`, `wasm/vision_wasm_internal.wasm`)을 내려받아 코드에서 네트워크 호출(fetch, XMLHttpRequest, sendBeacon, WebSocket)을 찾아 읽음. 사용자가 브라우저 Network 탭에서 본 기록(`odml.pa.googleapis.com/v1/log`, POST, 200, 20 byte)과 대조함.
**실제 브라우저에서 CSP 적용 뒤 동작은 아직 확인하지 않았다**(아래 "확인 못 한 것").

## 1. 요청 목록

| # | 주소 | 누가 | 용도 | 보내는 내용 | 막았나 |
|---|---|---|---|---|---|
| 1 | `https://generativelanguage.googleapis.com/v1beta/models/{모델}:generateContent` (POST) | 앱 `js/chat.js` | 구름이 답변, 마음 이름 붙이기 요약, 연결 진단 ④ | 동적 System Prompt(감정 이름·V·A·날씨 같은 숫자 변수), 사용자가 쓴 글, 최근 대화. 마음 이름 붙이기에서는 "구름이에게 정리 받기"를 눌렀을 때만 상황·생각 글과 고른 감정 이름. 키는 `x-goog-api-key` 헤더. **영상·이미지·랜드마크 좌표는 넣지 않음**(코드 확인) | 허용 |
| 2 | `https://generativelanguage.googleapis.com/v1beta/models?pageSize=…`, `…/models/{모델}` (GET) | 앱 `js/chat.js` 연결 진단 ①②③ | 서버 도달·키·모델 확인, ③에서 모델 목록(최대 3쪽)으로 Gemini 4 Hydrogen 이름 확인 | 본문 없음, 키 헤더만 | 허용 |
| 3 | `https://generativelanguage.googleapis.com/` (GET, no-cors) | 앱 `js/chat.js` 연결 진단 ① 실패 시에만 | CORS 차단과 네트워크 단절 구분 | 본문·키 없음 | 허용 |
| 4 | `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/vision_bundle.mjs` | 앱 `js/vision.js` (동적 import) | MediaPipe 라이브러리 내려받기 | 없음(내려받기만) | 스크립트라 connect-src 대상 아님 (허용) |
| 5 | `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm/vision_wasm_internal.js` | MediaPipe (`<script>` 태그로 삽입) | wasm 로더 | 없음 | 스크립트라 connect-src 대상 아님 (허용) |
| 6 | `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm/vision_wasm_internal.wasm` | MediaPipe 로더 (`fetch`) | wasm 바이너리 | 없음(내려받기만) | 허용 (connect-src에 경로까지 지정) |
| 7 | `https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task` | MediaPipe (`fetch(modelAssetPath)`) | 얼굴 랜드마크 모델 파일 | 없음(내려받기만) | 허용 (connect-src에 파일 주소 지정) |
| 8 | **`https://odml.pa.googleapis.com/v1/log` (POST)** | **MediaPipe `vision_bundle.mjs` 내부 로거** | **라이브러리 사용 통계** | 아래 2절. 영상·이미지·랜드마크 아님(코드상) | **차단** (CSP connect-src에 없음) |
| 9 | `https://cdn.jsdelivr.net/npm/chart.js@4.6.3/dist/chart.umd.min.js` | 앱 `index.html` | 마음 일지 그래프 | 없음(내려받기만, SRI 해시 확인) | 스크립트라 connect-src 대상 아님 (허용) |
| 10 | `https://fonts.googleapis.com/…`, `https://fonts.gstatic.com/…` | 앱 `index.html` | 글꼴 | 없음(내려받기만) | 스타일·글꼴이라 connect-src 대상 아님 (허용) |

앱 코드에서 `fetch`를 쓰는 곳은 `js/chat.js` 세 곳(1·2·3번)뿐이다. XMLHttpRequest, sendBeacon, WebSocket은 앱 코드에 없다.
마음 일지 CSV 내려받기는 브라우저 안에서 만든 Blob 주소로 저장하는 것이라 외부 요청이 아니다.

## 2. MediaPipe 로그 요청(8번)에 들어가는 내용 — 코드 확인

`vision_bundle.mjs`(1.3.0, 압축된 코드)에서 찾은 구조:
- 로거 클래스가 이벤트를 모아 **60초마다**(`setInterval(…, 6e4)`) 한꺼번에 보낸다. 주소는 코드에 고정된 `https://odml.pa.googleapis.com/v1/log`, 형식은 protobuf(`Content-Type: application/x-protobuf`), 헤더 `x-goog-api-key`에는 **MediaPipe wasm 안에 들어 있는 값**(`Ra()`가 돌려주는 값)이 들어간다. **이 앱의 Gemini 키는 MediaPipe에 넘기지 않으므로 이 요청에 들어가지 않는다.**
- 로거가 만들 때 넣는 정보(코드에서 읽음):
  - 작업 종류 번호(FaceLandmarker = 16), 실행 모드 번호(VIDEO = 12)
  - 기기 종류 번호: `navigator.userAgent`로 Android/iOS/Windows/Mac/Linux 중 하나를 숫자로(사용자 에이전트 문자열 전체를 보내는 코드는 찾지 못함)
  - 라이브러리 버전 문자열 "1.3.0", 실행 환경 번호(WEB = 4), 빈 문자열 칸 3개
- 이벤트로 쌓는 숫자:
  - 초기화 이벤트: 실행 모드, 초기화에 걸린 시간(ms)
  - 추론 통계(최소 30초 간격): 처리 횟수, 지연 시간 합계·최대값, 끝나지 않은 요청 수, 경과 시간, 오류 관련 카운터 2개
  - 종료 이벤트: 위 통계 요약
- **영상 프레임, 이미지, 랜드마크 좌표, 블렌드셰이프 값을 이 로거에 넘기는 코드는 찾지 못했다.** 로거에 들어가는 값은 위의 번호·버전·시간·횟수뿐이다.
- 전송 실패 처리: `fetch`를 `try/catch`로 감싸고, 실패하면 오류 상태로 표시한 뒤 쌓인 이벤트를 버리고 60초 타이머를 멈춘다. 예외를 다시 던지지 않는다. → **차단해도 얼굴 인식 기능은 영향을 받지 않는 구조다.**

## 3. 적용한 제한 (index.html 메타 CSP)

```
connect-src 'self' https://generativelanguage.googleapis.com
            https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/
            https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
```
- `connect-src`만 제한했다. `script-src`, `style-src`, `font-src` 등은 지정하지 않아 기존과 같다(라이브러리·Chart.js·글꼴 로딩에 영향 없음).
- jsDelivr는 MediaPipe 1.3.0 경로만, 모델은 쓰는 파일 하나만 허용했다. `js/vision.js`의 `MP_VERSION`·`MODEL_URL`을 바꾸면 CSP 주소도 같이 바꿔야 한다(코드 주석에 적어 둠).
- 예상 동작: 카메라 켜기 → wasm(6번)·모델(7번) 내려받기 허용 → 랜드마크·6감정 정상. 60초쯤 지나 로거가 8번을 보내려 하면 브라우저가 막고, 콘솔에 **"Refused to connect to 'https://odml.pa.googleapis.com/v1/log' because it violates … connect-src"** 같은 CSP 위반 메시지가 한 번 뜬다. 이 메시지는 정상이다(의도한 차단). 로거는 그 뒤 전송을 멈춘다.
- 구름이 채팅·마음 이름 붙이기 요약·연결 진단(1·2·3번)은 허용 주소라 영향 없음.

## 4. 확인 못 한 것 (확신 없음)
- **실제 브라우저에서 CSP 적용 후 카메라·랜드마크·6감정·챗봇이 정상인지는 직접 실행해 보지 못했다**(이 환경에서 브라우저 실행이 허용되지 않음). 위 판단은 코드 검토 결과다. 사용자 확인이 필요하다: Network 탭에서 8번이 "(blocked:csp)"로 보이고 나머지는 200인지.
- wasm 바이너리(약 15MB) 내부 코드는 문자열만 검색했다. wasm 안에서 직접 네트워크를 쓰는 코드는 보통 JS 쪽(`fetch`)을 거치므로 위 JS 검사로 대부분 잡히지만, wasm 내부 동작 전체를 확인한 것은 아니다.
- 로거 protobuf의 일부 칸(오류 카운터 2개, 빈 문자열 칸 3개)의 정확한 의미는 압축된 코드라 확인하지 못했다. 숫자·빈 문자열만 들어가는 것은 확인했다.
- 메타 CSP는 `<meta>` 태그 뒤에 불러오는 자원부터 적용된다. 그래서 `<head>` 맨 앞(문자 인코딩 바로 뒤)에 두었다.

## 5. 무료 API 한도와 호출 예산 (8단계 보정, 2026-12-12)

무료 API 한도(RPM 5, RPD 20) 때문에 호출 예산 관리와 오프라인 폴백을 설계했다. 사용자가 AI Studio "비율 제한" 페이지에서 무료 등급 한도가 모델당 분당 5회·하루 20회이고 일일 한도가 태평양 시간 자정에 초기화된다는 것을 확인했고, 이 숫자로는 시연·테스트 중 한도를 넘기기 쉽다. 그래서 `js/quota.js`가 모델별로 지난 60초 요청 수(상한 4회)와 오늘 요청 수(상한 18회, 날짜는 America/Los_Angeles 기준)를 세고, 여유가 있는 모델만 부르며, 여유가 없으면 Gemini를 부르지 않고 미리 쓴 오프라인 답변·템플릿 정리로 이어 간다(안내: "오늘 무료 AI 호출 한도를 거의 다 썼어요. 오프라인 모드로 이어 갈게요" / "잠깐 쉬어 갈게요"). 429(일일 한도)를 받으면 그 모델의 오늘 카운터를 바로 상한으로 올린다. 윤리 측면에서는 localStorage에 모델 이름·날짜·횟수만 저장하고 키·글 내용·시각 기록은 저장하지 않으며, 한도 때문에 AI가 빠져도 위기 안내(109·1577-0199)와 공감 우선 답변은 오프라인 경로에서 그대로 동작하게 했다. 카운터는 이 브라우저의 요청만 세므로 다른 기기에서 같은 키를 쓰면 실제 사용량과 다를 수 있다.
