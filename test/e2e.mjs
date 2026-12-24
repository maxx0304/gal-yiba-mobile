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
const box = page => page.getByRole('searchbox', { name: '猜作品' });
async function guess(page, query, id) {
  await box(page).fill(query);
  await page.locator('.drop .hint[role=status]').filter({ hasText: '搜尋結果' }).waitFor();
  await page.locator(`.drop button[data-id="${id}"]`).click();
}
const done = page => page.locator('.sheet > header').last().getByRole('button', { name: '關閉' }).click();
const WORKS = [['CLANNAD', 'v4'], ['命運石之門', 'v2002'], ['千恋万花', 'v19073']];
const NAMES = Object.fromEntries(WORKS.map(([q, id]) => [id, q]));
async function addWorks(page) {
  await page.getByRole('button', { name: /^指定作品與條件/ }).click();
  await page.getByRole('button', { name: '＋ 搜尋作品加入' }).click();
  await page.getByRole('searchbox', { name: '搜尋' }).waitFor();
  await page.waitForTimeout(500);
  if (await page.locator('.results button').count()) throw new Error('沒打字不該列出作品');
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
  await b.locator('.shelf li').nth(2).waitFor();
  check(await b.locator('.shelf li', { hasText: '小美 加的' }).count() === 3 && await b.locator('.shelf button').count() === 0, '其他玩家看得到是誰加了哪些作品，不能刪別人的');
  await shot(b, '02c-shelf', true);
  const setTarget = async (label, value) => {
    await host.getByRole('button', { name: label }).click();
    await host.locator('.stepper output', { hasText: `${value} 分` }).waitFor();
  };
  await setTarget('加 5 分', 25);
  await setTarget('加 5 分', 30);
  await setTarget('加 5 分', 35);
  await noOverflow(host, '房間畫面');
  // 測試步驟多，每次作答時間調到最長，免得中途超時
  await host.locator('.seg button[data-value="120"]').click();
  await tap(host, '開始');
  await Promise.all([host, a, b].map(p => p.locator('#timer').waitFor()));
  check(true, '房主按開始，三支手機一起進入');

  let answer = await answerOf(host);
  const hostLookups = [], guestLookups = [];
  const lookups = list => r => { if (r.url().includes('api.vndb.org/kana/vn') && r.postData()?.includes('tags.spoiler')) list.push(r.postData()); };
  host.on('request', lookups(hostLookups));
  a.on('request', lookups(guestLookups));
  const wrong = Object.keys(NAMES).filter(id => id !== answer);
  check(await a.getByRole('button', { name: '猜一部作品' }).count() === 0 && await box(a).isVisible(), '輸入框直接在對局畫面上');
  check(await a.locator('.drop').isHidden(), '還沒打字不跳清單');
  await box(a).fill('千');
  await a.locator('.drop .results button .cover.thumb').first().waitFor();
  check(await a.locator('.drop .results button').first().locator('small').count() <= 1, '每列只有小圖、名稱和一行副名稱');
  await a.waitForTimeout(2500);
  await shot(a, '03-search');
  check(await a.locator('.guessbar .seg').count() === 0, '猜作品模式只搜作品');
  // 模擬鍵盤彈出（畫面變矮）
  const full = a.viewportSize();
  await a.setViewportSize({ width: full.width, height: 360 });
  await a.waitForTimeout(500);
  check(await a.evaluate(() => {
    const rect = s => document.querySelector(s).getBoundingClientRect();
    return rect('#timer').top >= 0 && rect('.guessbar input').bottom <= innerHeight && rect('.drop').bottom <= innerHeight && rect('.drop').height >= 120;
  }), '畫面變矮時倒數、輸入框、下拉清單都還在畫面裡');
  await shot(a, '03c-keyboard');
  await a.setViewportSize(full);
  await a.locator('.tabs').click({ position: { x: 2, y: 2 } });
  await box(a).fill('');
  await guess(a, NAMES[wrong[0]], wrong[0]);
  await cards(a).first().waitFor();
  await guess(a, NAMES[wrong[1]], wrong[1]);
  await cards(a).nth(1).waitFor();
  check(guestLookups.length >= 1 && !hostLookups.some(body => body.includes(`"${wrong[1]}"`)), '客人猜的作品由他自己查，房主沒有另外查');
  check((await cards(a).first().locator('h1, header b').textContent()).length > 0 && await cards(a).first().locator('.val').count() >= 10, '每次猜測一張卡，最新在上');
  check(await cards(a).first().locator('.cast img').count() > 0, '猜測卡上有角色立繪');
  await a.waitForTimeout(2500);
  await shot(a, '04-card');
  await shot(a, '05-cards', true);
  await tap(a, '線索整理');
  await a.locator('.board .val.exact, .board .val.partial').first().waitFor();
  check(await a.locator('.board dt').count() === 9, '線索板和猜測卡同樣的 9 列');
  check(await a.locator('.board dd[data-key="tags"] .val').count() >= 4, '線索板列出猜過的全部標籤');
  await shot(a, '06-board', true);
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
  await box(a).fill('千');
  await a.locator('.drop .results button').first().waitFor();
  await guess(b, NAMES[answer], answer);
  await Promise.all([host, a].map(p => p.locator('.notice', { hasText: '阿豪 猜出正確答案' }).waitFor()));
  await host.waitForTimeout(400);
  await shot(host, '07c-notice');
  check(await host.evaluate(() => { const r = document.querySelector('.notice').getBoundingClientRect(); return r.top === 0 && r.width === innerWidth; }), '通知是頂端整條橫幅');
  await host.locator('.notice').waitFor({ state: 'detached', timeout: 8000 });
  check(true, '橫幅短暫停留後自己收掉');
  check(await host.locator('.announce').count() === 0 && await host.locator('.answer').count() === 0, '繼續猜：只跳小通知，不公布答案');
  check(await a.evaluate(() => document.activeElement?.value === '千' && !document.querySelector('.drop').hidden), '別人猜中時，正在打字的人不被打斷');
  await see(b, '你猜中了！等其他人猜完');
  await box(a).fill('');
  check(await a.getByRole('button', { name: '看大家' }).count() === 0, '還在猜的人看不到別人的猜測');
  await tap(b, '進入觀戰');
  await b.locator('.spectating').waitFor();
  await b.locator('.who-tabs button', { hasText: '小美' }).click();
  await b.locator('main > article.guess').nth(1).waitFor();
  check((await b.locator('.spectating small').textContent()).includes('觀戰中：小美'), '猜完可進觀戰，看到別人的猜題畫面');
  check(await b.locator('main > article.guess .cast img').count() > 0, '觀戰畫面和本人看到的一樣有卡片與立繪');
  await b.waitForTimeout(1500);
  await shot(b, '07e-watch');
  await tap(b, '下一位 ›');
  await b.locator('.spectating small', { hasText: '阿明' }).waitFor();
  await b.locator('.who-tabs button', { hasText: '小美' }).click();
  await tap(b, '線索整理');
  await b.locator('main .board').waitFor();
  check(true, '觀戰可切換不同人、也能看他的線索整理');
  await shot(b, '07f-watch-board');
  await tap(b, '離開觀戰');
  await see(b, '你猜中了！等其他人猜完');
  await tap(b, '進入觀戰');
  check(await a.locator('.order').count() === 0, '順序表要全部結束才出現');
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
  await a.locator('.order td').first().waitFor();
  check(await a.locator('.order thead th').count() === 4, '公布答案後所有人看得到順序表');
  await a.locator('.order thead button').first().click();
  await a.locator('.sheet article.guess').first().waitFor();
  await done(a);
  await a.waitForTimeout(1500);
  await shot(a, '09b-order', true);
  await shot(b, '09-result');
  // 再打兩題，阿豪最先到 35 分
  for (const n of [2, 3]) {
    await tap(host, '下一題');
    await b.locator('#timer').waitFor();
    answer = await answerOf(host);
    await guess(b, NAMES[answer], answer);
    await guess(a, NAMES[answer], answer);
    await guess(host, NAMES[answer], answer);
    if (n === 2) await host.getByRole('button', { name: '下一題' }).waitFor();
  }
  await see(b, '你是冠軍！');
  check((await b.locator('.mygain').textContent()) === '你這題 +15（猜中 3、一次命中 12）', '算分照規則，並說明怎麼來的');
  await b.getByText('記分板').click();
  check(await b.locator('.scoreboard thead th').count() === 5 && await b.locator('.scoreboard td.got').count() === 9, '記分板列出每一題得分與總分');
  check((await b.locator('.scoreboard tbody tr').first().textContent()).includes('45'), '總分正確：15 × 3 = 45');
  await shot(b, '10-final', true);
  await tap(host, '看頒獎');
  await tap(host, '再玩一場');
  await a.getByText('等房主按開始').waitFor();
  await a.getByText('上一場記分板').waitFor();
  check(true, '回大廳還看得到上一場記分板');

  // ── 改成「直接結束」：彈窗公告 ──
  await tap(host, '直接結束');
  await setTarget('減 5 分', 30);
  await setTarget('減 5 分', 25);
  await setTarget('減 5 分', 20);
  await host.locator('.seg button.on', { hasText: '直接結束' }).waitFor();
  await shot(host, '02b-lobby-rules', true);
  await tap(host, '開始');
  await Promise.all([host, a, b].map(p => p.locator('#timer').waitFor()));
  answer = await answerOf(host);
  await box(a).fill('千');
  await a.locator('.drop .results button').first().waitFor();
  await guess(b, NAMES[answer], answer);
  await Promise.all([host, a, b].map(p => p.locator('.announce').waitFor()));
  check(await a.locator('.guessbar').count() === 0, '直接結束：打到一半的輸入列跟著收掉');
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
  check(true, '直接結束：第一次就中得 14 分，兩題過 20 分奪冠');
  await tap(host, '看頒獎');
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
  // ── 猜角色 ──
  const chr = await phone('角色');
  await tap(chr, '一個人練習');
  await chr.locator('.seg button[data-value="char"]').click();
  await addWorks(chr);
  await tap(chr, '開始');
  await chr.locator('#timer').waitFor({ timeout: 90_000 });
  const target = await chr.evaluate(() => JSON.parse(sessionStorage.getItem('host')).room.round.answer);
  check(/^c\d+$/.test(target.id), '猜角色：答案是一個角色');
  const cbox = chr.getByRole('searchbox', { name: '猜角色' });
  await chr.locator('.guessbar button[data-kind="work"]').click();
  await cbox.fill('CLANNAD');
  await chr.locator('.drop button[data-id="v4"]').click();
  await chr.locator('.drop-head').waitFor();
  await chr.locator('.drop .results button[data-id^="c"] img').first().waitFor();
  check(true, '猜角色：搜作品、點作品列出裡面的角色');
  await chr.waitForTimeout(2000);
  await shot(chr, '16-work-characters');
  await chr.getByRole('button', { name: '‹ 回搜尋結果' }).click();
  await chr.locator('.drop button[data-id="v4"]').click();
  const pickId = await chr.locator('.drop .results button[data-id^="c"]').evaluateAll((els, t) => els.map(e => e.dataset.id).find(id => id !== t), target.id);
  await chr.locator(`.drop button[data-id="${pickId}"]`).click();
  await chr.locator('main > article.guess').first().waitFor({ timeout: 60_000 });
  check(await chr.locator('main > article.guess .val').count() >= 8, '猜角色：猜一次出現角色線索卡');
  await chr.waitForTimeout(2000);
  await shot(chr, '17-char-card', true);
  await tap(chr, '線索整理');
  await chr.locator('.board dt').first().waitFor();
  await shot(chr, '18-char-board', true);
  await tap(chr, '猜測紀錄');
  await chr.locator('.guessbar button[data-kind="char"]').click();
  await cbox.fill(target.displayTitle);
  await chr.locator(`.drop button[data-id="${target.id}"]`).click();
  await see(chr, '你猜中了！');
  check((await chr.locator('.answer h2').textContent()) === target.displayTitle, '猜角色：打角色名直接猜中，公布角色');
  await chr.waitForTimeout(2000);
  await shot(chr, '19-char-answer');
  // ── 指定公司與超時 ──
  const co = await phone('公司');
  await tap(co, '一個人練習');
  await co.locator('.seg button[data-value="30"]').click();
  await co.getByRole('button', { name: /^指定作品與條件/ }).click();
  await tap(co, '＋ 指定公司');
  await co.getByRole('searchbox', { name: '搜尋公司' }).fill('柚子社');
  await co.locator('.results button[data-id="p98"]').click();
  await done(co);
  await co.getByRole('button', { name: /Yuzusoft/ }).waitFor();
  await tap(co, '開始');
  await co.locator('#timer').waitFor({ timeout: 90_000 });
  const only = await co.evaluate(() => JSON.parse(sessionStorage.getItem('host')).room.round.answer.developer);
  check(only.includes('Yuzusoft'), `指定公司：抽到的是柚子社作品（${only}）`);
  await co.locator('main > article.timeout').first().waitFor({ timeout: 45_000 });
  check(await co.locator('.lives i.on').count() === 9 && /^0:(2|3)/.test(await co.locator('#timer').textContent()), '超時扣一次機會，重新倒數');
  await shot(co, '20-timeout');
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
