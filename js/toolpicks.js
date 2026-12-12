// 10단계 정서 전환 도구의 고르기 규칙과 문구 풀 (순수 함수, DOM·네트워크 없음 → Node 테스트: tests/toolpicks.test.mjs)
// 호흡 단계 계산, 응원 문구 고르기·Gemini 한 줄 검사, 음악 분위기 3가지, 오늘의 마음 색·공부 간식.
// 문구·매핑·색은 AI 초안이다(notes/ai_usage.md 10단계 "검토 필요" 표). 진단·치료·의학적 효능 표현은 쓰지 않는다.

export const WEATHER_KEYS = ['sunny', 'breeze', 'rain', 'storm', 'fog'];
const WEATHER_KO = { sunny: '햇살', breeze: '산들바람', rain: '비', storm: '폭풍', fog: '안개' };
const FOCUS_KO = { focused: '집중', drowsy: '졸림', away: '자리 비움', restless: '산만', unknown: '알 수 없음' };

// 화면·테스트 공통 금지어: 진단·치료·의학적 효능처럼 들리는 말
export const FORBIDDEN_WORDS = [
  '진단', '치료', '우울증', '불안장애', '불안 장애', '공황', '장애', '질환', '증후군', '처방', '병원', '약을',
  '효능', '효과가', '세로토닌', '도파민', '호르몬', '혈당', '면역', '해독', '집중력 향상', '뇌 건강', '두뇌', '스트레스 해소',
  '틀림없', '반드시', '해야 해요', '해야 합니다',
];
export const hasForbidden = (text) => FORBIDDEN_WORDS.some((w) => String(text).includes(w));
// 존댓말(해요체·합니다체) 끝맺음
export const isPolite = (text) => /(요|니다|세요|까요)[.!?~…☺️🙂😊🌱☁️✨🌧️🌤️⛈️🌫️🍃\s]*$/u.test(String(text).trim());

/* ---------- 1) 호흡 가이드 ---------- */
export const BREATH_PATTERNS = {
  '478': { id: '478', label: '4-7-8', inhale: 4, hold: 7, exhale: 8, rounds: 4 },
  '446': { id: '446', label: '4-4-6 (더 짧게)', inhale: 4, hold: 4, exhale: 6, rounds: 4 },
};
export const PHASE_TEXT = { inhale: '코로 천천히 들이쉬어요', hold: '잠깐 숨을 멈춰요', exhale: '입으로 길게 내쉬어요' };
export const HIGH_AROUSAL_A = 0.5; // 햇살에서 이 각성 이상이면 "과각성"으로 보고 짧은 4-4-6도 고를 수 있게

// 각성이 높을 때(폭풍, 또는 햇살 + A ≥ 0.5)만 4-4-6을 함께 보여 준다. 그 밖에는 4-7-8 하나.
export function isHighArousal({ weather, arousal } = {}) {
  if (weather === 'storm') return true;
  return weather === 'sunny' && typeof arousal === 'number' && arousal >= HIGH_AROUSAL_A;
}
export function breathOptions(ctx) {
  return isHighArousal(ctx) ? [BREATH_PATTERNS['478'], BREATH_PATTERNS['446']] : [BREATH_PATTERNS['478']];
}
export const cycleSeconds = (p) => p.inhale + p.hold + p.exhale;
export const totalSeconds = (p) => cycleSeconds(p) * p.rounds;

// 시작 뒤 경과 ms → { done, round(1부터), phase, phaseSec(이 단계 길이), remaining(이 단계 남은 초, 올림), progress(0~1 전체) }
export function breathPhaseAt(p, elapsedMs) {
  const total = totalSeconds(p);
  const s = Math.max(0, elapsedMs / 1000);
  if (s >= total) return { done: true, round: p.rounds, phase: null, phaseSec: 0, remaining: 0, progress: 1 };
  const cyc = cycleSeconds(p);
  const round = Math.floor(s / cyc) + 1;
  const inCycle = s - (round - 1) * cyc;
  let phase = 'inhale'; let start = 0; let len = p.inhale;
  if (inCycle >= p.inhale + p.hold) { phase = 'exhale'; start = p.inhale + p.hold; len = p.exhale; }
  else if (inCycle >= p.inhale) { phase = 'hold'; start = p.inhale; len = p.hold; }
  return { done: false, round, phase, phaseSec: len, remaining: Math.max(1, Math.ceil(start + len - inCycle - 1e-9)), progress: s / total };
}

