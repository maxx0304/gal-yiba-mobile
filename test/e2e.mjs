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
async function phone(label, botDelay) {
  const context = await browser.newContext({ ...devices['iPhone 13'], locale: 'zh-TW' });
  await context.addInitScript(([delay]) => {
    window.PEER_OPTIONS = { host: '127.0.0.1', port: 9099, path: '/', secure: false, config: { iceServers: [] } };
    if (delay) window.BOT_DELAY = delay;
  }, [botDelay ?? null]);
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on('pageerror', e => errors.push(`${label}: ${e.message}`));
  page.on('dialog', d => d.accept());
  await page.goto(URL_);
  return page;
}
const shot = (page, name, full = false) => page.screenshot({ path: join(shots, `${name}.png`), fullPage: full });
const tap = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' }).click();
const see = (page, text) => page.getByText(text).first().waitFor();
const check = (ok, what) => { if (!ok) throw new Error(`檢查失敗：${what}`); console.log('✓', what); };

async function searchFor(page, query, id) {
  await page.getByRole('searchbox').fill(query);
  await page.getByRole('status').filter({ hasText: '搜尋結果' }).waitFor();
  await page.locator(`.tile[data-id="${id}"]`).click();
}
async function makeGuess(page, query, id) {
  await tap(page, '猜一部作品');
  await searchFor(page, query, id);
  await page.getByRole('button', { name: /^就猜/ }).click();
}

const PICKS = [['CLANNAD', 'v4'], ['STEINS;GATE', 'v2002'], ['命運石之門', 'v2002'], ['千恋＊万花', 'v19073']];

