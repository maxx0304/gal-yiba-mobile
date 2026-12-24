import { describe, expect, it } from 'vitest';
import { matchSubject, summaryOf } from '../js/bangumi.js';
import {
  summarizeReleases, hairColors, toVisualNovel, poolFilters, matchesTags, dailyChoice, pickAnswerId, api, safeImage,
} from '../js/vndb.js';

const release = (patch, rtype = 'complete') => ({ official: true, vns: [{ id: 'v1', rtype }], producers: [], has_ero: false, minage: 0, released: '2004-04-28', ...patch });

describe('VNDB 欄位轉換（規則同原作）', () => {
  it('年份只看官方完整版；有成人內容就是限制級', () => {
    const r = summarizeReleases('v1', [
      release({ released: '2001-01-01' }, 'trial'), release({ released: '2002-01-01', official: false }),
      release({ released: '2005-01-01', has_ero: true, minage: 18 }), release({ released: '2004-04-28' }),
    ]);
    expect(r).toMatchObject({ date: '2004-04-28', ageRating: 'restricted' });
  });
  it('只有 0–15 歲分級是全年齡', () => {
    expect(summarizeReleases('v1', [release({ minage: 15 })]).ageRating).toBe('all_ages');
    expect(summarizeReleases('v1', [release({ minage: null })]).ageRating).toBeNull();
  });
  it('髮色只取非劇透的主要女角色', () => {
    const c = (role, spoiler, trait, sex = 'f') => ({ sex: [sex], vns: [{ id: 'v1', role, spoiler: 0 }], traits: [{ id: trait, spoiler, lie: false }] });
    expect(hairColors('v1', [c('primary', 0, 'i8'), c('primary', 2, 'i7'), c('side', 0, 'i10'), c('primary', 0, 'i4', 'm')])).toEqual(['pink']);
  });
  it('缺資料的欄位是 null', () => {
    const vn = toVisualNovel({ id: 'v1', title: 'T', titles: [{ lang: 'zh-Hans', title: '标题' }], votecount: 3, developers: [{ id: 'p24', name: 'Key' }] },
      { release: null, anime: false, hair: [], bangumi: null });
    expect(vn).toMatchObject({ publisher: null, heroineHairColor: null, bangumiRating: null, playtime: null, releaseYear: null, developerFamilyIds: ['visual-arts'] });
  });
  it('情色或血腥封面不顯示', () => {
    expect(safeImage({ sexual: 1.2, violence: 0, thumbnail: 'x' })).toBeNull();
    expect(safeImage({ sexual: 0, violence: 0, thumbnail: 'x' })).toBe('x');
  });
});

describe('題庫', () => {
  const pool = { fameTier: 'novice', includeTags: [], excludeTags: [], tagMode: 'all', allAgesOnly: false, includeOtome: false, includeChina: false, includeWest: false, maxTagSpoilerLevel: 0 };
  it('預設只要日系、不含乙女', () => {
    expect(poolFilters(pool)).toEqual(['and', ['olang', '=', 'ja'], ['tag', '!=', 'g542']]);
    expect(poolFilters({ ...pool, includeChina: true, includeWest: true, includeOtome: true })).toEqual(['id', '>=', 'v1']);
  });
  it('標籤條件看代表標籤', () => {
    const vn = { tags: [{ id: 'g47', name: 'School', rating: 2, spoiler: 0, category: 'cont' }] };
    expect(matchesTags(vn, { ...pool, includeTags: ['校园'] })).toBe(true);
    expect(matchesTags(vn, { ...pool, excludeTags: ['校园'] })).toBe(false);
  });
  it('不超出熱門前 N，且避開最近出過的', async () => {
    const real = api.fetch;
    api.fetch = async (_, init) => {
      const { page } = JSON.parse(init.body);
      return { ok: true, json: async () => ({ results: Array.from({ length: 50 }, (_, i) => ({ id: `v${(page - 1) * 50 + i + 1}`, tags: [] })), more: true }) };
    };
    for (let i = 0; i < 30; i++) expect(Number((await pickAnswerId(pool, 100, [], [])).slice(1))).toBeLessThanOrEqual(100);
    expect(await pickAnswerId(pool, 100, [{ id: 'v1' }, { id: 'v2' }], ['v1'])).toBe('v2');
    api.fetch = real;
  });
  it('每日一題：同一天固定，清單多一部多半不變', () => {
    const ids = Array.from({ length: 50 }, (_, i) => `v${i + 1}`);
    const a = dailyChoice('2026-12-24', ids);
    expect(dailyChoice('2026-12-24', [...ids].reverse())).toBe(a);
    const days = new Set(Array.from({ length: 30 }, (_, d) => dailyChoice(`2026-11-${d + 1}`, ids)));
    expect(days.size).toBeGreaterThan(10);
  });
});

describe('Bangumi 對應', () => {
  const s = (name, name_cn, air_date, total = 10) => ({ name, name_cn, air_date, rating: { total, score: 8 } });
  it('日文原名完全相符優先，同名取年份最近', () => {
    const list = [s('AIR', '', '2015-01-01'), s('AIR', '青空', '2000-09-08'), s('AIRFORCE', '', '2000-01-01')];
    expect(matchSubject('AIR', [], 2000, list).name_cn).toBe('青空');
  });
  it('可用中文別名對上；對不上就不猜', () => {
    expect(matchSubject('Totally Different', ['千恋万花'], 2016, [s('千恋＊万花', '千恋万花', '2016-07-29')])).toBeTruthy();
    expect(matchSubject('サクラノ詩', [], 2015, [s('サクラの唄', '', '')])).toBeNull();
  });
  it('中日文並列時只留中文段落', () => {
    const zh = '在一座連公車都不通的深山裡，有個叫做穗織的小鎮，甚至連城鎮的現代化都慢了半拍。';
    expect(summaryOf(`${zh}\r\n\r\n公共交通機関もないような山の中にある町です。`)).toBe(zh);
  });
  it('日文簡介不當中文用', () => {
    expect(summaryOf('これは日本語のあらすじです。主人公は学園に通う普通の少年でした。')).toBeNull();
  });
});