/* ---------- 2) 응원 한마디 ---------- */
// 날씨별 6개 + 집중 상태(졸림·산만)별 6개. 존댓말, 질문은 넣지 않음, 진단·훈계 없음.
export const CHEER_POOL = {
  sunny: [
    '지금 흐름이 참 좋아 보여요. 이 리듬 그대로 한 걸음만 더 가 봐요.',
    '오늘 쌓은 만큼 분명히 남고 있어요. 잘하고 있어요.',
    '기분 좋은 에너지가 느껴져요. 중간에 물 한 모금도 챙겨요.',
    '햇살 같은 컨디션이네요. 어려운 부분도 지금이라면 해 볼 만해요.',
    '여기까지 온 나를 한 번 칭찬해 줘요. 충분히 그럴 만해요.',
    '좋은 기세예요. 다만 너무 달리지 말고 숨도 고르면서 가요.',
  ],
  breeze: [
    '차분하게 잘 이어 가고 있어요. 지금 속도면 충분해요.',
    '잔잔한 마음이 공부하기 딱 좋은 날씨예요.',
    '서두르지 않아도 괜찮아요. 한 문제씩 천천히 가요.',
    '편안한 지금을 그대로 즐겨도 좋아요.',
    '조용히 쌓이는 시간도 다 내 실력이 되고 있어요.',
    '마음이 가벼울 때 정리해 두면 나중에 큰 힘이 돼요.',
  ],
  rain: [
    '오늘은 마음에 비가 조금 내리는 날 같아요. 그래도 여기 앉아 있는 것만으로 대단해요.',
    '힘든 날에는 작은 한 걸음도 충분히 큰 걸음이에요.',
    '지금 기분이 가라앉아 있어도 괜찮아요. 천천히 해도 돼요.',
    '잠깐 쉬어 가도 아무도 뭐라 하지 않아요. 나에게 조금 다정해져요.',
    '비는 언젠가 그쳐요. 오늘은 할 수 있는 만큼만 해요.',
    '여기까지 버틴 나에게 따뜻한 차 한 잔 같은 말을 건네요. 수고했어요.',
  ],
  storm: [
    '마음이 많이 바쁜 것 같아요. 숨 한 번 길게 내쉬고 시작해요.',
    '한꺼번에 다 하지 않아도 괜찮아요. 지금은 딱 하나만 골라요.',
    '긴장되는 건 그만큼 잘하고 싶다는 뜻이기도 해요.',
    '어깨에 힘이 들어가 있다면 살짝 풀어 줘요. 천천히 가도 돼요.',
    '폭풍도 지나가요. 지금 할 수 있는 작은 일부터 해요.',
    '조급한 마음이 들 때는 잠깐 멈추는 것도 좋은 선택이에요.',
  ],
  fog: [
    '지금 마음이 잘 안 보여도 괜찮아요. 천천히 시작해요.',
    '오늘도 자리에 앉은 나, 그것만으로 첫 단추는 끼웠어요.',
    '안개가 낀 날엔 가까운 한 걸음만 보면 돼요.',
    '어떤 하루든 여기까지 온 나를 응원해요.',
    '작게 시작해도 괜찮아요. 시작이 반이에요.',
    '지금 이 순간에 할 수 있는 만큼이면 충분해요.',
  ],
  drowsy: [
    '눈꺼풀이 무거워 보여요. 기지개 한 번 쭉 켜고 다시 해 봐요.',
    '졸릴 땐 물 한 잔 마시고 창문을 잠깐 열어 봐요.',
    '피곤한 몸으로도 여기까지 해낸 게 대단해요.',
    '자리에서 일어나 1분만 걸어 보고 와요. 다시 맑아질 거예요.',
    '어깨를 몇 번 돌리고 크게 숨 쉬어요. 조금 깨어날 거예요.',
    '오늘 많이 애썼어요. 잠깐 눈을 감고 쉬었다 가도 괜찮아요.',
  ],
  restless: [
    '마음이 여기저기 흩어져 있다면 지금 할 일 하나만 적어 봐요.',
    '휴대폰을 잠깐 뒤집어 두고 5분만 해 봐요.',
    '집중이 잘 안 되는 날도 있어요. 짧게 끊어서 해도 괜찮아요.',
    '천천히 숨을 고르고 다음 한 줄에만 마음을 모아 봐요.',
    '딴생각이 나는 건 자연스러워요. 다시 돌아온 것만으로 잘했어요.',
    '목표를 아주 작게 줄여 봐요. 한 문제면 충분해요.',
  ],
};

