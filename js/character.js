// 猜角色：角色資料（VNDB）與比較。玩法參考 kennylimz/anime-character-guessr，欄位換成視覺小說的。
import { post, cached, safeImage, chineseTitle } from './vndb.js';
import { TRAIT_WORDS, EYE_WORDS, HAIR_COLORS } from './traits.js';
import TRAIT_ZH from './trait-zh.js';
import { toTraditional } from './zh.js';

// 特徵中譯：自己的小表優先（用詞順口），其餘用詞庫；兩邊都沒有的不顯示
const traitWord = name => TRAIT_WORDS[name] ?? (TRAIT_ZH[name] && toTraditional(TRAIT_ZH[name]));

export const CHAR_KEYS = [
  'sex', 'role', 'hair', 'eyes', 'appearances', 'debutYear', 'latestYear',
  'topRating', 'developer', 'traits',
];
// 數值差在這個範圍內算接近
export const CHAR_NEAR = { appearances: 2, debutYear: 2, latestYear: 2, topRating: 0.3 };
const ROLES = ['main', 'primary', 'side', 'appears'];
export const TOP_TAGS = 20;
const RANKED = new Set(['tags', 'traits']);
// 角色特徵的重要度（VNDB 沒有給分數）：身分、個性最能認人，接著髮型、外形、服裝
const GROUPS = ['Role', 'Personality', 'Hair', 'Body', 'Clothes', 'Items', 'Engages in', 'Subject of'];
const groupRank = t => (GROUPS.indexOf(t.group_name) + 1 || GROUPS.length + 1);
const ROLE_WORD = { main: '主角', primary: '主要角色', side: '配角', appears: '客串' };
const SEX_WORD = { m: '男', f: '女', b: '兩性', n: '無性別' };

const unique = list => [...new Set(list.filter(Boolean))];
const orNull = list => (list.length ? list : null);
const workTitle = v => chineseTitle(v) || v.alttitle || v.title;
const byId = id => ['id', '=', id];

const WORK_FIELDS = 'vns.id,vns.role,vns.spoiler,vns.title,vns.alttitle,vns.titles.lang,vns.titles.title';
const DETAIL = `name,original,sex,age,height,image.url,image.sexual,image.violence,traits.name,traits.group_name,` +
  `traits.spoiler,traits.sexual,traits.lie,${WORK_FIELDS},vns.released,vns.rating,vns.votecount,vns.developers.name`;

// 一個角色在每部作品可能列好幾筆（不同版本）；只看非劇透的
function openWorks(c) {
  const map = new Map();
  for (const v of c.vns ?? []) {
    if (v.spoiler !== 0) continue;
    const old = map.get(v.id);
    if (!old || ROLES.indexOf(v.role) < ROLES.indexOf(old.role)) map.set(v.id, v);
  }
  return [...map.values()];
}

export function toCharacter(c, va = []) {
  const works = openWorks(c).sort((a, b) => (b.votecount ?? 0) - (a.votecount ?? 0));
  const traits = (c.traits ?? []).filter(t => t.spoiler === 0 && !t.sexual && !t.lie);
  const group = (name, words) => unique(traits.filter(t => t.group_name === name).map(t => words[t.name]));
  const hair = group('Hair', HAIR_COLORS);
  const eyes = group('Eyes', EYE_WORDS);
  const tags = unique([...traits].sort((a, b) => groupRank(a) - groupRank(b)).filter(t => t.group_name !== 'Eyes' && !(t.group_name === 'Hair' && HAIR_COLORS[t.name])).map(t => traitWord(t.name)));
  const years = works.map(v => Number(v.released?.slice(0, 4))).filter(y => y > 1970 && y < 2100);
  const ratings = works.map(v => v.rating).filter(r => r != null);
  const role = ROLES.find(r => works.some(v => v.role === r));
  return {
    id: c.id,
    title: c.original || c.name,
    displayTitle: c.original || c.name,
    originalTitle: c.name,
    cover: safeImage(c.image, 'url'),
    workIds: works.map(v => v.id),
    works: works.slice(0, 6).map(workTitle),
    sex: SEX_WORD[c.sex?.[0]] ?? null,
    role: ROLE_WORD[role] ?? null,
    hair: orNull(hair),
    eyes: orNull(eyes),
    appearances: works.length || null,
    debutYear: years.length ? Math.min(...years) : null,
    latestYear: years.length ? Math.max(...years) : null,
    topRating: ratings.length ? Math.max(...ratings) / 10 : null,
    // 開發商只列代表作（最多人評分的那部）的，不把移植版、外傳的公司全列出來
    developer: orNull(unique((works[0]?.developers ?? []).map(d => d.name))),
    voice: va.map(x => x.original || x.name),
    // 聲優、年齡、身高也算標籤；沒有資料就不出現
    traits: orNull(unique([...va.map(x => x.original || x.name), c.age && `${c.age} 歲`, c.height && `${c.height} cm`, ...tags])),
  };
}

