// 猜作品的標籤：VNDB（非劇透）加上 Bangumi 的使用者標籤。全部列在同一列、每個各自判定，不設上限。
import { normalizeRepresentativeTag } from './core/tags.js';

// 作品類型：VNDB 標籤編號與 Bangumi 常見寫法。一部作品可以同時是好幾種，各自判定。
// VNDB 沒有「萌系」標籤，用日常喜劇（g142）推測。
const STYLES = [
  ['劇情作', ['g147'], ['剧情', '剧情向', '剧情作', '剧情神作', '神剧本', '劇情']],
  ['萌系', ['g142'], ['萌', '废萌', '萌系', '萌え', '萌豚', '萌拔']],
  ['泣系', ['g596'], ['催泪', '催泪弹', '泣系', '泣きゲー', '泣きゲ']],
  ['鬱系', ['g693'], ['致郁', '鬱ゲー', '郁系', '胃药', '胃痛']],
  ['燃系', [], ['燃', '燃系', '燃ゲー', '中二', '厨二']],
  // 題材類型
  ['奇幻', ['g2'], ['奇幻', '幻想']],
  ['科幻', ['g105'], ['科幻', 'SF']],
  ['戰鬥', ['g12'], ['战斗', '戰鬥', '动作']],
  ['超能力', ['g6'], ['超能力', '异能']],
  ['懸疑', ['g19'], ['悬疑', '懸疑']],
  ['恐怖', ['g7'], ['恐怖', '惊悚', '猎奇']],
];
// 已經由類型表示的題材，不重複列
const COVERED = { 劇情作: ['剧情'], 泣系: ['催泪'], 鬱系: ['致郁'], 奇幻: ['奇幻'], 科幻: ['科幻'], 戰鬥: ['战斗', '动作'], 超能力: ['超能力'], 懸疑: ['悬疑'], 恐怖: ['恐怖'] };

// 女主屬性：講的是作品裡某位女主角
const HEROINE = {
    g201: '青梅竹馬', g578: '學妹', g113: '學姊', g3203: '妹妹', g110: '妹系', g111: '姐系', g186: '大小姐', g602: '傲嬌', g194: '傲嬌', g193: '傲嬌',
    g107: '冷嬌', g195: '嬌嬌', g681: '元氣', g190: '天然呆', g258: '害羞', g1832: '小惡魔', g108: '天才', g530: '男孩子氣', g64: '大和撫子',
    g719: '面無表情', g257: '怯生生', g607: '高傲', g726: '冒失', g1629: '中二病', g188: '御宅', g875: '雙馬尾', g677: '馬尾', g1053: '呆毛',
    g1196: '白髮', g191: '眼鏡', g1373: '虎牙', g983: '關西腔', g112: '女僕', g115: '巫女', g177: '老師', g829: '服務生', g294: '公主',
    g118: '騎士', g567: '劍士', g138: '魔法使', g474: '獸耳', g331: '貓耳', g130: '吸血鬼', g920: '學生會長', g565: '班長', g564: '轉學生',
    g933: '社長', g343: '雙胞胎', g839: '外國人', g775: '孤兒', g659: '音樂人',
};

// 原作對照表沒有、熱門作品常見的 VNDB 標籤（不收性相關的）
const EXTRA = {
  ...{ g151: '喜剧', g150: '喜剧', g453: '日常', g356: '惡搞', g168: '生死劇', g431: '青春成長' },
    g153: '兇殺推理', g80: '異能戰鬥', g325: '鬥智', g66: '劍鬥', g79: '格鬥', g570: '決鬥', g321: '陰謀', g293: '監禁',
    g1154: '哲學', g8: '死亡恐懼', g599: '美食', g539: '法庭', g302: '政治', g1472: '歧視', g502: '心理創傷', g237: '隱藏身分',
    g3721: '求生', g418: '返鄉', g1366: '重逢', g523: '社團', g538: '學園祭', g1828: '競賽', g223: '宗教', g278: '貓', g811: '夥伴群像',

  // 舞台
    g222: '虛構日本小鎮', g1299: '日本離島', g550: '日本鄉下', g470: '東京', g1321: '大都會', g994: '中世紀奇幻', g1967: '昭和年代',
    g309: '洋館', g424: '孤島', g423: '女校', g318: '教會', g757: '冬天', g4039: '雪', g867: '春天', g1183: '櫻花', g678: '節慶', g1173: '雨',

  // 感情線
  g552: '慢熱戀愛', g336: '三角關係', g1543: '異種戀', g2390: '禁忌戀', g268: '單女主',
  ...HEROINE,
};
// Bangumi 常見的角色屬性寫法
const BGM_HEROINE = { 傲娇: '傲嬌', 青梅竹马: '青梅竹馬', 天然呆: '天然呆', 天然: '天然呆', 大小姐: '大小姐', 学妹: '學妹', 学姐: '學姊', 妹系: '妹系', 巫女: '巫女', 女仆: '女僕', 双马尾: '雙馬尾', 兽耳: '獸耳' };

