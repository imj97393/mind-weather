// 감정 사전 탭 ② "감정 단어 둘러보기" (8단계 보정)
// 사용자가 직접 쓴 36개 단어(js/emotionwords.js)를 그대로 보여 준다. 단어·정의는 고치지 않는다.
// 사분면 필터(전체/폭풍/비/산들바람/햇살) + 검색(단어 일부) + 카드(단어 + 정의). 카드를 누르면 작은 지도에 그 단어 위치(◇).
// 아무것도 저장하거나 전송하지 않는다.
import { EMOTION_WORDS, QUADRANTS, WORDS_BY_NAME } from './emotionwords.js';
import { drawWordMarkers } from './affectlabel.js';

const QUAD_BY_KEY = Object.fromEntries(QUADRANTS.map((q) => [q.key, q]));
const FILTERS = [{ key: 'all', name: '전체', emoji: '📖' }, ...QUADRANTS];

let filter = 'all';
let query = '';
let picked = null;

const $ = (id) => document.getElementById(id);
const fmtSigned = (x) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(2)}`;

// 검색: 단어 일부(앞뒤 공백 무시). 빈 칸이면 전부
export function filterWords(f = filter, q = query) {
  const needle = q.trim();
  return EMOTION_WORDS.filter((w) => (f === 'all' || w.quadrant === f) && (!needle || w.word.includes(needle)));
}

function renderFilters() {
  $('browse-filters').replaceChildren(...FILTERS.map((f) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `label-quad${f.key === 'all' ? '' : ` label-quad--${f.key}`}`;
    b.setAttribute('aria-pressed', String(filter === f.key));
    b.textContent = `${f.emoji} ${f.name}`;
    b.addEventListener('click', () => { filter = f.key; render(); });
    return b;
  }));
}

function renderCards(list) {
  $('browse-words').replaceChildren(...list.map((w) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `label-word label-word--${w.quadrant}`;
    b.setAttribute('aria-pressed', String(picked === w.word));
    const name = document.createElement('b');
    name.textContent = w.word;
    const def = document.createElement('span');
    def.textContent = w.definition;
    const tag = document.createElement('small');
    tag.className = 'browse-tag';
    tag.textContent = `${QUAD_BY_KEY[w.quadrant].emoji} ${QUAD_BY_KEY[w.quadrant].name}`;
    b.append(name, def, tag);
    b.addEventListener('click', () => { picked = picked === w.word ? null : w.word; render(); });
    return b;
  }));
}

function renderMap() {
  drawWordMarkers($('browse-map-words'), picked ? [picked] : [], 'browse-qt-');
  const w = picked ? WORDS_BY_NAME[picked] : null;
  $('browse-readout').textContent = w
    ? `◇ ${w.word}\n쾌 ${fmtSigned(w.valence)} · 각성 ${fmtSigned(w.arousal)} · ${QUAD_BY_KEY[w.quadrant].name}(${QUAD_BY_KEY[w.quadrant].desc})`
    : '카드를 누르면 그 단어의 위치(◇)가 여기에 보여요.';
}

function render() {
  if (!$('browse-card')) return;
  const list = filterWords();
  renderFilters();
  renderCards(list);
  $('browse-empty').hidden = list.length > 0;
  $('browse-count').textContent = `${list.length}개 / 36개`;
  renderMap();
}

export function initWordBrowser() {
  if (!$('browse-card')) return;
  $('browse-search').addEventListener('input', (e) => { query = e.target.value; render(); });
  render();
}

// 테스트용
export function _browserState() { return { filter, query, picked }; }
export function _setBrowser(next) { ({ filter = filter, query = query, picked = picked } = next); render(); }
