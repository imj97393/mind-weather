# 외부 전송 감사: 라이브러리와 앱이 보내는 요청 목록

작성: 2026-12-12 (8단계 보정). 공개 가능한 문서이며 키·개인정보는 없다.
확인 방법: 앱 코드(`js/*.js`) 검색, MediaPipe Tasks Vision 1.3.0 배포 파일(`vision_bundle.mjs`, `wasm/vision_wasm_internal.js`, `wasm/vision_wasm_internal.wasm`)을 내려받아 코드에서 네트워크 호출(fetch, XMLHttpRequest, sendBeacon, WebSocket)을 찾아 읽음. 사용자가 브라우저 Network 탭에서 본 기록(`odml.pa.googleapis.com/v1/log`, POST, 200, 20 byte)과 대조함.
**실제 브라우저에서 CSP 적용 뒤 동작은 아직 확인하지 않았다**(아래 "확인 못 한 것").

## 1. 요청 목록

| # | 주소 | 누가 | 용도 | 보내는 내용 | 막았나 |
|---|---|---|---|---|---|
| 1 | `https://generativelanguage.googleapis.com/v1beta/models/{모델}:generateContent` (POST) | 앱 `js/chat.js` | 구름이 답변, 마음 이름 붙이기 요약, 응원 한마디(10단계), 연결 진단 ④ | 동적 System Prompt(감정 이름·V·A·날씨 같은 숫자 변수), 사용자가 쓴 글, 최근 대화. 마음 이름 붙이기에서는 "구름이에게 정리 받기"를 눌렀을 때만 상황·생각 글과 고른 감정 이름. 키는 `x-goog-api-key` 헤더. **영상·이미지·랜드마크 좌표는 넣지 않음**(코드 확인) | 허용 |
| 2 | `https://generativelanguage.googleapis.com/v1beta/models?pageSize=…`, `…/models/{모델}` (GET) | 앱 `js/chat.js` 모델 이름 확인·연결 진단 ①②③ | 서버 도달·키 확인, 첫 요청 전과 연결 진단 ③에서 모델 목록(최대 3쪽, 생성 호출 예산에 세지 않음)으로 후보 5개의 정확한 이름 확인 | 본문 없음, 키 헤더만 | 허용 |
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
10단계 음악 분위기 추천의 YouTube 링크(`https://www.youtube.com/results?search_query=…`)는 사용자가 누를 때만 새 탭으로 여는 일반 링크(`<a target="_blank" rel="noopener noreferrer">`, referrer 없음)라 앱의 요청이 아니다. 검색어(분위기 이름)만 담기고, 임베드·API·외부 스크립트는 없다.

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

## 5. 무료 API 한도와 호출 예산 (8단계 보정, 2026-12-12 갱신: 모델 5개 순환·소진 시각 저장)

무료 API 한도 때문에 호출 예산 관리와 오프라인 폴백을 설계했다. 사용자가 AI Studio "비율 제한" 페이지를 직접 스크롤해 모델별 무료 한도를 확인했다: gemini-3.5-flash-lite·3.1-flash-lite는 분당 15·하루 500, gemini-3.6-flash·3.8-flash는 분당 5·하루 20(RPM 5, RPD 20), Gemma 4 31B·26B는 분당 30·하루 14,400·분당 토큰 16K, 나머지(Gemini 4 Neon/Carbon/Argon, 2 Flash, 3.1 Pro 등)는 한도 0. 일일 한도는 태평양 시간 자정에 초기화된다. 그래서 하루 500회인 Flash-Lite를 기본 모델로, 품질이 좋은 3.8/3.6 Flash는 시연용 "응답 품질 우선" 모드에서 앞에 두고, Gemma 4 31B를 마지막 후보로 둔 5개 순환 구조를 만들었다(Hydrogen은 쓰지 않음). 모델 이름은 추측하지 않고 실행 중 모델 목록 GET으로 확인한다. `js/quota.js`가 모델별로 실제 한도의 약 80~90%인 상한(Flash-Lite 분당 12·하루 450, Flash 4·18, Gemma 24·12,000, 입력이 크면 분당 12)을 지키고, 일일 한도 429를 받으면 retryDelay로 "다시 쓸 수 있는 시각"을 계산해 저장해서 새로고침해도 그 시각 전에는 부르지 않으며, 한도 0이 확인된 모델은 영구 제외한다. 쓸 수 있는 모델이 없으면 Gemini를 부르지 않고 미리 쓴 오프라인 답변·템플릿 정리로 이어 간다. 윤리 측면에서는 localStorage에 모델 이름·날짜·횟수·시각만 저장하고 키·글 내용은 저장하지 않으며, 응답한 모델 이름은 개발용 패널에만 보여 준다. 어떤 모델이 답하든 같은 System Prompt(공감 우선, 진단 금지, 위기 시 109·1577-0199 안내)를 쓰고, systemInstruction을 받지 않는 모델에는 같은 프롬프트를 첫 메시지 앞에 붙여 보낸다. 한도 때문에 AI가 빠져도 위기 안내와 공감 우선 답변은 오프라인 경로에서 그대로 동작한다. 카운터는 이 브라우저의 요청만 세므로 다른 기기에서 같은 키를 쓰면 실제 사용량과 다를 수 있다.