// 猜角色的「作品性質」不能列這些，否則看起來像是那個角色自己的特徵
export const HEROINE_WORDS = new Set([...Object.values(HEROINE), ...Object.values(BGM_HEROINE), ...Object.keys(BGM_HEROINE)]);

// 排序：VNDB 和 Bangumi 都有的優先（比較可信），再看 Bangumi 的標記人數，最後看 VNDB 的標籤分數
const byTrust = (a, b) => (b.bgm >= 0 && b.vndb >= 0) - (a.bgm >= 0 && a.vndb >= 0) || b.bgm - a.bgm || b.vndb - a.vndb;

// 角色屬性（女主屬性）要標得夠明確才算
const isHeroine = name => /Heroine/.test(name ?? '');

// 一半左右的熱門作品都有，線索價值低，排到最後
const COMMON = new Set(['恋爱', '喜剧', '日常', '校园']);

// 回傳一個清單：作品類型（劇情作、萌系…）排最前面，其餘跟在後面；沒有任何標籤資料回傳 null
export function workTags(vndb = [], bangumi = []) {
  if (!vndb.length && !bangumi.length) return null;
  const open = vndb.filter(t => t.spoilerLevel === 0 && t.category !== 'ero' && (t.score ?? 0) >= 1.5);
  // 每個標籤記下兩邊的份量，-1 表示那一邊沒有
  const styles = new Map(), topics = new Map();
  const add = (map, name, side, value) => {
    const t = map.get(name) ?? { name, vndb: -1, bgm: -1 };
    t[side] = Math.max(t[side], value);
    map.set(name, t);
  };
  for (const [name, ids, words] of STYLES) {
    for (const t of open) if (ids.includes(t.id)) add(styles, name, 'vndb', t.score);
    for (const t of bangumi) if (words.includes(t.name)) add(styles, name, 'bgm', t.count ?? 0);
  }
  const skip = new Set([...styles.keys()].flatMap(s => COVERED[s] ?? []));
  const topic = (name, side, value) => { if (name && !skip.has(name)) add(topics, name, side, value); };
  for (const t of open) {
    if (!EXTRA[t.id]) topic(normalizeRepresentativeTag(t)?.name, 'vndb', t.score);
    else if (!isHeroine(t.name) || t.score >= 1.8) topic(EXTRA[t.id], 'vndb', t.score);
  }
  for (const t of bangumi) {
    topic(BGM_HEROINE[t.name] ?? normalizeRepresentativeTag({ name: t.name, spoilerLevel: 0, category: 'cont' })?.name, 'bgm', t.count ?? 0);
  }
  const sorted = map => [...map.values()].sort(byTrust).map(t => t.name);
  const rest = sorted(topics);
  return [...sorted(styles), ...rest.filter(t => !COMMON.has(t)), ...rest.filter(t => COMMON.has(t))];
}

// 原作對照表的標籤，對應到 VNDB 實際存在的編號（2026-12 逐一查證）
const TOPIC_IDS = {
  恋爱: ['g96'], 纯爱: ['g534'], 百合: ['g97', 'g1986'], BL: ['g98', 'g2002'], 推理: ['g323'], 惊悚: ['g789'], 猎奇: ['g162'],
  心理: ['g253', 'g500', 'g3998'], 超现实: ['g846'], 校园: ['g47', 'g48', 'g389', 'g990'], 现代: ['g143', 'g60', 'g221'], 乡村: ['g1320'],
  架空世界: ['g259'], 末世: ['g68', 'g457'], 太空: ['g53'], 军事: ['g46', 'g456', 'g647'], 魔法: ['g4'], 时间旅行: ['g249'], 轮回: ['g349'],
  失忆: ['g152'], 疾病: ['g167', 'g282', 'g273', 'g196'], 犯罪: ['g322'], 家庭: ['g215', 'g3894'], 友情: ['g710'], 职场: ['g1357', 'g1800', 'g517'],
  网络: ['g1407', 'g1530'], 夏日: ['g760'], 体育: ['g199'], 忍者: ['g50', 'g120', 'g296'], 人外: ['g202', 'g123', 'g400', 'g996', 'g481', 'g491', 'g5'],
  同居: ['g420', 'g308'], 机器人: ['g2103', 'g377'], 赛博朋克: ['g682'], 蒸汽朋克: ['g608'],
};
// 查資料可以選的標籤：和猜測卡上看得到的同一批
export function tagChoices() {
  const byLabel = new Map();
  const add = (label, ids) => byLabel.set(label, [...(byLabel.get(label) ?? []), ...ids]);
  for (const [label, ids] of STYLES) if (ids.length) add(label, ids);
  for (const [id, label] of Object.entries(EXTRA)) add(label, [id]);
  for (const [label, ids] of Object.entries(TOPIC_IDS)) add(label, ids);
  return [...byLabel].map(([label, ids]) => ({ label, ids }));
}
