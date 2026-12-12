// 구름이 캐릭터 (9-2단계): 직접 그린 SVG(외부 이미지·기존 캐릭터를 쓰지 않음)와 표정 결정 함수.
//
// 감정 전염(골먼): 사람은 상대의 표정·분위기를 따라가기 쉽다. 그래서 구름이는 사용자의 상태를 그대로 따라 하지 않고
// "한 단계 더 차분한 쪽"으로 반응해 사용자를 그쪽으로 이끈다. 부정 정서를 증폭하는 표정(화남·울상·놀란 불안)은 만들지 않는다.
//  · 폭풍(긴장·화남) → 걱정하지 않고 편안(같이 긴장하면 긴장이 커진다)
//  · 비(가라앉음) → 잠깐 다정한 걱정(알아봐 준다) → 곧 편안(가라앉은 분위기에 머물지 않는다)
//  · 불일치(말과 표정이 다름) → 걱정 표정을 짓지 않고 편안(들켰다·면접 같다고 느끼지 않게)
//  · 졸림이 이어짐 → 깨우기(야단이 아니라 기지개) · 휴식 시간 → 휴식 · 햇살 → 응원
// 표정 결정은 DOM 없는 순수 함수(pickExpression)라 Node에서 테스트한다.

/* ==================== 조정용 상수 ==================== */
export const RAIN_CONCERN_MS = 60000; // 비 날씨에서 걱정 표정을 보이는 시간. 그 뒤에는 편안(1분: 알아봐 주되 오래 끌지 않는다)
/* ===================================================== */

export const EXPRESSIONS = ['calm', 'cheer', 'concern', 'wake', 'rest'];
export const EXPRESSION_NAMES = { calm: '편안', cheer: '응원', concern: '다정한 걱정', wake: '깨우기', rest: '휴식' };

// 입력: weather(sunny|breeze|rain|storm|fog), focusState(졸림은 "이어질 때"만 drowsy로 넘긴다),
//       onBreak, isIncongruent, weatherMs(지금 날씨가 이어진 시간),
//       riskFace(9-3 구름이 개입 표정 { expression: 'concern'|'wake', stage } — 개입이 없으면 null)
// 우선순위: 휴식 > 졸림 > 구름이 개입 > 불일치 > 날씨. 반환: { expression, reason(화면에 보여 줄 짧은 이유) }
export function explainExpression({ weather = 'fog', focusState = 'unknown', onBreak = false, isIncongruent = false, weatherMs = 0, riskFace = null } = {}) {
  const out = (expression, reason) => ({ expression, reason });
  if (onBreak) return out('rest', '휴식 중');
  if (focusState === 'drowsy') return out('wake', '졸림 5초 지속');
  if (riskFace && EXPRESSIONS.includes(riskFace.expression)) return out(riskFace.expression, `구름이 개입 ${riskFace.stage ?? 1}단계`);
  if (isIncongruent) return out('calm', '말과 표정이 달라 보여 조용히 곁에');
  if (weather === 'rain') {
    return weatherMs < RAIN_CONCERN_MS ? out('concern', '비 날씨') : out('calm', '비 날씨가 1분 넘어 차분하게');
  }
  if (weather === 'sunny') return out('cheer', '햇살 날씨');
  if (weather === 'storm') return out('calm', '폭풍 날씨라 한 단계 차분하게');
  if (weather === 'breeze') return out('calm', '산들바람 날씨');
  return out('calm', '특별한 신호 없음(안개)');
}
export const pickExpression = (input) => explainExpression(input).expression;

/* ---------- 그림 ---------- */
const face = (name, inner) => `<g class="cl-face cl-face--${name}">${inner}</g>`;
const EYE = (x, y, r = 5.5) => `<circle class="cl-eye" cx="${x}" cy="${y}" r="${r}"/><circle class="cl-glint" cx="${x + 1.8}" cy="${y - 2}" r="1.7"/>`;
const LINE = (d) => `<path class="cl-line" d="${d}"/>`;

const SVG = `
<svg viewBox="0 0 200 170" role="img" focusable="false">
  <g class="cl-body">
    <path class="cl-shape" d="M50 140 C24 140 14 122 18 107 C21 94 32 87 43 88 C38 64 54 45 76 48 C82 30 98 22 115 27 C131 31 141 43 142 57 C164 53 180 68 176 90 C190 97 190 116 180 127 C172 137 160 141 148 140 Z"/>
    <path class="cl-curl" d="M104 26 C101 14 111 8 118 12 C123 15 121 22 115 21"/>
    <ellipse class="cl-cheek" cx="62" cy="111" rx="10" ry="6"/>
    <ellipse class="cl-cheek" cx="140" cy="111" rx="10" ry="6"/>
    ${face('calm', EYE(78, 96) + EYE(124, 96) + LINE('M88 113 Q101 123 114 113'))}
    ${face('cheer', LINE('M70 98 Q78 87 86 98') + LINE('M116 98 Q124 87 132 98')
      + '<path class="cl-mouth" d="M86 109 Q101 134 116 109 Z"/>'
      + '<path class="cl-spark" d="M30 52 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3 Z M172 38 l2.4 6 6 2.4 -6 2.4 -2.4 6 -2.4 -6 -6 -2.4 6 -2.4 Z"/>')}
    ${face('concern', EYE(78, 99, 5) + EYE(124, 99, 5) + LINE('M68 86 Q76 85 85 80') + LINE('M134 86 Q126 85 117 80') + LINE('M92 115 Q101 119 110 115'))}
    ${face('wake', EYE(78, 94, 9) + EYE(124, 94, 9) + LINE('M68 77 Q78 71 88 77') + LINE('M114 77 Q124 71 134 77')
      + '<ellipse class="cl-mouth" cx="101" cy="118" rx="9" ry="10"/>'
      + '<path class="cl-arm" d="M24 102 Q4 92 6 66"/><path class="cl-arm" d="M180 100 Q198 88 195 62"/>')}
    ${face('rest', LINE('M70 95 Q78 103 86 95') + LINE('M116 95 Q124 103 132 95') + LINE('M90 113 Q101 121 112 113')
      + '<text class="cl-z" x="160" y="42">z</text><text class="cl-z cl-z--small" x="174" y="27">z</text>')}
  </g>
</svg>`;

export function createCloud(container) {
  if (!container) return { set() {} };
  container.classList.add('cloudy');
  container.innerHTML = SVG;
  const svg = container.querySelector('svg');
  let shown = null;
  const cloud = {
    set(expression) {
      const next = EXPRESSIONS.includes(expression) ? expression : 'calm';
      if (next === shown) return;
      shown = next;
      container.dataset.expression = next;
      svg.setAttribute('aria-label', `구름이: ${EXPRESSION_NAMES[next]} 표정`);
    },
  };
  cloud.set('calm');
  return cloud;
}
