// 產生題庫快照：node tools/build-snapshot.mjs [--limit 1024] [--dump 已解開的 VNDB 整包] [--bangumi 已解開的 Bangumi 整包]
// 熱門作品與其角色的比較資料存成 data/，玩的時候就不用一直查 API。
// 來源是 VNDB 每日整包、Bangumi 每週整包（只有文字，圖片只記網址），用和遊戲同一套換算程式。
import { mkdirSync, readFileSync, writeFileSync, createWriteStream, existsSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createZstdDecompress } from 'node:zlib';
import vm from 'node:vm';
import { openDump } from './vndb-dump.mjs';
import { openBangumi } from './bangumi-dump.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; };
const LIMIT = Number(arg('limit', 1024)), DUMP = arg('dump', '.snapshot-cache/vndb'), BANGUMI = arg('bangumi', '.snapshot-cache/bangumi'), root = new URL('../', import.meta.url);
const path = p => new URL(p, root);

// 繁簡轉換在網頁裡是一般 script，這裡照樣載入
globalThis.window = globalThis;
for (const f of ['vendor/opencc-t2cn.js', 'js/cc-simplified.js', 'vendor/opencc-cn2t.js', 'js/cc-traditional.js']) vm.runInThisContext(readFileSync(path(f), 'utf8'));

const V = await import(path('js/vndb.js')), C = await import(path('js/character.js'));
const { toTraditional } = await import(path('js/zh.js'));

const log = (...x) => console.log(new Date().toISOString().slice(11, 19), ...x);