## 6. 집중 상태 판정 (9-1단계, 2026-12-12)

**보내는 것·남기는 것**
- MediaPipe 옵션 `outputFacialTransformationMatrixes`를 켰다(머리 각도용 4×4 행렬). 행렬 숫자 16개에서 pitch·yaw·위치 4개만 계산하고, 행렬 자체는 저장하지 않는다. 새 외부 요청은 없다(CSP 그대로).
- `js/focus.js`가 메모리에 남기는 것: 최근 60초 프레임 기록(시각·간격·얼굴 있음·감김 여부·숙임 여부·yaw·위치 — 숫자와 참/거짓만, Node 테스트로 필드 확인), 최근 5분 하품·자리 비움·혼란 신호 시각. 영상·이미지·랜드마크 좌표는 받지 않는다. 카메라를 끄면 모두 지운다.
- 마음 일지에는 1초마다 집중상태(한국어 라벨)·집중점수, 혼란 신호 이벤트(유지 초·5분 횟수)만 남는다. Gemini에는 System Prompt의 숫자·라벨(집중 상태, 점수, 혼란 신호 횟수)만 간다.

**알려진 한계 (추정일 뿐, 측정이 아님)**
- **책 읽기 고개 숙임:** 아래를 보면 눈꺼풀이 내려와 eyeBlink가 오른다. 그래서 고개 숙임만으로는 졸음으로 보지 않고, 숙였을 때는 눈 감김 문턱을 0.5 → 0.75로 올렸다. 그래도 깊이 숙이고 오래 읽으면 졸림으로 잘못 나올 수 있다. 반대로 고개를 숙이고 조는 사람은 늦게 잡힐 수 있다.
- **안경·조명·각도:** 안경 반사, 어두운 조명, 카메라가 아래·옆에 있으면 eyeBlink·eyeSquint 값이 흔들린다. 기준선 보정(무표정 2초)으로 사람별 차이는 줄이지만, 보정 뒤 조명이 바뀌면 "기준선 다시 맞추기"가 필요하다. 눈이 원래 가는 사람도 기준선으로 보정하지만 완전하지 않다.
- **표정 연기 가능:** 눈을 일부러 감거나 찌푸리면 상태가 바뀐다. 평가·감시 용도로 쓰면 안 되고, 사용자 본인의 판단 보조용이다.
- **혼란 신호 ≠ 이해도:** 눈썹 찌푸림(AU4) + 눈 가늘게 뜸(AU7)은 집중해서 노려볼 때, 눈이 부실 때, 화가 날 때도 나온다. 화면·코드·프롬프트에서 "이해도"라고 부르지 않고 "혼란 신호"라고만 부르며, 구름이에게도 "이해 못 했다"고 단정하지 말라고 지시했다.
- **pitch 부호·행렬 배열 순서 미확인:** 공식 문서가 행렬 data의 행/열 우선을 적지 않아 이동 성분 위치로 판단한다. 고개를 숙였을 때 pitch가 +인지 실제 카메라로 확인해야 한다(`PITCH_DOWN_SIGN`).
- 머리 위치 단위(약 cm)와 산만 문턱(yaw 표준편차 7°, 위치 3)은 실제 데이터로 맞추지 않은 초안이다.
- 졸림·자리 비움 판정은 진단이 아니다. 깨우는 친구형은 야단치거나 자책하게 하지 않고, 수면·건강을 진단하지 않는다.

## 7. 위험 점수와 구름이 개입 (9-3단계, 2026-12-12)

