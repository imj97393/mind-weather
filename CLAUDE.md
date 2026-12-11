# CLAUDE.md — 「마음 날씨」 감성컴퓨팅 기말 과제

이 저장소는 「바이브코딩을 활용한 멀티모달 웹 기반 능동적 정서 인터랙션 AI 프로젝트」다.
**설계는 PLAN.md를 따른다.** 기능, 변수 이름, 이론 연결은 PLAN.md와 같게 쓴다. 바꿔야 하면 먼저 사용자에게 묻는다.
마감: 2026-12-13. 제출물: 기획서(DOCX/PDF, 15쪽 이내), GitHub Pages 주소, 시연 영상(2분 내외).

## 1. 기술 규칙 (이 범위 밖의 기술은 쓰지 않는다)
- 정적 웹앱: HTML5, CSS3, JavaScript(ES2020+). 빌드 도구(React, Vue, npm 빌드) 쓰지 않는다.
- 허용 CDN: MediaPipe Tasks Vision(Face Landmarker), Chart.js, Google Fonts. 그 밖의 라이브러리는 이유를 말하고 허락받는다.
- LLM: Google Gemini API(REST, 브라우저에서 직접 호출). 모델 이름은 설정 상수 하나로 관리한다. 최신 Flash 계열을 쓰되, 모델 이름은 공식 문서로 확인한다.
- 파일 구조: `index.html`, `css/`, `js/`(모듈별: vision, emotion, chat, focus, tools, timeline, ui), `data/`(시 데이터 등), `docs/`(스크린샷), `PLAN.md`, `README.md`, `.nojekyll`
- GitHub Pages(main, root)에서 설치 없이 PC Chrome/Edge에서 동작해야 한다. 휴대폰은 화면이 깨지지 않을 정도로만 대응한다.

## 2. 보안·윤리 규칙 (위반 시 큰 감점)
- **API 키, 토큰을 코드·저장소·커밋에 절대 넣지 않는다.** 키는 화면 입력 → sessionStorage(기본)/localStorage(사용자 선택). 예시 키도 쓰지 않는다.
- **웹캠 영상·이미지·랜드마크 좌표를 외부로 보내지 않는다.** Gemini에는 정서 숫자 변수와 사용자가 쓴 텍스트만 보낸다.
- 카메라는 사용자 동의 후에만 켠다. 카메라 끄기, 기록 삭제 버튼을 둔다.
- 면책 문구("전문 의료·심리 상담을 대체하지 않음")를 항상 보이는 곳에 둔다.
- 위기 표현(자해 등)이 있으면 공감 후 전문 기관 안내. 진단·의학적 판단을 하지 않는다.
- 저작권: 음원·이미지·캐릭터를 외부에서 가져오지 않는다. 캐릭터와 소리는 CSS/SVG/Web Audio로 직접 만든다. 시 데이터는 저작권이 끝난 작품만 쓴다.

## 3. 구현 규칙
- 영상 루프는 requestAnimationFrame, 감지는 프레임을 건너뛰어도 되게 만든다(성능). 시를 바꾸듯 화면 전환 시 1초 안에 반응.
- 모든 정서 상태는 하나의 상태 객체(예: `state.emotion = {currentEmotion, probs, confidence, valence, arousal, weather, focusState, textEmotion, textValence, occType, isIncongruent, persona}`)로 관리하고, UI·프롬프트·로그가 이것만 읽는다.
- Gemini 호출 실패, 키 없음, 카메라 거부, 얼굴 없음 상황에서 화면이 깨지지 않고 안내 문구를 보여 준다.
- 기능을 추가할 때마다 브라우저 콘솔 오류가 없는지 확인하는 방법을 알려 준다.
- 큰 수정 전에는 계획을 먼저 보여 주고 확인받는다. 커밋 메시지는 한국어로 짧게. push는 사용자가 요청할 때만.
- **세션을 시작하면 `notes/progress.md`부터 읽는다.** 각 단계가 끝날 때마다 `notes/progress.md`(완료 단계·커밋·한계·남은 단계)를 갱신한다.
- 작업마다 `notes/ai_usage.md`에 날짜, 한 일, 사용자가 결정한 것을 기록한다(기획서의 "AI 활용 범위와 본인 설계 기여도" 자료).

## 4. 평가 기준 (항상 염두)
1. 기획·정서 모델링 25: 페르소나 구체성, 정서 이론(V-A 2D, 불일치)의 알고리즘·UI 반영
2. 프롬프트·정서 인터랙션 30: 감정 변수 동적 System Prompt, 상태·불일치별 말투 변화, 맞춤 콘텐츠, 시계열 추적(Affective Loop)
3. 구현 완성도 25: MediaPipe + Gemini 안정 동작, UI/UX, GitHub Pages 배포
4. 윤리·보고서·시연 20: 온디바이스 처리, 면책, 자체 테스트 분석, 보고서, 2분 영상
기획서 5장 스크린샷 3장면: ① 랜드마크 오버레이 + 2D 정서 매핑 ② 불일치 감지 + 공감 대화 ③ 정서 전환 도구 + 타임라인.
교수님 지시: **예시 웹과 똑같이 만들지 말 것.** 날씨 컨셉, 집중 모드, 캐릭터, 시 처방으로 차별화한다.