// 1. 整包資料（下載過就不再下載）
async function download(url, file) {
  log('下載', url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`下載失敗 ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), ...(url.endsWith('.zst') ? [createZstdDecompress()] : []), createWriteStream(file));
}
if (!existsSync(`${DUMP}/db`)) {
  mkdirSync(DUMP, { recursive: true });
  await download('https://dl.vndb.org/dump/vndb-db-latest.tar.zst', `${DUMP}/db.tar`);
  execFileSync('tar', ['-xf', `${DUMP}/db.tar`, '-C', DUMP]);
  rmSync(`${DUMP}/db.tar`);
}
if (!existsSync(`${BANGUMI}/subject-characters.jsonlines`)) {
  mkdirSync(BANGUMI, { recursive: true });
  const latest = await (await fetch('https://raw.githubusercontent.com/bangumi/Archive/master/aux/latest.json')).json();
  await download(latest.browser_download_url, `${BANGUMI}/dump.zip`);
  execFileSync('unzip', ['-oq', `${BANGUMI}/dump.zip`, 'subject.jsonlines', 'character.jsonlines', 'subject-characters.jsonlines', '-d', BANGUMI]);
  rmSync(`${BANGUMI}/dump.zip`);
}
const dump = await openDump(DUMP);
const ids = dump.popular(LIMIT, 'g542'), wanted = new Set(ids);
const characters = await dump.characters(ids);
const vns = ids.map(dump.vn);
const castBy = new Map(ids.map(id => [id, []]));
for (const c of characters) for (const id of new Set(c.vns.map(v => v.id))) castBy.get(id)?.push(c);
const full = characters.filter(c => C.openWorks(c).some(v => wanted.has(v.id) && (v.role === 'main' || v.role === 'primary')));
log('作品', vns.length, '票數下限', vns.at(-1).votecount, '角色', characters.length, '其中主要', full.length);

// 2. 主要角色出場過的所有作品（聲優、標籤、系列）
const worksOf = c => C.openWorks(c).sort((a, b) => (b.votecount ?? 0) - (a.votecount ?? 0)).slice(0, 20);
const castVns = new Map([...new Set(full.flatMap(c => worksOf(c).map(v => v.id)))].map(id => [id, dump.vn(id)]));

// 3. Bangumi：評分、中文名、使用者標籤、角色的中文名與出場動畫
const bgm = await openBangumi(BANGUMI);
const bangumi = new Map(vns.map(vn => {
  const names = [vn.alttitle, ...vn.titles.filter(t => t.lang === 'ja').map(t => t.title), vn.title].filter(Boolean);
  return [vn.id, bgm.info(vn.id, names[0], [...new Set([...names, ...vn.titles.map(t => t.title), ...vn.aliases])], Number(vn.released?.slice(0, 4)) || null)];
}));
const person = new Map(characters.map(c => [c.id, bgm.character((c.original || c.name).replace(/\s+/g, ''), C.rawTitles(c))]));
const matched = [...bangumi.values()].filter(Boolean).length;
log('Bangumi 對到作品', matched, '角色', [...person.values()].filter(Boolean).length);
if (matched < vns.length * 0.9) throw new Error('Bangumi 對到的太少，資料格式可能變了，這次不更新');

// 4. 換算並寫檔
const works = [], casts = {}, people = {}, companies = new Map(), staff = new Map();
const keysOf = names => [...new Set(names.map(V.searchKey).filter(Boolean))];
const bucket = (id, n) => Number(id.slice(1)) % n;
const put = (box, n, id, value) => { (box[bucket(id, n)] ??= {})[id] = value; };
for (const vn of vns) {
  const cast = castBy.get(vn.id);
  // 介紹文字另有版權，不收
  const { summary, summaryLang, tagDetails, provenance, ...w } = V.toVisualNovel(vn, {
    release: V.summarizeReleases(vn.id, dump.releases(vn.id)), anime: dump.animated.has(vn.id), hair: V.hairColors(vn.id, cast), bangumi: bangumi.get(vn.id) ?? null, cast: V.castOf(vn.id, cast),
  });
  // find：搜尋用的寫法先算好，手機就不必開頁時轉換幾千個名字
  const { item, ...find } = V.indexEntry(vn), zh = V.searchKey(bangumi.get(vn.id)?.nameZh);
  if (zh && !find.names.includes(zh)) find.names.push(zh);
  // tags：查資料用的標籤編號，和猜測卡同一個標準（非劇透、1.5 分以上）
  find.tags = vn.tags.filter(t => t.spoiler === 0 && t.category !== 'ero' && t.rating >= 1.5).map(t => t.id);
  find.makers = vn.developers.map(d => d.id);
  for (const d of vn.developers) companies.set(d.id, [d.id, d.name, d.original, keysOf(dump.companyNames(d.id))]);
  for (const s of vn.staff) {
    const { scenarioWriter, artist } = V.staffOf([s]), name = scenarioWriter[0] ?? artist[0];
    if (name) staff.set(name, new Set([...staff.get(name) ?? [], ...keysOf([name, ...dump.staffNames(s.id)])]));
  }
  works.push({ ...w, allAges: dump.allAges(vn.id), find: { ...find, sub: item.sub } });
  put(casts, 64, vn.id, C.castRows(cast, vn.id));
}
for (const c of full) {
  const open = worksOf(c), list = open.map(v => castVns.get(v.id)).filter(Boolean);
  const relations = Object.fromEntries(list.map(v => [v.id, V.seriesKeys(v.id, v.relations)]));
  const va = list.flatMap(v => v.va ?? []).filter(x => x.character?.id === c.id).map(x => x.staff);
  put(people, 256, c.id, C.toCharacter(c, va, relations, C.genreTags(open, list, bangumi.get(open[0].id)?.tags), person.get(c.id)?.appears ?? [], castVns.get(open[0].id)?.staff));
}
// 角色名搜尋用（欄位順序見 js/snapshot.js），熱門作品的排前面
const place = new Map(ids.map((id, i) => [id, i])), rankOf = c => Math.min(...C.openWorks(c).map(v => place.get(v.id) ?? Infinity));
const names = characters.sort((a, b) => rankOf(a) - rankOf(b)).map(c => {
  const x = V.characterItem(c, ids);
  return x && [c.id, x.title, x.sub, x.id, x.work, x.image, V.searchKey(x.title), V.searchKey(x.sub), V.searchKey(person.get(c.id)?.zh)];
}).filter(Boolean);

rmSync(path('data'), { recursive: true, force: true });
const hash = createHash('sha256'), sizes = {};
const write = (file, data) => { const text = JSON.stringify(data); hash.update(file).update(text); mkdirSync(new URL('.', path(file)), { recursive: true }); writeFileSync(path(file), text); };
write('data/works.json', works);
write('data/names.json', names);
write('data/makers.json', { companies: [...companies.values()], staff: [...staff].map(([name, keys]) => [name, [...keys]]) });
for (const [n, d] of Object.entries(casts)) write(`data/cast/${n}.json`, d);
for (const [n, d] of Object.entries(people)) write(`data/people/${n}.json`, d);
for (const n of ['works', 'makers', 'names']) sizes[n] = statSync(path(`data/${n}.json`)).size;
writeFileSync(path('js/snapshot-version.js'), `// 由 tools/build-snapshot.mjs 產生：題庫快照的版本\nexport const SNAPSHOT = '${hash.digest('hex').slice(0, 10)}';\n// 大檔解開後的位元組數，算下載進度用\nexport const SIZES = ${JSON.stringify(sizes)};\n`);
log('完成：作品', works.length, '角色', full.length, '可搜尋角色', names.length);
