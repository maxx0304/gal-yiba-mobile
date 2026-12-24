// 部署前執行：node tools/stamp.mjs
// GitHub Pages 讓瀏覽器把檔案暫存 10 分鐘。這裡把版本號寫進 index.html 裡每個程式與樣式的網址，
// 手機一拿到新的 index.html 就一定拿到整套新檔，不會新舊混用。
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const list = dir => readdirSync(new URL(dir, root), { withFileTypes: true })
  .flatMap(e => (e.isDirectory() ? list(`${dir}${e.name}/`) : e.name.endsWith('.js') ? [`${dir}${e.name}`] : []));

export function stamped() {
  const modules = list('js/').sort();
  const hash = createHash('sha256');
  for (const path of [...modules, 'style.css']) hash.update(path).update(read(path));
  const v = hash.digest('hex').slice(0, 8);
  const map = { imports: Object.fromEntries(modules.map(p => [`./${p}`, `./${p}?v=${v}`])) };
  return read('index.html')
    .replace(/\n *<script type="importmap">.*<\/script>/, '')
    .replace(/href="style\.css[^"]*"/, `href="style.css?v=${v}"`)
    .replace(/( *)<script type="module" src="js\/app\.js[^"]*"><\/script>/,
      (_, pad) => `${pad}<script type="importmap">${JSON.stringify(map)}</script>\n${pad}<script type="module" src="js/app.js?v=${v}"></script>`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(new URL('index.html', root), stamped());