export const fetchCharacter = id => cached(`char:${id}`, async () => {
  if (!/^c\d+$/.test(id)) throw new Error('角色編號不正確');
  const c = (await post('character', { filters: byId(id), fields: DETAIL })).results[0];
  if (!c) throw new Error('VNDB 找不到這個角色');
  const ids = openWorks(c).slice(0, 20).map(v => v.id);
  let va = [];
  if (ids.length) {
    const r = await post('vn', { filters: ['or', ...ids.map(byId), byId(ids[0])], fields: 'va.character.id,va.staff.name,va.staff.original', results: 30 });
    va = r.results.flatMap(v => v.va ?? []).filter(x => x.character?.id === id).map(x => x.staff);
  }
  return toCharacter(c, va);
});

// 「搜作品」點一部作品後列出它的角色
export const workCharacters = vnId => cached(`work:${vnId}`, async () => {
  const r = await post('character', {
    filters: ['and', ['vn', '=', byId(vnId)], ['or', ['role', '=', 'main'], ['role', '=', 'primary'], ['role', '=', 'side']]],
    fields: `name,original,image.url,image.sexual,image.violence,traits.id,${WORK_FIELDS}`, results: 100,
  });
  const rows = r.results.map(c => {
    const at = openWorks(c).find(v => v.id === vnId);
    return at && { id: c.id, title: c.original || c.name, image: safeImage(c.image, 'url'), rank: ROLES.indexOf(at.role), modest: (c.image?.sexual ?? 1) === 0, detail: c.traits?.length ?? 0 };
  }).filter(x => x && x.rank <= 2);
  return rows.sort((a, b) => a.rank - b.rank || !!b.image - !!a.image);
});

// 抽答案角色：這部作品的主角或主要角色，要有可以公開的圖
export async function pickCharacter(vnId, exclude = [], random = Math.random) {
  const rows = (await workCharacters(vnId)).filter(x => x.image && x.rank <= 1 && !exclude.includes(x.id));
  const heroines = rows.filter(x => x.rank === 1);
  const pool = heroines.length ? heroines : rows;
  return pool.length ? pool[Math.floor(random() * pool.length)].id : null;
}

export function compareList(key, guess, answer) {
  const has = new Set(answer);
  const overlap = guess.filter(v => has.has(v));
  const exact = guess.length === answer.length && overlap.length === answer.length;
  // 標籤清單本身照重要度排：只列前 TOP_TAGS 個，後面的猜中才出現，順序不動。其他清單全部列出、中的排前面
  const shown = RANKED.has(key) ? guess.filter((v, i) => i < TOP_TAGS || has.has(v)) : [...overlap, ...guess.filter(v => !has.has(v))];
  return {
    key, status: exact ? 'exact' : overlap.length ? 'partial' : 'miss',
    overlap, guessValue: shown,
  };
}

function compareOne(key, g, a) {
  if (g == null || a == null) return { key, status: 'unknown', guessValue: g ?? null };
  if (Array.isArray(g)) return compareList(key, g, a);
  if (typeof g === 'number') {
    if (g === a) return { key, status: 'exact', guessValue: g };
    return { key, status: Math.abs(a - g) <= CHAR_NEAR[key] + 1e-9 ? 'partial' : 'miss', direction: a > g ? 'higher' : 'lower', guessValue: g };
  }
  return { key, status: g === a ? 'exact' : 'miss', guessValue: g };
}

export const compareCharacter = (guess, answer, keys = CHAR_KEYS) => keys.map(k => compareOne(k, guess[k], answer[k]));

// 一次猜測的紀錄（和猜作品同一種格式，畫面與記分共用）
export function characterGuess(guess, answer, number, keys) {
  const same = guess.id === answer.id;
  const shared = !same && guess.workIds.some(id => answer.workIds.includes(id));
  return {
    guessNumber: number, visualNovelId: guess.id, title: guess.title, displayTitle: guess.displayTitle,
    titleStatus: same ? 'exact' : shared ? 'partial' : 'miss',
    comparison: compareCharacter(guess, answer, keys),
    cover: guess.cover, cast: [], kind: 'char', work: guess.works[0] ?? '',
  };
}