// 집중 상태가 졸림·산만이면 그 풀, 아니면 날씨 풀
export function cheerPoolKey({ weather, focusState } = {}) {
  if (focusState === 'drowsy' || focusState === 'restless') return focusState;
  return WEATHER_KEYS.includes(weather) ? weather : 'fog';
}
// 같은 문구 연속 금지: 직전 문구(last)는 빼고 고른다. rand는 테스트용으로 바꿀 수 있다.
export function pickCheer(ctx, last = null, rand = Math.random) {
  const pool = CHEER_POOL[cheerPoolKey(ctx)];
  const choices = pool.filter((s) => s !== last);
  return choices[Math.floor(rand() * choices.length) % choices.length];
}

// Gemini에 보내는 값: 날씨·감정 이름·V/A·집중 상태 숫자뿐 (얼굴 영상·좌표·사용자 글 없음)
export const CHEER_PROMPT = [
  '[역할] 너는 시험기간 대학생의 공부 메이트 "구름이"다. 전문 상담가가 아니다.',
  '[할 일] 아래 정서 숫자에 어울리는 응원 한마디를 한 줄(15~45자)만 만든다.',
  '출력은 JSON 하나만: {"line": "..."} — 다른 글, 마크다운, 코드 블록은 쓰지 않는다.',
  '[규칙]',
  '1. 존댓말(해요체)만 쓴다. 질문은 하지 않는다.',
  '2. 진단·치료·의학적 표현을 쓰지 않는다. 마음 상태를 단정하지 않는다.',
  '3. 훈계하거나 "~해야 해요"라고 말하지 않는다. 탓하지 않는다.',
  '4. 기분이 가라앉아 있으면 위로를, 긴장이 높으면 차분함을, 졸리면 가볍게 깨우는 말을, 좋으면 지금 흐름을 응원한다.',
  '5. 목소리, 말투의 억양, 어조, 말하는 속도처럼 이 앱이 받지 않는 정보는 말하지 마. 사용자가 쓴 글의 내용과 표정 신호로만 말해.',
].join('\n');

const fmtNum = (x) => (typeof x === 'number' && Number.isFinite(x) ? x.toFixed(2) : '정보 없음');
export function cheerUserText({ weather, currentEmotion, valence, arousal, focusState } = {}) {
  return [
    `날씨: ${WEATHER_KO[weather] ?? '안개'}`,
    `표정 감정: ${currentEmotion ?? '정보 없음'}`,
    `쾌(V, -1~1): ${fmtNum(valence)}`,
    `각성(A, -1~1): ${fmtNum(arousal)}`,
    `집중 상태: ${FOCUS_KO[focusState] ?? '알 수 없음'}`,
  ].join('\n');
}

