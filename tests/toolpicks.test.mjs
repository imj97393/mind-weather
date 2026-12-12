// 10단계: 정서 전환 도구의 고르기 규칙 (순수 함수, 인공 숫자. 실제 화면·카메라 시험이 아니다)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BREATH_PATTERNS, breathOptions, breathPhaseAt, totalSeconds, isHighArousal,
  CHEER_POOL, cheerPoolKey, pickCheer, cheerUserText, parseCheerLine, CHEER_PROMPT,
  MUSIC_MOODS, pickMusicMoods, musicSetKey, youtubeSearchUrl,
  MIND_COLORS, SNACKS, pickColorSnack, contrastRatio, hasForbidden, isPolite, WEATHER_KEYS,
} from '../js/toolpicks.js';

/* ---------- 호흡 ---------- */
test('4-7-8은 19초 × 4회 = 76초, 4-4-6은 14초 × 4회 = 56초', () => {
  assert.equal(totalSeconds(BREATH_PATTERNS['478']), 76);
  assert.equal(totalSeconds(BREATH_PATTERNS['446']), 56);
});
test('4-7-8 단계 경계: 0초 들이쉬기, 4초 멈추기, 11초 내쉬기, 19초 2회차, 76초 끝', () => {
  const p = BREATH_PATTERNS['478'];
  assert.deepEqual([breathPhaseAt(p, 0).phase, breathPhaseAt(p, 0).remaining, breathPhaseAt(p, 0).round], ['inhale', 4, 1]);
  assert.equal(breathPhaseAt(p, 3999).phase, 'inhale');
  assert.equal(breathPhaseAt(p, 4000).phase, 'hold');
  assert.equal(breathPhaseAt(p, 4000).remaining, 7);
  assert.equal(breathPhaseAt(p, 11000).phase, 'exhale');
  assert.equal(breathPhaseAt(p, 11000).remaining, 8);
  assert.equal(breathPhaseAt(p, 18900).remaining, 1);
  assert.deepEqual([breathPhaseAt(p, 19000).phase, breathPhaseAt(p, 19000).round], ['inhale', 2]);
  assert.equal(breathPhaseAt(p, 75999).round, 4);
  assert.equal(breathPhaseAt(p, 76000).done, true);
  assert.equal(breathPhaseAt(p, -500).phase, 'inhale');
});
test('각성이 높을 때(폭풍, 햇살 + A ≥ 0.5)만 4-4-6을 고를 수 있다', () => {
  assert.equal(isHighArousal({ weather: 'storm', arousal: 0.2 }), true);
  assert.equal(isHighArousal({ weather: 'sunny', arousal: 0.6 }), true);
  assert.equal(isHighArousal({ weather: 'sunny', arousal: 0.3 }), false);
  assert.equal(isHighArousal({ weather: 'sunny', arousal: null }), false);
  for (const w of ['breeze', 'rain', 'fog']) assert.equal(isHighArousal({ weather: w, arousal: 0.9 }), false);
  assert.deepEqual(breathOptions({ weather: 'storm' }).map((p) => p.id), ['478', '446']);
  assert.deepEqual(breathOptions({ weather: 'rain' }).map((p) => p.id), ['478']);
});

/* ---------- 응원 한마디 ---------- */
test('문구 풀: 날씨 5개 + 졸림·산만, 각 6개 이상, 중복 없음, 존댓말, 금지어 없음', () => {
  for (const k of [...WEATHER_KEYS, 'drowsy', 'restless']) {
    const pool = CHEER_POOL[k];
    assert.ok(pool.length >= 6, k);
    assert.equal(new Set(pool).size, pool.length, k);
    for (const s of pool) {
      assert.ok(isPolite(s), `존댓말 아님: ${s}`);
      assert.ok(!hasForbidden(s), `금지어: ${s}`);
      assert.ok(!/[?？]/.test(s), `질문: ${s}`);
    }
  }
});
test('풀 선택: 졸림·산만이 날씨보다 먼저, 모르는 날씨는 안개', () => {
  assert.equal(cheerPoolKey({ weather: 'sunny', focusState: 'drowsy' }), 'drowsy');
  assert.equal(cheerPoolKey({ weather: 'rain', focusState: 'restless' }), 'restless');
  assert.equal(cheerPoolKey({ weather: 'rain', focusState: 'focused' }), 'rain');
  assert.equal(cheerPoolKey({ weather: 'xx' }), 'fog');
  assert.equal(cheerPoolKey(), 'fog');
});
test('같은 문구 연속 금지 (200번 연달아 골라도)', () => {
  let last = null;
  for (let i = 0; i < 200; i++) {
    const s = pickCheer({ weather: 'rain' }, last);
    assert.notEqual(s, last);
    assert.ok(CHEER_POOL.rain.includes(s));
    last = s;
  }
  // rand가 늘 0이어도 직전 문구는 빠진다
  const first = CHEER_POOL.storm[0];
  assert.notEqual(pickCheer({ weather: 'storm' }, first, () => 0), first);
  assert.ok(pickCheer({ weather: 'storm' }, null, () => 0.9999));
});
test('Gemini로 보내는 글: 숫자·이름만 (얼굴 좌표·사용자 글 칸 없음)', () => {
  const t = cheerUserText({ weather: 'rain', currentEmotion: 'sad', valence: -0.4234, arousal: -0.2, focusState: 'drowsy', landmarks: [[1, 2]], text: '비밀 글' });
  assert.match(t, /날씨: 비/);
  assert.match(t, /쾌\(V, -1~1\): -0\.42/);
  assert.match(t, /집중 상태: 졸림/);
  assert.ok(!t.includes('비밀 글') && !t.includes('[1,2]') && !t.includes('landmark'));
  assert.match(cheerUserText({}), /쾌\(V, -1~1\): 정보 없음/);
  assert.match(CHEER_PROMPT, /\{"line": "\.\.\."\}/);
});
test('Gemini 한 줄 검사: JSON·길이·존댓말·금지어·직전과 같음', () => {
  assert.equal(parseCheerLine('{"line": "오늘도 여기까지 잘 왔어요."}'), '오늘도 여기까지 잘 왔어요.');
  assert.equal(parseCheerLine('```json\n{"line":"천천히   해도 괜찮아요"}\n```'), '천천히 해도 괜찮아요');
  assert.equal(parseCheerLine('그냥 글'), null);
  assert.equal(parseCheerLine('{"line": 3}'), null);
  assert.equal(parseCheerLine('{"line": "힘내"}'), null); // 짧고 반말
  assert.equal(parseCheerLine('{"line": "오늘도 화이팅 하자!"}'), null); // 반말
  assert.equal(parseCheerLine('{"line": "우울증일 수 있으니 쉬어요."}'), null); // 진단
  assert.equal(parseCheerLine(`{"line": "${'아주 '.repeat(30)}좋아요."}`), null); // 너무 김
  assert.equal(parseCheerLine('{"line": "오늘도 잘했어요."}', '오늘도 잘했어요.'), null); // 연속 금지
  assert.equal(parseCheerLine('{"line": "깨진 JSON'), null);
});

