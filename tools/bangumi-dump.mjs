// 讀 Bangumi 官方每週整包資料（https://github.com/bangumi/Archive），換成和 js/bangumi.js 查回來一樣的形狀。
// 不讀條目介紹（文字另有版權），也沒有使用者資料。
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { matchSubject, decode } from '../js/bangumi.js';

const normalize = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, '');
const put = (map, key, value) => { if (!key) return; if (!map.has(key)) map.set(key, []); map.get(key).push(value); };
const ANIME = 2, GAME = 4;

export async function openBangumi(dir) {
  async function rows(name, each) {
    for await (const line of createInterface({ input: createReadStream(`${dir}/${name}.jsonlines`), crlfDelay: Infinity })) if (line) each(JSON.parse(line));
  }
  const titles = new Map(), games = [], byVndb = new Map(), byName = new Map();
  await rows('subject', x => {
    if (x.type !== ANIME && x.type !== GAME) return;
    titles.set(x.id, { id: x.id, name: decode(x.name), nameCn: decode(x.name_cn) });
    if (x.type !== GAME) return;
    const total = Object.values(x.score_details ?? {}).reduce((a, b) => a + b, 0);
    const game = { id: x.id, name: x.name, name_cn: x.name_cn, air_date: x.date, rating: { total, score: x.score }, tags: x.tags ?? [], key: normalize(decode(x.name)) };
    games.push(game);
    for (const key of new Set([game.key, normalize(decode(x.name_cn))])) put(byName, key, game);
    for (const [, id] of x.infobox.matchAll(/vndb\.org\/(v\d+)/g)) put(byVndb, id, game);
  });

  const characters = new Map(), casts = new Map();
  await rows('character', x => {
    const zh = /\|\s*简体中文名\s*=[ \t]*([^\r\n]+)/.exec(x.infobox)?.[1].trim();
    put(characters, normalize(decode(x.name)), { id: x.id, zh: zh ? decode(zh) : null });
  });
  await rows('subject-characters', x => { if (titles.has(x.subject_id)) put(casts, x.character_id, x.subject_id); });

  return {
    // 條目裡附了 VNDB 編號的照編號，沒有的照名稱與年份（和遊戲即時查詢同一套規則）
    info(id, name, aliases, year) {
      // 同一編號有好幾筆（加強版、移植版）時，書名相同的優先，再看評分人數
      const same = byVndb.get(id) ?? [];
      const linked = matchSubject(name, aliases, year, same) ?? [...same].sort((a, b) => b.rating.total - a.rating.total)[0];
      const want = normalize(name);
      const found = linked ?? matchSubject(name, aliases, year, [...new Set([want, ...aliases.map(normalize)].flatMap(k => byName.get(k) ?? []))])
        ?? matchSubject(name, aliases, year, want.length >= 4 ? games.filter(g => g.key.startsWith(want)) : []);
      return found && {
        nameZh: decode(found.name_cn) || null, summary: null,
        rating: found.rating.total ? found.rating.score : null, votes: found.rating.total || null,
        tags: [...found.tags].sort((a, b) => b.count - a.count).slice(0, 30).map(t => ({ name: decode(t.name), count: t.count })),
      };
    },
    // 同名角色很多，出場作品要跟 VNDB 的作品名對得上才算同一人
    character(name, workTitles) {
      const known = workTitles.map(normalize).filter(t => t.length >= 2);
      const same = t => [t.name, t.nameCn].map(normalize).some(n => n.length >= 2 && known.some(k => n.startsWith(k) || k.startsWith(n)));
      for (const c of characters.get(normalize(name)) ?? []) {
        const list = (casts.get(c.id) ?? []).map(id => titles.get(id));
        if (list.some(same)) return { zh: c.zh, appears: list.map(t => ({ id: t.id, title: t.nameCn || t.name })) };
      }
      return null;
    },
  };
}