**보내는 것·남기는 것**
- 새 외부 요청 없음(CSP 그대로). 위험 점수·개입 결정은 `js/risk.js`·`js/intervention.js`가 이 브라우저 안에서 마음 일지의 숫자(1초 로그의 표정 V·집중상태, 자리 비움·혼란 신호·불일치 횟수)로만 계산한다. **Gemini System Prompt에 위험 점수를 넣지 않았다.**
- 마음 일지(메모리)에 1초마다 위험점수(실제 신호만)·위험점수(시뮬레이션)와 ☁️ 개입 이벤트(단계·말투·주원인·점수·시뮬레이션 여부, 구름이가 보여 준 문구)만 남는다. 사용자 글은 없다.
- localStorage에는 `mw_intervention_off`(끄기, '1')와 `mw_intervention_notice`(처음 안내 봄, '1')만 저장한다.

**윤리 장치**
- 진단이 아니라 "지금 조금 힘들어 보이는 정도의 추정"이라고 점수 옆에 늘 적는다. 문구에서 판단·평가·진단 표현을 빼고(Node 테스트로 금지 표현 검사), 질문은 최대 1개.
- 처음 한 번 안내: "구름이는 내 컴퓨터 안의 숫자로만 상태를 추정해요. 진단이 아니고, 기록은 저장되지 않아요. 언제든 끌 수 있어요." 개인정보 안내(동의 창)에도 한 줄 추가.
- 끄기 토글은 집중 모드와 마음 날씨 탭 양쪽. 끄면 표정·말풍선이 멈추고 점수만 계산한다.
- 감시처럼 느껴지지 않게: 5분 쿨다운, 세션당 말풍선 4회, 닫으면 15분 쉬기, 휴식 중·판단 보류·자리 비움 중에는 말하지 않음.
- **위기 안내(109·1577-0199)는 `crisis.js`의 글 검사 그대로이고 위험 점수와 연결하지 않았다.** 점수가 높아도 위기 안내를 띄우지 않는다.

**알려진 한계**
- 가중치·정규화 기준은 AI 초안이라 실제 사용자 자료로 맞추지 않았다. 표정 연기·조명·책 읽기 자세에 따라 점수가 흔들린다. 점수는 원인이 아니라 신호의 합이다.

## 8. 마음 전환 도구 (10단계, 2026-12-12)
- **응원 한마디**만 Gemini를 부를 수 있다(1번 요청). 보내는 것은 고정 System Prompt + 날씨 이름·표정 감정 이름·쾌/각성 숫자(소수 둘째 자리)·집중 상태 이름뿐이다(`toolpicks.js` `cheerUserText`, Node 테스트로 다른 칸이 없음을 확인). 얼굴 영상·좌표·사용자 글은 없다. 키 없음·오프라인 강제·절약 모드·한도 소진이면 요청하지 않고 준비된 문구를 쓴다. 한 번 켤 때 최대 3번, 같은 호출 예산(`quota.js`)을 쓴다.
- 호흡 가이드·음악 분위기·마음 색·간식은 외부 요청이 없다(인터넷 없이 동작). 사용자 자유 글을 받지 않아 위기 표현 처리 경로가 필요 없다.
- 음악 링크는 누를 때만 외부 사이트(YouTube 검색 결과)로 이동한다는 안내를 카드와 개인정보 안내(동의 창)에 적었다. 특정 곡·가수 이름은 넣지 않았다.
- 마음 일지에는 도구 이름·시작/종료·중간에 그만둠 여부·짧은 상세(호흡 방식과 횟수, Gemini/준비된 문구 횟수, 연 음악 분위기 이름, 마음 색·간식 이름)만 남는다.


## 9. 11단계 최종 감사 (2026-12-12)

### 9-1 외부 요청과 CSP 대조
검색 대상: `index.html`, `js/`, `css/`에서 fetch·XHR·sendBeacon·WebSocket·EventSource·동적 import·`.src=`·`window.open`·`https://`·`url()`·`@import`.
CSP는 `connect-src`만 지정한다. 따라서 스크립트·스타일·글꼴·이미지·링크는 CSP로 막히지 않는다.

