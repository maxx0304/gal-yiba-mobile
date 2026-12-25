// 讀 VNDB 每日整包資料（https://vndb.org/d14），轉成和 Kana API 同樣形狀的物件，
// 這樣遊戲的換算程式可以原封不動拿來用。
import { createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const ESC = { t: '\t', n: '\n', r: '\r', b: '\b', f: '\f', v: '\v' };
const cell = s => (s === '\\N' ? null : s.includes('\\') ? s.replace(/\\(.)/g, (_, c) => ESC[c] ?? c) : s);
const group = (rows, key) => { const m = new Map(); for (const r of rows) { const k = r[key]; if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; };
const index = (rows, key = 'id') => new Map(rows.map(r => [r[key], r]));
// 整數日期 20040199 → 2004-01；99999999 是未定
const day = n => {
  if (!n || n === '0') return null;
  const [y, m, d] = [n.slice(0, 4), n.slice(4, 6), n.slice(6, 8)];
  return y === '9999' ? 'TBA' : [y, m !== '99' && m, m !== '99' && d !== '99' && d].filter(Boolean).join('-');
};
const latin = (name, roman) => ({ name: roman ?? name, original: roman ? name : null });

export async function openDump(dir) {
  // 只留下需要的列，免得把上億位元組全放進記憶體
  async function table(name, keep = () => true) {
    const cols = readFileSync(`${dir}/db/${name}.header`, 'utf8').trim().split('\t'), rows = [];
    for await (const line of createInterface({ input: createReadStream(`${dir}/db/${name}`), crlfDelay: Infinity })) {
      const parts = line.split('\t'), row = {};
      for (let i = 0; i < cols.length; i++) row[cols[i]] = cell(parts[i]);
      if (keep(row)) rows.push(row);
    }
    return rows;
  }

  const vnRows = index(await table('vn'));
  const titles = group(await table('vn_titles'), 'id');
  const releaseRows = index(await table('releases'));
  const relVn = await table('releases_vn');
  const byVn = group(relVn, 'vid'), byRelease = group(relVn, 'id');
  const relProducers = group(await table('releases_producers'), 'id');
  const relPlatforms = group(await table('releases_platforms'), 'id'), relTitles = group(await table('releases_titles'), 'id');
  const producers = index(await table('producers'));
  const tags = index(await table('tags')), tagParents = await table('tags_parents');
  const relations = group(await table('vn_relations'), 'id');
  const animated = new Set((await table('vn_anime')).map(r => r.id));
  const staffRows = group(await table('vn_staff'), 'id'), seiyuu = group(await table('vn_seiyuu'), 'id');
  const aliasRows = await table('staff_alias'), alias = index(aliasRows, 'aid'), pen = group(aliasRows, 'id'), staff = index(await table('staff'));
  const today = new Date().toISOString().slice(0, 10).replaceAll('-', '');

  // 標籤投票。分數 = 贊成票的平均 ×（贊成 − 反對）÷ 總票數，和官方查詢的結果一致
  const votes = new Map(), barred = new Set((await table('users', r => r.perm_tag === 'f')).map(r => r.id));
  await table('tags_vn', r => {
    if (r.ignore === 't' || barred.has(r.uid)) return false;
    if (!votes.has(r.vid)) votes.set(r.vid, new Map());
    const box = votes.get(r.vid);
    const t = box.get(r.tag) ?? { up: 0, down: 0, sum: 0, sn: 0, spoil: 0 };
    if (r.vote > 0) { t.up++; t.sum += Number(r.vote); } else t.down++;
    if (r.spoiler != null) { t.sn++; t.spoil += Number(r.spoiler); }
    box.set(r.tag, t);
    return false;
  });
  function tagsOf(id) {
    return [...votes.get(id) ?? []].flatMap(([tag, v]) => {
      const t = tags.get(tag), rating = v.up && v.sum / v.up * (v.up - v.down) / (v.up + v.down);
      if (!t || rating <= 0) return [];
      const s = v.sn ? v.spoil / v.sn : Number(t.defaultspoil);
      return [{ id: tag, name: t.name, category: t.cat, rating: Math.round(rating * 100) / 100, spoiler: s > 1.3 ? 2 : s > 0.4 ? 1 : 0 }];
    });
  }
  const family = root => { const set = new Set([root]); for (let n = 0; n !== set.size;) { n = set.size; for (const r of tagParents) if (set.has(r.parent)) set.add(r.id); } return set; };

  let images = new Map();
  const picture = id => {
    const i = images.get(id);
    if (!i) return null;
    const [, kind, n] = /^([a-z]+)(\d+)$/.exec(id), at = `${n.slice(-2).padStart(2, '0')}/${n}.jpg`;
    const url = `https://t.vndb.org/${kind}/${at}`;
    const small = kind !== 'cv' || (Number(i.width) <= 256 && Number(i.height) <= 400);
    return { url, thumbnail: small ? url : `https://t.vndb.org/${kind}.t/${at}`, sexual: Number(i.c_sexual_avg) / 100, violence: Number(i.c_violence_avg) / 100 };
  };
  const person = r => { const a = alias.get(r.aid), s = staff.get(a?.id); return a && { id: a.id, ...latin(a.name, a.latin), lang: s?.lang }; };

  function name(id) {
    const row = vnRows.get(id), list = titles.get(id) ?? [], main = list.find(t => t.lang === row.olang) ?? list[0];
    return { id, title: main.latin ?? main.title, alttitle: main.latin ? main.title : null, titles: list.map(t => ({ lang: t.lang, title: t.title })) };
  }
  // 不含體驗版、還沒發售的版本
  const releasesOf = id => (byVn.get(id) ?? []).map(r => ({ ...releaseRows.get(r.id), rtype: r.rtype }));
  function vn(id) {
    const row = vnRows.get(id), all = releasesOf(id), real = all.filter(r => r.rtype !== 'trial');
    const out = real.filter(r => r.released !== '0' && r.released <= today);
    const developers = [...new Set(all.filter(r => r.official === 't').flatMap(r => (relProducers.get(r.id) ?? []).filter(p => p.developer === 't').map(p => p.pid)))];
    return {
      ...name(id),
      aliases: (row.alias ?? '').split('\n').map(s => s.trim()).filter(Boolean),
      olang: row.olang, length: Number(row.length) || null, description: row.description,
      released: day(real.filter(r => r.official === 't' && r.released !== '0').map(r => r.released).sort()[0]),
      rating: row.c_rating == null ? null : Number(row.c_rating) / 10, votecount: Number(row.c_votecount),
      developers: developers.map(p => ({ id: p, ...latin(producers.get(p).name, producers.get(p).latin) })),
      languages: [...new Set(out.flatMap(r => (relTitles.get(r.id) ?? []).filter(t => t.mtl === 'f').map(t => t.lang)))].sort(),
      platforms: [...new Set(out.flatMap(r => (relPlatforms.get(r.id) ?? []).map(p => p.platform)))].sort(),
      staff: (staffRows.get(id) ?? []).map(r => ({ ...person(r), role: r.role })),
      va: (seiyuu.get(id) ?? []).map(r => ({ character: { id: r.cid }, staff: person(r) })),
      relations: (relations.get(id) ?? []).map(r => ({ id: r.vid, relation: r.relation, relation_official: r.official === 't' })),
      tags: tagsOf(id),
      image: picture(row.c_image ?? row.image),
    };
  }

  const lines = s => (s ?? '').split('\n').map(x => x.trim()).filter(Boolean);
  return {
    vn, animated,
    // 公司、人物的所有寫法（含別名、別的筆名）
    companyNames: id => { const p = producers.get(id); return [p.name, p.latin, ...lines(p.alias)].filter(Boolean); },
    staffNames: id => (pen.get(id) ?? []).flatMap(a => [a.name, a.latin]).filter(Boolean),
    // 出題範圍：日文、非乙女，照票數排
    popular(limit, otome) {
      const bad = family(otome);
      const isOtome = id => tagsOf(id).some(t => bad.has(t.id) && t.spoiler === 0);
      const sorted = [...vnRows.values()].filter(r => r.olang === 'ja').sort((a, b) => b.c_votecount - a.c_votecount || a.id.slice(1) - b.id.slice(1));
      const ids = [];
      for (const r of sorted) { if (!isOtome(r.id)) ids.push(r.id); if (ids.length === limit) break; }
      return ids;
    },
    allAges: id => !releasesOf(id).some(r => r.has_ero === 't'),
    releases: id => releasesOf(id).map(r => ({
      released: day(r.released), minage: r.minage == null ? null : Number(r.minage), has_ero: r.has_ero === 't', official: r.official === 't',
      vns: byRelease.get(r.id).map(v => ({ id: v.vid, rtype: v.rtype })),
      producers: (relProducers.get(r.id) ?? []).map(p => ({ name: producers.get(p.pid).latin ?? producers.get(p.pid).name, publisher: p.publisher === 't' })),
    })),
    // 圖片分級檔很大，角色選好後一次讀
    async loadImages(ids) { const want = new Set(ids); images = index(await table('images', r => want.has(r.id))); },
    coverIds: ids => ids.map(id => vnRows.get(id)).map(r => r.c_image ?? r.image).filter(Boolean),
    // 在這些作品裡是主角、主要角色或配角的所有角色
    async characters(ids) {
      const wanted = new Set(ids), roles = new Set(['main', 'primary', 'side']);
      const links = await table('chars_vns'), cids = new Set(links.filter(r => wanted.has(r.vid) && roles.has(r.role) && r.spoil === '0').map(r => r.id));
      const works = group(links.filter(r => cids.has(r.id)), 'id');
      const names = group(await table('chars_names', r => cids.has(r.id)), 'id'), traits = index(await table('traits'));
      const own = group(await table('chars_traits', r => cids.has(r.id)), 'id');
      const rows = await table('chars', r => cids.has(r.id));
      await this.loadImages([...rows.map(r => r.image), ...this.coverIds(ids)].filter(Boolean));
      const summary = new Map();
      const work = id => {
        if (!summary.has(id)) { const v = vn(id); summary.set(id, { ...name(id), released: v.released, rating: v.rating, votecount: v.votecount, developers: v.developers }); }
        return summary.get(id);
      };
      return rows.map(r => {
        // 角色本名：原文語言那一筆
        const n = names.get(r.id) ?? [], home = vnRows.get(works.get(r.id)[0].vid)?.olang, main = n.find(x => x.lang === home) ?? n.find(x => x.lang === 'ja') ?? n[0];
        return {
          id: r.id, ...latin(main.name, main.latin), sex: [r.sex, r.spoil_sex ?? r.sex], age: Number(r.age) || null, height: Number(r.height) || null, image: picture(r.image),
          vns: works.get(r.id).map(v => ({ ...work(v.vid), role: v.role, spoiler: Number(v.spoil) })),
          traits: (own.get(r.id) ?? []).map(t => { const x = traits.get(t.tid); return { id: t.tid, name: x.name, group_name: traits.get(x.gid)?.name ?? x.name, sexual: x.sexual === 't', spoiler: Number(t.spoil), lie: t.lie === 't' }; }),
        };
      });
    },
  };
}