try {
  // ── 三支手機同房 ──
  const host = await phone('房主');
  await host.getByLabel('你的暱稱').fill('房主阿明');
  await shot(host, '01-home');
  await tap(host, '建立房間');
  await host.locator('.code').waitFor();
  const code = await host.locator('.code').textContent();
  const guest = await phone('玩家1');
  const guest2 = await phone('玩家2');
  for (const [page, name] of [[guest, '小美'], [guest2, '阿豪']]) {
    await page.goto(`${URL_}?room=${code}`);
    await page.getByLabel('你的暱稱').fill(name);
    await tap(page, '加入');
    await see(page, '調整題庫');
  }
  await see(host, '玩家 3 人');
  check(await host.getByRole('button', { name: '等所有人按「準備」' }).isDisabled(), '有人沒準備時不能開始');
  await shot(host, '02-lobby-host', true);

  // ── 玩家也能調整題庫 ──
  await tap(guest, '調整題庫');
  await shot(guest, '03-pool');
  await tap(guest, '搜尋並加入作品');
  await guest.locator('.tile').nth(5).waitFor();
  const before = await guest.locator('.tile').count();
  await guest.locator('.sheet-body').last().evaluate(el => el.scrollTo(0, el.scrollHeight));
  await guest.waitForFunction(n => document.querySelectorAll('.tile').length > n, before);
  check(true, '熱門清單往下滑會繼續載入');
  await guest.locator('.sheet-body').last().evaluate(el => el.scrollTo(0, 0));
  await shot(guest, '04-search-popular');
  await searchFor(guest, 'CLANNAD', 'v4');
  await searchFor(guest, '命運石之門', 'v2002');
  await shot(guest, '05-search-zh');
  await searchFor(guest, '千恋万花', 'v19073');
  await guest.getByRole('searchbox').fill('Key');
  await guest.locator('.tile', { hasText: '開發商' }).first().waitFor();
  check(true, '輸入開發商名能列出該社作品');
  await guest.getByRole('searchbox').fill('白色相簿2');
  await guest.getByRole('status').filter({ hasText: '搜尋結果' }).waitFor();
  await guest.locator('.tile', { hasText: '白色相簿' }).first().waitFor();
  check(true, '繁體中文搜得到作品');
  await tap(guest.locator('.sheet').last(), '完成');
  await tap(guest, '完成');
  await see(host, '自選 3 部');
  check(true, '玩家加的自選題庫同步到房主');

  await tap(guest, '準備');
  await tap(guest2, '準備');
  await host.getByRole('button', { name: '開始', exact: true }).click();
  await Promise.all([host, guest, guest2].map(p => p.locator('#timer').waitFor()));
  check(true, '三支手機都進入對局');
  const answerId = await host.evaluate(() => JSON.parse(sessionStorage.getItem('host')).room.round.answer.id);
  const byId = { v4: PICKS[0], v2002: PICKS[2], v19073: PICKS[3] };
  const wrong = Object.keys(byId).filter(id => id !== answerId);

  await makeGuess(guest, ...byId[wrong[0]]);
  await guest.locator('.guess').waitFor();
  await shot(guest, '06-guess-result', true);
  await host.waitForFunction(() => document.querySelector('.players')?.textContent.includes('★'));
  check(await guest2.locator('.guess').count() === 0, '別人看不到我猜了什麼，只看得到星號');
  check(await guest2.evaluate(() => !document.body.textContent.includes('答案是')), '對局中不公布答案');

  // 重新整理後接回原座位
  await guest.reload();
  await guest.locator('.guess').waitFor();
  check(await guest.locator('.guess').count() === 1, '玩家重新整理後接回同一座位與紀錄');
  await host.reload();
  await host.locator('#timer').waitFor();
  await host.waitForFunction(() => !document.querySelector('.players')?.textContent.includes('斷線'), null, { timeout: 60_000 });
  await makeGuess(guest2, ...byId[wrong[1]]);
  await guest2.locator('.guess').waitFor();
  check(true, '房主重新整理後房間仍在，玩家可繼續猜');

  await makeGuess(guest2, ...byId[answerId]);
  await see(guest2, '你獲勝');
  await see(host, '阿豪獲勝');
  await see(guest, '阿豪獲勝');
  await guest.getByText('看答案的各項資料').click();
  await shot(guest, '07-finished', true);
  check(true, '猜中後全員看到答案');

  await tap(guest2, /^聊天/);
  await guest2.getByLabel('聊天訊息').fill('好險');
  await tap(guest2, '送出');
  await tap(host, /^聊天/);
  await see(host, '好險');
  await tap(host, '完成');
  await tap(host, '再來一局');
  await see(guest, '調整題庫');
  check(true, '房主可回大廳再開一場');
  await tap(host, '解散房間');
  await see(guest, '房主解散了房間');
  check(true, '房主解散後玩家回首頁');

  // ── 1v1 對電腦，BO3 ──
  const duel = await phone('1v1', [1500, 2000]);
  await tap(duel, '建立房間');
  await duel.locator('.code').waitFor();
  await tap(duel, '1v1');
  await tap(duel, '加一個電腦玩家（人不夠或測試用）');
  await tap(duel, 'BO3');
  await shot(duel, '08-lobby-duel', true);
  await duel.getByRole('button', { name: '開始', exact: true }).click();
  await duel.locator('#timer').waitFor();
  await duel.waitForFunction(() => document.querySelector('.stars')?.textContent.includes('★'));
  check(true, '電腦玩家會自己猜');
  await shot(duel, '09-duel');
  await tap(duel, '放棄這局');
  await duel.locator('#next').waitFor({ timeout: 60_000 });
  await shot(duel, '10-round-result', true);
  await tap(duel, '準備下一局');
  await duel.locator('#timer').waitFor();
  check(true, 'BO3 中場按準備可提早開下一局');

  // ── 單人（熱門題庫）與每日一題 ──
  const solo = await phone('單人');
  await tap(solo, '一個人玩');
  await tap(solo, '調整題庫');
  await tap(solo, '萌新 前 100');
  await tap(solo, '完成');
  await solo.getByRole('button', { name: '開始', exact: true }).click();
  await solo.locator('#timer').waitFor();
  await makeGuess(solo, 'STEINS;GATE', 'v2002');
  await solo.locator('.guess').waitFor();
  await shot(solo, '11-solo', true);
  await tap(solo, '遊戲規則');
  await shot(solo, '12-help');
  await tap(solo, '關閉');
  check(true, '單人模式可猜題，規則說明可開關');

  const daily = await phone('每日');
  await tap(daily, '每日一題');
  await shot(daily, '13-daily');
  await daily.getByRole('button', { name: '開始', exact: true }).click();
  await daily.locator('#timer').waitFor();
  const first = await daily.evaluate(() => JSON.parse(localStorage.getItem('daily')).round.answer.id);
  await daily.evaluate(() => sessionStorage.clear());
  await daily.reload();
  await tap(daily, '每日一題');
  await daily.locator('#timer').waitFor();
  check(await daily.evaluate(() => JSON.parse(localStorage.getItem('daily')).round.answer.id) === first, '每日一題關掉重開仍是同一局');

  // 不能左右捲動
  for (const [name, page] of [['單人', solo], ['1v1', duel], ['每日', daily]]) {
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}畫面沒有超出寬度`);
  }
  check(errors.length === 0, `沒有 JavaScript 錯誤 ${errors.join(' | ')}`);
} catch (e) {
  console.error(e.message);
  let i = 0;
  for (const context of browser.contexts()) for (const page of context.pages()) await shot(page, `fail-${i++}`);
  console.error(errors.join('\n'));
  process.exitCode = 1;
}
await browser.close();
web.close();
peer.close?.();
process.exit();