| 대상 | 방식 (위치) | 허용 목록 | CSP 적용 | 배포에서 막히나 | 확인 |
|---|---|---|---|---|---|
| 자기 도메인 (css, js, 파비콘 data:) | link·script·import (`index.html`) | 자기 도메인 | 'self' | 아니오 | Pages에서 200 |
| `generativelanguage.googleapis.com` | fetch 3곳 (`js/chat.js`) | Gemini | connect-src 허용 | 아니오 | 코드 확인 (실제 호출은 11단계에서 안 함) |
| `cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/` | 동적 import, wasm (`js/vision.js`) | MediaPipe CDN | connect-src 경로 일치 | 아니오 | bundle·wasm 로더·wasm 200 |
| `storage.googleapis.com/…/face_landmarker.task` | MediaPipe fetch (`js/vision.js`) | MediaPipe 모델 | connect-src 파일 일치 | 아니오 | 200 |
| `cdn.jsdelivr.net/npm/chart.js@4.6.3/…` | script + SRI (`index.html`) | Chart.js CDN | 해당 없음(script) | 아니오 | 200, SRI 해시 일치 |
| `fonts.googleapis.com`, `fonts.gstatic.com` | preconnect·stylesheet (`index.html`) | Google Fonts | 해당 없음(style·font) | 아니오 | CSS 200 |
| `www.youtube.com/results` | 누를 때만 여는 링크 (`js/toolpicks.js`) | 클릭 시 YouTube | 해당 없음(링크) | 아니오 | 코드 확인 |
| `odml.pa.googleapis.com/v1/log` | MediaPipe 내부 로거 | **허용 목록 밖** | **차단** | 의도한 차단 | 1~4절 |

`http://www.w3.org/2000/svg`는 SVG 이름공간 문자열이라 요청이 아니다. XHR·sendBeacon·WebSocket·EventSource는 앱 코드에 없다. 허용 목록 밖의 앱 요청은 찾지 못했다.

### 9-2 키·개인정보 노출
- 추적 파일 전체와 `git log --all -p`에서 AIza·sk-·GitHub 토큰·ya29·AKIA·개인 키·Slack·AQ. 패턴: **0건.**
- 파일 내용(현재·히스토리의 추가/삭제 줄)의 이메일 주소: 0건.
- **커밋 작성자 정보에는 개인 Gmail 주소가 들어 있다**(Git 설정값). 공개 저장소면 누구나 볼 수 있다. 히스토리는 고치지 않았다.
- `console.*`는 오류 객체와 고정 문구만 찍는다. 키는 요청 헤더로만 나가고 URL에 붙지 않는다. 서버 오류 문구는 `sanitize()`로 키를 가린다. CSV에는 키·글이 없다.

### 9-3 공개 금지 파일
`course_materials/`, `notes/course_summary.md`, `docs/`, `notes/image/`는 `.gitignore`에 있고, 현재 추적되지 않으며 **히스토리에도 추적된 적이 없다.**

### 9-4 면책·동의·철회
- 면책 문구: 상단 고정 표시줄(첫 화면), 하단(`footer`), 동의 창. 하단과 동의 창 문구는 11단계에서 추가했다.
- 동의 철회(`withdrawConsent`): 확인 창 → `stopCamera()`(트랙 stop, 집중 판정 기록 삭제) → `mw_consent` 삭제 → `resetJournal()`(로그·이벤트·대기 이벤트·집중 요약 삭제). 코드로 확인했고 화면에서 눌러 보지는 않았다.
- **고친 것:** 동의 다시 보기에서 "카메라 없이 시작"을 누르면 상태는 "동의 안 함"인데 카메라는 계속 켜져 있었다. 이제 끈다.
- **남는 것:** 철회해도 구름이 대화 창의 글과 대화 기록(메모리), API 키는 지우지 않는다(철회 대상은 카메라 동의와 마음 일지). 새로고침하면 대화는 사라지고, 키는 "삭제" 버튼으로 지운다.

### 9-5 위기 표현 (`tests/crisis.test.mjs`, 가짜 저장소·DOM·fetch)
- 채팅(키 없음·있음), 감정 사전 "구름이에게 정리 받기", "AI 없이 정리하기": 109·1577-0199 안내, 요청 0건. 통과.
- **고친 것:** 채팅은 키가 있으면 위기 표현도 Gemini로 보낸 뒤 안내를 덧붙였다(설계 "AI로 보내지 않는다"와 달랐다). 이제 보내지 않고, 그 글은 다음 요청의 대화 문맥에도 넣지 않는다.
- 위험 점수 100이어도 109를 띄우지 않고, `risk.js`·`intervention.js`·`riskview.js`는 `crisis.js`를 쓰지 않는다. 통과.

### 9-6 배포 점검
- `index.html`은 저장소 루트, `.nojekyll` 있음. css·js·import 경로는 모두 상대 경로이고 파일 이름 대소문자가 일치한다.
- 127.0.0.1·localhost에서만 동작하는 코드는 없다(`js/vision.js`의 localhost는 안내 문구). 카메라는 `isSecureContext` 검사를 하며 Pages는 HTTPS다.
- 확인 못 한 것: 실제 Pages 화면, 실제 카메라·MediaPipe 동작, 실제 Gemini 응답.
