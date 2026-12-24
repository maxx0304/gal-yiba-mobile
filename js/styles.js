// 猜作品的標籤：VNDB（非劇透）加上 Bangumi 的使用者標籤。作品類型（劇情作、萌系…）有幾種就列幾種，再補題材。
import { normalizeRepresentativeTag } from './core/tags.js';

const STYLES = [
  ['劇情作', ['g147'], ['剧情', '剧情向', '剧情作', '剧情神作', '神剧本', '劇情']],
  ['萌系', ['g142'], ['萌', '废萌', '萌系', '萌え', '萌豚', '萌拔']],
  ['泣系', ['g596'], ['催泪', '催泪弹', '泣系', '泣きゲー', '泣きゲ']],
  ['鬱系', ['g693'], ['致郁', '鬱ゲー', '郁系', '胃药', '胃痛']],
  ['燃系', [], ['燃', '燃系', '燃ゲー', '中二', '厨二']],
];
// 已經由類型表示的題材，不重複列
const COVERED = { 劇情作: '剧情', 泣系: '催泪', 鬱系: '致郁' };
const MAX_TOPICS = 6;

// 排序：VNDB 和 Bangumi 都有的優先（比較可信），再看 Bangumi 的標記人數，最後看 VNDB 的標籤分數
const byTrust = (a, b) => (b.bgm >= 0 && b.vndb >= 0) - (a.bgm >= 0 && a.vndb >= 0) || b.bgm - a.bgm || b.vndb - a.vndb;

export function workTags(vndb = [], bangumi = []) {
  const open = vndb.filter(t => t.spoilerLevel === 0 && t.category !== 'ero' && (t.score ?? 0) >= 1.5);
  // 每個標籤記下兩邊的份量，-1 表示那一邊沒有
  const tally = map => (name, key, value) => {
    const t = map.get(name) ?? { name, vndb: -1, bgm: -1 };
    t[key] = Math.max(t[key], value);
    map.set(name, t);
  };
  const styles = new Map(), topics = new Map();
  const style = tally(styles), topic = tally(topics);
  for (const [name, ids, words] of STYLES) {
    for (const t of open) if (ids.includes(t.id)) style(name, 'vndb', t.score);
    for (const t of bangumi) if (words.includes(t.name)) style(name, 'bgm', t.count ?? 0);
  }
  // VNDB 沒有「萌系」標籤，只能用日常喜劇推測；泣系、鬱系作品就不推測（Bangumi 有人標萌才算）
  if ((styles.has('泣系') || styles.has('鬱系')) && styles.get('萌系')?.bgm === -1) styles.delete('萌系');
  const skip = new Set([...styles.keys()].map(s => COVERED[s]));
  const add = (raw, key, value) => {
    const name = normalizeRepresentativeTag(raw)?.name;
    if (name && !skip.has(name)) topic(name, key, value);
  };
  for (const t of open) add(t, 'vndb', t.score);
  for (const t of bangumi) add({ name: t.name, spoilerLevel: 0, category: 'cont' }, 'bgm', t.count ?? 0);
  const sorted = map => [...map.values()].sort(byTrust).map(t => t.name);
  return [...sorted(styles), ...sorted(topics).slice(0, MAX_TOPICS)];
}
