// 產生 js/trait-zh.js：VNDB 角色特徵的中譯。
// 譯文取自 aotmd 的 VNDBTranslatorLib（MIT，https://greasyfork.org/scripts/445990），只讀文字、不執行它。
// 用法：node tools/build-traits.mjs <下載好的 VNDBTranslatorLib.js 路徑>
import { readFileSync, writeFileSync } from 'node:fs';
import { post } from '../js/vndb.js';

// 性相關與身體部位一律不收（不少角色是學生）
const BLOCK = /breast|chest|boob|\bbutt|hips\b|thigh|panti|panty|pantsu|underwear|\bbras?\b|lingerie|virgin|pregnan|bloomer|swimsuit|bikini|nipple|crotch|naked|nude|sex|erotic|porn|rape|molest|abuse|slave|prostitut|incest|loli|shota|masturb|genital|penis|vagin|\banal\b|fetish|bondage|orgasm|condom|semen|lactat|pubic|cameltoe|upskirt|diaper|urin|enema|tentacle|exhibition|nympho|lewd|seduc|harem|grop|\bbriefs\b|boxer|thong|garter|jockstrap|g-string|latex|corset|bustier|loincloth|torn|damage/i;

const source = readFileSync(process.argv[2], 'utf8');
const zh = new Map();
for (const [, key, value] of source.matchAll(/^\s*("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*")\s*,?/gm)) {
  try {
    // 拿掉粗翻記號與括號裡的日文
    const text = JSON.parse(value).replace(/[°']+$/, '').replace(/[（(][^（()）]*[\u3040-\u30ff][^（()）]*[)）]/g, '').trim();
    if (/[\u4e00-\u9fff]/.test(text)) zh.set(JSON.parse(key), text);
  } catch { /* 不是單純字串的行略過 */ }
}

const traits = [];
for (let page = 1; ; page++) {
  const r = await post('trait', { fields: 'name,group_name,sexual', results: 100, page, sort: 'id' });
  traits.push(...r.results);
  if (!r.more) break;
}
const usable = traits.filter(t => t.group_name && !t.sexual && !/Sexual/.test(t.group_name) && !BLOCK.test(t.name));
const table = Object.fromEntries(usable.filter(t => zh.has(t.name)).map(t => [t.name, zh.get(t.name)]).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(new URL('../js/trait-zh.js', import.meta.url),
  `// 由 tools/build-traits.mjs 產生，不要手改。譯文：aotmd 的 VNDBTranslatorLib（MIT）。\nexport default ${JSON.stringify(table)};\n`);
console.log(`可用特徵 ${usable.length}，有中譯 ${Object.keys(table).length}`);