/* ---------- 음악 ---------- */
test('V/A → 분위기 세트: 가라앉음·긴장·졸림·좋음·편안·중앙', () => {
  assert.equal(musicSetKey({ valence: -0.5, arousal: -0.3 }), 'low');
  assert.equal(musicSetKey({ valence: -0.5, arousal: 0.5 }), 'tense');
  assert.equal(musicSetKey({ valence: 0.2, arousal: -0.6 }), 'drowsy');
  assert.equal(musicSetKey({ valence: 0.5, arousal: 0.3, focusState: 'drowsy' }), 'drowsy');
  assert.equal(musicSetKey({ valence: 0.5, arousal: 0.4 }), 'bright');
  assert.equal(musicSetKey({ valence: 0.4, arousal: -0.2 }), 'calm');
  assert.equal(musicSetKey({ valence: 0.05, arousal: 0.05 }), 'neutral');
  assert.equal(musicSetKey({ valence: null, arousal: null }), 'neutral');
  const low = pickMusicMoods({ valence: -0.5, arousal: -0.3 });
  assert.equal(low.moods.length, 3);
  assert.equal(low.moods[0].label, '따뜻한 어쿠스틱');
  assert.equal(pickMusicMoods({ valence: -0.5, arousal: 0.5 }).moods[0].label, '느린 앰비언트');
  assert.equal(pickMusicMoods({ valence: 0, arousal: -0.7 }).moods[0].label, '경쾌한 팝 연주곡');
});
test('모든 세트는 서로 다른 3가지이고, 검색 주소는 YouTube 검색 결과·검색어만', () => {
  for (const ctx of [{ valence: -0.5, arousal: -0.3 }, { valence: -0.5, arousal: 0.5 }, { arousal: -0.7 }, { valence: 0.5, arousal: 0.4 }, { valence: 0.4, arousal: -0.2 }, {}]) {
    const ids = pickMusicMoods(ctx).moods.map((m) => m.id);
    assert.equal(new Set(ids).size, 3);
  }
  for (const m of Object.values(MUSIC_MOODS)) {
    const url = new URL(youtubeSearchUrl(m.query));
    assert.equal(url.origin, 'https://www.youtube.com');
    assert.equal(url.pathname, '/results');
    assert.deepEqual([...url.searchParams.keys()], ['search_query']);
    assert.equal(url.searchParams.get('search_query'), m.query);
    assert.ok(!hasForbidden(`${m.label} ${m.why}`));
  }
});

/* ---------- 마음 색 · 간식 ---------- */
test('마음 색: 날씨마다 2개, 견본 글자 대비 WCAG AA(4.5:1) 이상', () => {
  for (const w of WEATHER_KEYS) {
    assert.ok(MIND_COLORS[w].length >= 2 && SNACKS[w].length >= 2, w);
    for (const c of MIND_COLORS[w]) {
      assert.match(c.hex, /^#[0-9A-F]{6}$/i);
      const r = contrastRatio(c.hex, c.ink);
      assert.ok(r >= 4.5, `${c.name} ${r.toFixed(2)}`);
      assert.ok(isPolite(c.why) && !hasForbidden(c.why), c.why);
    }
    for (const s of SNACKS[w]) assert.ok(isPolite(s.why) && !hasForbidden(`${s.name} ${s.why}`), s.why);
  }
  assert.equal(contrastRatio('#000000', '#FFFFFF').toFixed(1), '21.0');
});
test('색·간식 고르기: 지금 날씨 목록에서, 직전과 다르게, 모르는 날씨는 안개', () => {
  const a = pickColorSnack('rain', {}, () => 0);
  assert.ok(MIND_COLORS.rain.includes(a.color) && SNACKS.rain.includes(a.snack));
  const b = pickColorSnack('rain', { color: a.color.name, snack: a.snack.name }, () => 0);
  assert.notEqual(b.color.name, a.color.name);
  assert.notEqual(b.snack.name, a.snack.name);
  assert.equal(pickColorSnack(undefined).weather, 'fog');
});
test('금지어 검사: 효능·진단 표현을 잡는다', () => {
  assert.ok(hasForbidden('집중력 향상에 좋아요'));
  assert.ok(hasForbidden('세로토닌이 나와요'));
  assert.ok(!hasForbidden('천천히 씹으며 쉬어 가기 좋아요.'));
});