// Gemini 답 → 쓸 수 있는 한 줄이면 문자열, 아니면 null (형식·길이·존댓말·금지어·직전과 같음 검사)
export function parseCheerLine(text, last = null) {
  const raw = String(text ?? '').replace(/```(?:json)?/gi, '').trim();
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let line;
  try { line = JSON.parse(m[0])?.line; } catch { return null; }
  if (typeof line !== 'string') return null;
  line = line.replace(/\s+/g, ' ').trim();
  if (line.length < 5 || line.length > 80 || line.includes('\n')) return null;
  if (hasForbidden(line) || !isPolite(line) || line === last) return null;
  return line;
}

/* ---------- 3) 음악 분위기 추천 ---------- */
// 분위기·장르 검색어만 (특정 곡 이름·가수 이름 없음). 검색어는 "가사 없는" 쪽으로 붙인다.
export const MUSIC_MOODS = {
  warmAcoustic: { label: '따뜻한 어쿠스틱', icon: '🎸', why: '가라앉은 마음을 부드럽게 감싸 주는 분위기', query: '따뜻한 어쿠스틱 기타 연주 음악' },
  softPiano: { label: '잔잔한 피아노', icon: '🎹', why: '조용히 마음을 정리하기 좋은 분위기', query: '잔잔한 피아노 연주 공부 음악' },
  softJazz: { label: '부드러운 카페 재즈', icon: '☕', why: '포근한 카페에 앉아 있는 느낌', query: '부드러운 카페 재즈 연주 음악' },
  slowAmbient: { label: '느린 앰비언트', icon: '🌌', why: '긴장된 마음의 속도를 천천히 늦춰 주는 분위기', query: '느린 앰비언트 음악 가사 없는' },
  rainNature: { label: '빗소리·자연 소리', icon: '🌧️', why: '규칙적인 소리에 숨을 맞추기 좋아요', query: '빗소리 자연 소리 공부' },
  slowStrings: { label: '느린 현악 클래식', icon: '🎻', why: '길게 이어지는 소리로 마음을 고르는 분위기', query: '느린 현악 클래식 연주' },
  upbeatPop: { label: '경쾌한 팝 연주곡', icon: '🎶', why: '무거운 눈꺼풀을 가볍게 깨워 주는 분위기', query: '경쾌한 팝 연주곡 가사 없는 공부 음악' },
  brightFunk: { label: '밝은 펑크 그루브', icon: '🕺', why: '몸이 저절로 리듬을 타는 분위기', query: '밝은 펑크 그루브 연주 음악' },
  lofiBeats: { label: '로파이 비트', icon: '🎧', why: '흐름을 끊지 않고 배경에 깔리는 분위기', query: '로파이 비트 공부 음악' },
  focusClassical: { label: '집중용 클래식', icon: '🎼', why: '지금의 좋은 흐름을 차분히 이어 가는 분위기', query: '집중용 클래식 피아노 공부 음악' },
  brightAcoustic: { label: '산뜻한 어쿠스틱 연주', icon: '🍃', why: '편안한 마음을 그대로 지켜 주는 분위기', query: '산뜻한 어쿠스틱 연주 음악 가사 없는' },
};
export const DROWSY_A = -0.5; // 이 각성 이하(또는 집중 상태 졸림)면 "졸림" 세트
const MUSIC_SETS = {
  low: ['warmAcoustic', 'softPiano', 'softJazz'],        // 가라앉음 (−V, −A)
  tense: ['slowAmbient', 'rainNature', 'slowStrings'],   // 긴장 (−V, +A)
  drowsy: ['upbeatPop', 'brightFunk', 'lofiBeats'],      // 졸림
  bright: ['lofiBeats', 'focusClassical', 'upbeatPop'],  // 좋음 (+V, +A)
  calm: ['brightAcoustic', 'lofiBeats', 'softPiano'],    // 편안 (+V, −A)
  neutral: ['lofiBeats', 'softPiano', 'rainNature'],     // 정보 없음·중앙
};
export const MUSIC_SET_NAMES = { low: '가라앉은 마음', tense: '긴장된 마음', drowsy: '졸린 상태', bright: '좋은 흐름', calm: '편안한 마음', neutral: '지금 마음' };

export function musicSetKey({ valence, arousal, focusState } = {}) {
  if (focusState === 'drowsy' || (typeof arousal === 'number' && arousal <= DROWSY_A)) return 'drowsy';
  if (typeof valence !== 'number' || typeof arousal !== 'number' || Math.hypot(valence, arousal) < 0.15) return 'neutral';
  if (valence < 0) return arousal >= 0 ? 'tense' : 'low';
  return arousal >= 0 ? 'bright' : 'calm';
}
export function pickMusicMoods(ctx) {
  const key = musicSetKey(ctx);
  return { key, title: MUSIC_SET_NAMES[key], moods: MUSIC_SETS[key].map((id) => ({ id, ...MUSIC_MOODS[id] })) };
}
// YouTube 검색 결과 주소 (검색어만, 다른 정보 없음)
export const youtubeSearchUrl = (query) => `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;

/* ---------- 4) 오늘의 마음 색 · 공부 간식 ---------- */
// 색마다 견본 위 글자색(ink)을 정해 두고 WCAG 대비(4.5:1 이상)를 테스트로 확인한다.
export const MIND_COLORS = {
  sunny: [
    { name: '해바라기 노랑', hex: '#F6C945', ink: '#2B2100', why: '반짝이는 지금 기분을 닮은 밝은 색이에요.' },
    { name: '귤빛 주황', hex: '#F59E4C', ink: '#2A1600', why: '활기찬 에너지를 그대로 담은 색이에요.' },
  ],
  breeze: [
    { name: '민트 바람', hex: '#9ED9C5', ink: '#0F3329', why: '잔잔하고 산뜻한 마음에 어울리는 색이에요.' },
    { name: '하늘 파랑', hex: '#A8D4F2', ink: '#0E2C44', why: '맑게 갠 하늘처럼 편안한 색이에요.' },
  ],
  rain: [
    { name: '포근한 라벤더', hex: '#C3B5E6', ink: '#251A45', why: '가라앉은 마음을 살며시 감싸 주는 색이에요.' },
    { name: '따뜻한 살구', hex: '#F4C2A1', ink: '#3D1E0A', why: '비 오는 날의 담요처럼 따뜻한 색이에요.' },
  ],
  storm: [
    { name: '깊은 바다 남색', hex: '#2F4A6D', ink: '#FFFFFF', why: '출렁이는 마음을 차분히 가라앉혀 주는 색이에요.' },
    { name: '숲속 초록', hex: '#3F6B4F', ink: '#FFFFFF', why: '숨을 고르게 해 주는 숲 같은 색이에요.' },
  ],
  fog: [
    { name: '부드러운 회청색', hex: '#B9C6D2', ink: '#1C2733', why: '아직 정해지지 않은 마음도 괜찮다고 말해 주는 색이에요.' },
    { name: '우유빛 베이지', hex: '#E9DFCF', ink: '#3A2F1F', why: '어떤 하루든 편하게 받아 주는 색이에요.' },
  ],
};
// 일반적인 간식만, 효능 주장 없이 "이런 기분에 어울려요" 정도로만
export const SNACKS = {
  sunny: [
    { name: '방울토마토 한 줌', icon: '🍅', why: '상큼하게 한입씩 먹기 좋아요.' },
    { name: '사과 몇 조각', icon: '🍎', why: '아삭한 식감이 좋은 기분과 잘 어울려요.' },
  ],
  breeze: [
    { name: '플레인 요거트', icon: '🥛', why: '가볍게 먹기 좋은 부드러운 간식이에요.' },
    { name: '오이·당근 스틱', icon: '🥕', why: '천천히 씹으며 쉬어 가기 좋아요.' },
  ],
  rain: [
    { name: '따뜻한 보리차 한 잔', icon: '🍵', why: '손에 쥐고 있으면 마음까지 따뜻해지는 느낌이에요.' },
    { name: '바나나 하나', icon: '🍌', why: '부담 없이 달콤하게 먹기 좋아요.' },
  ],
  storm: [
    { name: '미지근한 물 한 컵', icon: '💧', why: '천천히 한 모금씩 마시며 숨을 고르기 좋아요.' },
    { name: '견과류 한 줌', icon: '🥜', why: '하나씩 천천히 집어 먹으며 속도를 늦추기 좋아요.' },
  ],
  fog: [
    { name: '귤 하나', icon: '🍊', why: '껍질을 까는 동안 잠깐 쉬어 갈 수 있어요.' },
    { name: '삶은 달걀 하나', icon: '🥚', why: '간단하게 든든한 간식이에요.' },
  ],
};

// 같은 날씨 안에서 직전과 다른 것을 고른다(두 개 중 번갈아). rand는 테스트용.
function pickFrom(list, lastName, rand) {
  const choices = list.filter((x) => x.name !== lastName);
  const pool = choices.length ? choices : list;
  return pool[Math.floor(rand() * pool.length) % pool.length];
}
export function pickColorSnack(weather, last = {}, rand = Math.random) {
  const w = WEATHER_KEYS.includes(weather) ? weather : 'fog';
  return { weather: w, color: pickFrom(MIND_COLORS[w], last.color, rand), snack: pickFrom(SNACKS[w], last.snack, rand) };
}

// WCAG 2.x 상대 휘도·대비
export function relativeLuminance(hex) {
  const n = String(hex).replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(a, b) {
  const [l1, l2] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}
