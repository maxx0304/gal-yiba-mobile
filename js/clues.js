// 線索板：把目前為止所有猜測的判定，整理成每個比較項「已經知道什麼」。
// 只用玩家自己看得到的結果推論，不接觸答案。
import { voteTierThresholds } from './core/comparison.js';
import { formatValue } from './format.js';

const PLAYTIME = ['very_short', 'short', 'medium', 'long', 'very_long'];
const NUMERIC = { age: { near: 2, step: 1, digits: 0 }, height: { near: 5, step: 1, digits: 0 }, appearances: { near: 2, step: 1, digits: 0 }, debutYear: { near: 2, step: 1, digits: 0 }, latestYear: { near: 2, step: 1, digits: 0 }, topRating: { near: 0.3, step: 0.01, digits: 2 }, releaseYear: { near: 2, step: 1, digits: 0 }, vndbRating: { near: 0.3, step: 0.01, digits: 2 }, bangumiRating: { near: 0.3, step: 0.1, digits: 1 } };
const SETS = new Set(['developer', 'publisher', 'scenarioWriter', 'heroineHairColor', 'platforms', 'languages', 'tags', 'hair', 'eyes', 'traits']);
const VOTES = new Set(['vndbVoteCount', 'bangumiVoteCount']);

const norm = s => String(s).normalize('NFKC').trim().toLocaleLowerCase();

// state: solved 已確定｜narrowed 有範圍或部分命中｜excluded 只知道不是什麼｜none 還沒線索
// yes：已知的內容（一個一個的標籤）；no：確定沒有的
const none = { state: 'none', yes: [], no: [] };
// hint：部分推論（同集團），用黃色；yes 裡的都是確定的值才用綠色
const known = (state, ...yes) => ({ state, yes, no: [] });

// 每猜一次就收窄範圍：答案比猜的高，猜的值就是下限；比較低就是上限。
// 黃色（接近）的猜測再把另一端限制在接近的距離內。例：答案 2000，猜 2003 →「2003 以下」，再猜 1998 →「1998 – 2000」
function numeric(key, list) {
  const { near, digits } = NUMERIC[key];
  const round = n => Number(n.toFixed(digits));
  let lo = -Infinity, hi = Infinity;
  for (const r of list) {
    const v = r.guessValue;
    if (r.status === 'exact') return known('solved', formatValue(key, v));
    if (r.direction === 'higher') { lo = Math.max(lo, v); if (r.status === 'partial') hi = Math.min(hi, round(v + near)); }
    if (r.direction === 'lower') { hi = Math.min(hi, v); if (r.status === 'partial') lo = Math.max(lo, round(v - near)); }
  }
  if (lo === -Infinity && hi === Infinity) return none;
  const show = n => formatValue(key, n);
  if (lo === hi) return known('narrowed', show(lo));
  return known('narrowed', lo === -Infinity ? `${show(hi)} 以下` : hi === Infinity ? `${show(lo)} 以上` : `${show(lo)} – ${show(hi)}`);
}

// 有順序的分級（票數檔、時長）：逐次取交集
function ladder(size, list, indexOf, label) {
  let left = [...Array(size).keys()];
  for (const r of list) {
    const at = indexOf(r.guessValue);
    left = left.filter(i => {
      if (r.status === 'exact') return i === at;
      const side = r.direction === 'higher' ? i > at : r.direction === 'lower' ? i < at : true;
      return side && (r.status !== 'partial' || Math.abs(i - at) === 1);
    });
  }
  if (!left.length || left.length === size) return none;
  return known(left.length === 1 && list.some(r => r.status === 'exact') ? 'solved' : 'narrowed', label(left));
}

function votes(key, list) {
  const t = voteTierThresholds[key] ?? voteTierThresholds.vndbVoteCount;
  const tier = v => t.filter(n => v >= n).length;
  const from = i => (i === 0 ? 0 : t[i - 1]);
  const n = x => x.toLocaleString('zh-TW');
  return ladder(t.length + 1, list, tier, left => {
    const lo = left[0], hi = left.at(-1);
    return hi === t.length ? `${n(from(lo))} 票以上` : `${n(from(lo))}–${n(t[hi] - 1)} 票`;
  });
}

function sets(key, list) {
  const yes = new Map(), no = new Map();
  let exact = null, family = null;
  for (const r of list) {
    if (r.status === 'exact') { exact = r.guessValue; continue; }
    const overlap = new Set((r.overlap ?? []).map(norm));
    for (const v of r.guessValue) (overlap.has(norm(v)) ? yes : no).set(norm(v), v);
    if (r.hint === 'same_family') family = r.guessValue;
  }
  const one = v => formatValue(key, [v]);
  if (exact) return { state: 'solved', yes: exact.map(one), no: [] };
  for (const k of yes.keys()) no.delete(k);
  const have = [...yes.values()].map(one);
  const hint = [];
  if (family) hint.push(`和${formatValue(key, family)}同集團`);
  const not = [...no.values()].map(one);
  return { state: have.length || hint.length ? 'narrowed' : not.length ? 'excluded' : 'none', yes: have, hint, no: not };
}

function choice(key, list) {
  const exact = list.find(r => r.status === 'exact');
  if (exact) return known('solved', formatValue(key, exact.guessValue));
  const no = [...new Set(list.map(r => formatValue(key, r.guessValue)))];
  return { state: 'excluded', yes: [], no };
}

export function clueFor(key, guesses) {
  const list = guesses.map(g => g.comparison.find(c => c.key === key))
    .filter(r => r && r.status !== 'unknown' && r.guessValue != null);
  if (!list.length) return none;
  if (NUMERIC[key]) return numeric(key, list);
  if (VOTES.has(key)) return votes(key, list);
  if (key === 'playtime') {
    return ladder(PLAYTIME.length, list, v => PLAYTIME.indexOf(v), left => left.map(i => formatValue(key, PLAYTIME[i])).join('或'));
  }
  if (SETS.has(key)) return sets(key, list);
  return choice(key, list);
}
