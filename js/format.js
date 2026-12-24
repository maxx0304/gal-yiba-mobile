// 比較項名稱與數值的顯示文字（不碰 DOM，線索板與畫面共用）
import { toTraditional } from './zh.js';

export const LABELS = {
  developer: '開發商', publisher: '發行商', scenarioWriter: '劇本家', heroineHairColor: '女主髮色',
  releaseYear: '發售年份', playtime: '遊戲長度', vndbRating: 'VNDB 評分', bangumiRating: 'Bangumi 評分',
  vndbVoteCount: 'VNDB 人氣', bangumiVoteCount: 'Bangumi 人氣', animeAdaptation: '動畫化',
  ageRating: '分級', platforms: '平台', languages: '語言版本', tags: '類型與題材',
  sex: '性別', role: '身分', hair: '髮色', eyes: '瞳色', age: '年齡', height: '身高', appearances: '登場作品數',
  debutYear: '初登場', latestYear: '最新登場', topRating: '作品最高評分', popularity: '作品人氣', voice: '聲優', traits: '角色特徵',
};
const WORDS = {
  very_short: '極短', short: '短篇', medium: '中篇', long: '長篇', very_long: '超長篇',
  none: '沒動畫化', announced: '動畫未播出', has_adaptation: '有動畫化',
  all_ages: '全年齡', restricted: '限制級', unknown: '未知',
  black: '黑', blond: '金', blue: '藍', brown: '棕', cyan: '青', green: '綠', grey: '灰', multicolored: '多色',
  orange: '橙', pink: '粉', red: '紅', teal: '藍綠', violet: '紫', white: '白',
};
const LANG = {
  ja: '日', en: '英', 'zh-Hans': '簡中', 'zh-Hant': '繁中', ko: '韓', ru: '俄', es: '西', fr: '法', de: '德',
  it: '義', 'pt-br': '葡（巴西）', vi: '越', th: '泰', id: '印尼', pl: '波', tr: '土', uk: '烏', ar: '阿',
};
export const tagText = tag => toTraditional(tag);

export function formatValue(key, value) {
  if (value == null) return '沒有資料';
  if (Array.isArray(value)) {
    if (!value.length) return '沒有資料';
    if (key === 'tags') return value.map(tagText).join('、');
    if (key === 'languages') {
      const names = value.map(v => LANG[v] ?? v);
      return names.length > 6 ? `${names.slice(0, 6).join('、')}…共 ${names.length} 種` : names.join('、');
    }
    return value.map(v => (key === 'heroineHairColor' ? WORDS[v] ?? v : v)).join('、');
  }
  if (typeof value === 'number') {
    if (key === 'popularity') return `${value.toLocaleString('zh-TW')} 票`;
    if (key === 'topRating') return value.toFixed(2);
    if (key === 'age') return `${value} 歲`;
    if (key === 'height') return `${value} cm`;
    if (key === 'appearances') return `${value} 部`;
    if (key === 'vndbVoteCount' || key === 'bangumiVoteCount') return `${value.toLocaleString('zh-TW')} 票`;
    if (key === 'vndbRating') return value.toFixed(2);
    if (key === 'bangumiRating') return value.toFixed(1);
    return String(value);
  }
  return WORDS[value] ?? value;
}

export function symbol(r) {
  if (r.hint === 'more') return '+';
  if (r.hint === 'fewer') return '−';
  if (r.direction === 'higher') return '↑';
  if (r.direction === 'lower') return '↓';
  return { exact: '✓', partial: '≈', miss: '✕', unknown: '?' }[r.status];
}
export function verdictText(r) {
  const status = { exact: '相同', partial: '接近', miss: '不對', unknown: '沒有資料' }[r.status];
  const hint = { more: '，答案更多', fewer: '，答案更少', same_family: '，同集團' }[r.hint] ?? '';
  const dir = { higher: '，答案更高', lower: '，答案更低' }[r.direction] ?? '';
  return status + hint + dir;
}
