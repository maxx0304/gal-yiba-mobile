// 用多支模擬手機跑完整對局。需要全域安裝的 playwright 與 Chromium、可連到 VNDB／Bangumi 的網路。
// 連線配對用本機的 PeerServer（npm 的 peer 套件），不經過公用伺服器。
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { execSync } from 'node:child_process';
import { extname, join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { PeerServer } = require('peer');
let playwright;
try { playwright = require('playwright'); } catch { playwright = require(join(execSync('npm root -g').toString().trim(), 'playwright')); }
const { chromium, devices } = playwright;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.env.SHOTS || join(root, 'node_modules/.shots');
await mkdir(shots, { recursive: true });

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const web = createServer(async (req, res) => {
  const path = join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  try {
    const body = await readFile(path);
    res.writeHead(200, { 'Content-Type': `${TYPES[extname(path)] ?? 'application/octet-stream'}; charset=utf-8` });
    res.end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => web.listen(8799, r));
const peer = PeerServer({ port: 9099, path: '/', host: '127.0.0.1' });
const URL_ = 'http://localhost:8799/';

const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const browser = await chromium.launch({ proxy });
const errors = [];
async function phone(label) {
  const context = await browser.newContext({ ...devices['iPhone 13'], locale: 'zh-TW' });
  await context.addInitScript(() => {
    window.PEER_OPTIONS = { host: '127.0.0.1', port: 9099, path: '/', secure: false, config: { iceServers: [] } };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on('pageerror', e => errors.push(`${label}: ${e.message}`));
  if (process.env.DEBUG_E2E) page.on('console', m => console.log(label, m.text()));
  page.on('dialog', d => d.accept());
  await page.goto(URL_);
  return page;
}
const shot = (page, name, full = false) => page.screenshot({ path: join(shots, `${name}.png`), fullPage: full });
const tap = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
const see = (page, text) => page.getByText(text).first().waitFor();
const check = (ok, what) => { if (!ok) throw new Error(`檢查失敗：${what}`); console.log('✓', what); };

async function searchSheet(page, query, id) {
  await page.getByRole('searchbox', { name: '搜尋' }).fill(query);
  await page.locator('.sheet .hint[role=status]').filter({ hasText: '搜尋結果' }).waitFor();
  await page.locator(`.results button[data-id="${id}"]`).click();
}
async function guess(page, query, id) {
  await tap(page, '猜一部作品');
  await searchSheet(page, query, id);
  await page.getByRole('button', { name: /^就猜/ }).click();
}
const done = page => page.locator('.sheet > header').last().getByRole('button', { name: '關閉' }).click();
const WORKS = [['CLANNAD', 'v4'], ['命運石之門', 'v2002'], ['千恋万花', 'v19073']];
const NAMES = Object.fromEntries(WORKS.map(([q, id]) => [id, q]));
async function addWorks(page) {
  await page.getByRole('button', { name: /^指定作品與條件/ }).click();
  await page.getByRole('button', { name: '＋ 搜尋作品加入' }).click();
  for (const [q, id] of WORKS) await searchSheet(page, q, id);
  await done(page);
  await done(page);
}
const answerOf = host => host.evaluate(() => JSON.parse(sessionStorage.getItem('host')).room.round.answer.id);
async function joinRoom(page, code, name) {
  await page.goto(`${URL_}?room=${code}`);
  await page.getByLabel('你的暱稱').fill(name);
  await tap(page, '加入');
  await page.getByText('等房主按開始').waitFor();
}
const noOverflow = async (page, name) => check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}沒有超出寬度`);
const cards = page => page.locator('main > article.guess');

try {
  const host = await phone('房主');
  await shot(host, '01-home');
  await host.getByLabel('你的暱稱').fill('阿明');
  await tap(host, '開房間');
  const code = (await host.locator('.room-code').textContent()).trim();
  const a = await phone('a'), b = await phone('b');
  await joinRoom(a, code, '小美');
  await joinRoom(b, code, '阿豪');
  await see(host, '到場 3 人');
  await shot(host, '02-lobby');
  await addWorks(a);
  await host.getByRole('button', { name: /指定 3 部/ }).waitFor();
  check(true, '玩家指定的作品同步到房主');
  await host.getByRole('button', { name: '加 1 分' }).click();
  await host.locator('.stepper output', { hasText: '4 分' }).waitFor();
  await host.getByRole('button', { name: '減 1 分' }).click();
  await host.locator('.stepper output', { hasText: '3 分' }).waitFor();
  await noOverflow(host, '房間畫面');
  await tap(host, '開始');
  await Promise.all([host, a, b].map(p => p.locator('#timer').waitFor()));
  check(true, '房主按開始，三支手機一起進入');

  let answer = await answerOf(host);
  const wrong = Object.keys(NAMES).filter(id => id !== answer);
  await a.getByRole('button', { name: '猜一部作品' }).click();
  await a.locator('.results button .cover').first().waitFor();
  await shot(a, '03-search');
  await a.locator('.sheet button[data-kind="char"]').click();
  await a.locator('.results button img.portrait').first().waitFor();
  check(true, '搜角色：熱門角色附立繪');
  await a.getByRole('searchbox', { name: '搜尋' }).fill('真紅');
  await a.locator('.sheet .hint[role=status]').filter({ hasText: '搜尋結果' }).waitFor();
  await a.locator('.results button img.portrait').first().waitFor();
  check((await a.locator('.results button').first().textContent()).includes('《'), '打角色名即時列出立繪與出自哪部');
  await a.waitForTimeout(2500);
  await shot(a, '03b-characters');
  await done(a);
  await guess(a, NAMES[wrong[0]], wrong[0]);
  await cards(a).first().waitFor();
  await guess(a, NAMES[wrong[1]], wrong[1]);
  await cards(a).nth(1).waitFor();
  check((await cards(a).first().locator('h1, header b').textContent()).length > 0 && await cards(a).first().locator('.val').count() >= 10, '每次猜測一張卡，最新在上');
  check(await cards(a).first().locator('.cast img').count() > 0, '猜測卡上有角色立繪');
  await a.waitForTimeout(2500);
  await shot(a, '04-card');
  await shot(a, '05-cards', true);
  await tap(a, '線索整理');
  await a.locator('.board .val.exact, .board .val.partial').first().waitFor();
  check(await a.locator('.board dt').count() === 12, '線索板 12 項整理目前已知');
  check(await a.evaluate(() => document.querySelector('footer.dock').getBoundingClientRect().top >= document.querySelector('.board').getBoundingClientRect().bottom - 1), '線索板在一個畫面裡看得完');
  await shot(a, '06-board');
  await tap(a, '猜測紀錄');
  await host.getByRole('button', { name: '戰況' }).click();
  await host.locator('.sheet .players', { hasText: /中 \d+ 項/ }).waitFor();
  await shot(host, '07b-standings');
  await done(host);
  check(await cards(b).count() === 0 && await b.locator('.answer').count() === 0, '別人看不到我猜什麼，只看得到進度');
  await shot(b, '07-others');
  await noOverflow(a, '對局畫面');

  await a.reload();
  await cards(a).nth(1).waitFor();
  check(await cards(a).count() === 2, '玩家重新整理後接回座位與猜測紀錄');
  await host.reload();
  await host.locator('#timer').waitFor();
  await host.getByRole('button', { name: '戰況' }).click();
  await host.waitForFunction(() => !document.querySelector('.sheet .players')?.textContent.includes('斷線'), null, { timeout: 60_000 });
  await done(host);
  check(true, '房主重新整理後房間仍在、玩家自動接回');

  // ── 預設「繼續猜」：上方小通知，不透露答案 ──
  await a.getByRole('button', { name: '猜一部作品' }).click();
  await a.locator('.sheet .countdown').waitFor();
  await guess(b, NAMES[answer], answer);
  await Promise.all([host, a].map(p => p.locator('.notice', { hasText: '阿豪 猜出正確答案' }).waitFor()));
  await shot(host, '07c-notice');
  check(await host.locator('.announce').count() === 0 && await host.locator('.answer').count() === 0, '繼續猜：只跳小通知，不公布答案');
  check(await a.locator('.sheet .countdown').count() === 1, '別人正在搜尋時不被打斷');
  await see(b, '你猜中了！等其他人猜完');
  await done(a);
  await guess(a, NAMES[answer], answer);
  await guess(host, NAMES[answer], answer);
  await see(host, '3 人猜中');
  await see(host, '這題猜中（依先後）：阿豪、小美、你');
  check(true, '全部猜完才公布，列出先後');
  check(await host.locator('.scoreboard').isHidden(), '記分板預設收合');
  await host.getByText('記分板').click();
  await host.locator('.scoreboard th', { hasText: '第1題' }).waitFor();
  await host.getByText('答案的資料').click();
  await host.locator('.cast img').first().waitFor();
  check(true, '公布答案時顯示主要角色立繪');
  await host.waitForTimeout(2500);
  await shot(host, '08-answer');
  await shot(b, '09-result');
  // 再打兩題，三人都到 3 分
  for (const n of [2, 3]) {
    await tap(host, '下一題');
    await b.locator('#timer').waitFor();
    answer = await answerOf(host);
    await guess(b, NAMES[answer], answer);
    await guess(a, NAMES[answer], answer);
    await guess(host, NAMES[answer], answer);
    if (n === 2) await host.getByRole('button', { name: '下一題' }).waitFor();
  }
  await see(b, '並列冠軍');
  check(true, '到目標分數才結束，同分並列');
  await b.getByText('記分板').click();
  check(await b.locator('.scoreboard thead th').count() === 5 && await b.locator('.scoreboard td.got').count() === 9, '記分板列出每一題得分與總分');
  await shot(b, '10-final', true);
  await tap(host, '再玩一場');
  await a.getByText('等房主按開始').waitFor();
  await a.getByText('上一場記分板').waitFor();
  check(true, '回大廳還看得到上一場記分板');

  // ── 改成「直接結束」：彈窗公告 ──
  await tap(host, '直接結束');
  await host.getByRole('button', { name: '減 1 分' }).click();
  await host.locator('.stepper output', { hasText: '2 分' }).waitFor();
  await host.locator('.seg button.on', { hasText: '直接結束' }).waitFor();
  await shot(host, '02b-lobby-rules', true);
  await tap(host, '開始');
  await Promise.all([host, a, b].map(p => p.locator('#timer').waitFor()));
  answer = await answerOf(host);
  await a.getByRole('button', { name: '猜一部作品' }).click();
  await a.locator('.sheet .countdown').waitFor();
  await guess(b, NAMES[answer], answer);
  await Promise.all([host, a, b].map(p => p.locator('.announce').waitFor()));
  check(await a.locator('.sheet').count() === 0, '直接結束：開著的搜尋自動關掉');
  check((await host.locator('.announce h2').textContent()) === '阿豪猜出正確答案', '直接結束：每支手機跳出公告');
  await host.waitForTimeout(1500);
  await shot(host, '07d-announce');
  for (const p of [host, a, b]) await p.locator('.announce button').click();
  await see(host, '阿豪 搶先猜中');
  await tap(host, '下一題');
  await b.locator('#timer').waitFor();
  answer = await answerOf(host);
  await guess(b, NAMES[answer], answer);
  for (const p of [host, a, b]) await p.locator('.announce button').click();
  await see(b, '你是冠軍！');
  check(true, '直接結束：先到 2 分就是冠軍');
  await tap(host, '再玩一場');
  await a.getByText('等房主按開始').waitFor();
  check(true, '房主可以再玩一場');
  await host.locator('.topbar').getByRole('button', { name: '離開', exact: true }).click();
  await see(a, '房主解散了房間');
  check(true, '房主離開後玩家回首頁');

  // ── 10 人房 ──
  const big = await phone('大房主');
  await big.getByLabel('你的暱稱').fill('房主');
  await tap(big, '開房間');
  const bigCode = (await big.locator('.room-code').textContent()).trim();
  const crowd = [];
  for (let i = 2; i <= 10; i++) { const p = await phone(`p${i}`); await joinRoom(p, bigCode, `玩家${i}號`); crowd.push(p); }
  await see(big, '到場 10 人');
  await shot(big, '14-lobby-10');
  await addWorks(big);
  await tap(big, '開始');
  await Promise.all([big, ...crowd].map(p => p.locator('#timer').waitFor()));
  const ans10 = await answerOf(big);
  const miss10 = Object.keys(NAMES).find(id => id !== ans10);
  await guess(crowd[0], NAMES[miss10], miss10);
  await big.getByRole('button', { name: '戰況' }).click();
  await big.locator('.sheet .players li').nth(9).waitFor();
  await shot(big, '15-standings-10');
  await done(big);
  await guess(crowd[8], NAMES[ans10], ans10);
  await Promise.all([big, ...crowd].map(p => p.locator('.notice', { hasText: '猜出正確答案' }).waitFor()));
  check(true, '10 支手機同房：一起開始、一起收到通知');
  for (const p of [big, ...crowd]) await p.context().close();

  const solo = await phone('練習');
  await tap(solo, '一個人練習');
  await solo.locator('.seg button[data-value="novice"]').click();
  await tap(solo, '開始');
  await solo.locator('#timer').waitFor();
  await guess(solo, 'STEINS;GATE', 'v2002');
  await solo.locator('main > article.guess, .answer').first().waitFor();
  await shot(solo, '11-solo');
  await solo.getByRole('button', { name: '怎麼玩' }).click();
  await shot(solo, '12-help');
  await done(solo);
  await noOverflow(solo, '練習畫面');
  await solo.emulateMedia({ colorScheme: 'dark' });
  await shot(solo, '13-dark');
  check(errors.length === 0, `沒有 JavaScript 錯誤 ${errors.join(' | ')}`);
} catch (e) {
  console.error(e.message);
  let i = 0;
  for (const context of browser.contexts()) for (const page of context.pages()) {
    console.error('fail-' + i, await page.locator('.suggest-status:visible, .toast, .error-message').allTextContents().catch(() => ''));
    await shot(page, `fail-${i++}`);
  }
  console.error(errors.join('\n'));
  process.exitCode = 1;
}
await browser.close();
web.close();
peer.close?.();
process.exit();
