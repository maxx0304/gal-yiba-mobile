// 右上角的「?」：先講現在該做什麼，再列完整規則
import { h, button, legend, tierText } from './ui.js';

const NOW = {
  home: '想跟朋友玩就按「建立房間」，讓他們掃你的 QR code 或輸入房間碼。自己玩選「一個人玩」或「每日一題」。',
  'lobby-host': '由上往下：先選模式，再調題庫，最後看規則，然後按畫面下方的開始鈕。',
  'lobby-guest': '可以一起調整題庫。準備好就按畫面下方的「準備」，等房主開始。',
  playing: '按「猜一部作品」搜尋並送出。看顏色和箭頭推理下一次要猜什麼。',
  waiting: '你的次數用完了，等其他人猜完或時間到。',
  round: '這一局結束了。按「準備下一局」，大家都準備好或倒數結束就開始。',
  finished: '公布答案。房主可以按「再來一局」回到大廳。',
};

const list = (tag, items) => h(tag, {}, items.map(t => h('li', {}, t)));
const part = (title, ...kids) => h('section', {}, h('h3', {}, title), kids);

export function openHelp(key = '') {
  const now = NOW[key.split(':')[0]];
  const close = () => { dialog.close(); dialog.remove(); };
  const dialog = h('dialog', { className: 'help', onclose: () => dialog.remove(), onclick: e => { if (e.target === dialog) close(); } },
    h('div', { className: 'help-body' },
      h('nav', { className: 'topbar' }, h('span'), h('h2', {}, '怎麼玩'), button('關閉', close, 'text strong')),
      now ? h('p', { className: 'log' }, h('b', {}, '現在：'), now) : null,
      part('一句話', h('p', {}, '系統藏了一部視覺小說。你每猜一部作品，就會看到它和答案有哪些地方相同，靠這些線索在次數和時間內猜中。')),
      part('顏色與符號', legend(), list('ul', [
        '↑↓ 是指答案的數值比你猜的高或低（年份、時長、評分、票數）。',
        '+− 是指答案的項目比你猜的多或少（開發商、發色、劇本家等）。',
      ])),
      part('各欄怎麼判', list('ul', [
        '作品名：官方同系列標「系列」。',
        '開發商、發行商、劇本家、髮色、語言：完全相同是綠，有重疊是黃。開發商是同集團品牌也算黃。',
        '年份：相差 5 年以內是黃。',
        '時長：差一個級別是黃。',
        '評分：相差 1.0 分以內是黃。',
        `VNDB 票數分檔：${tierText('vndbVoteCount')}；同檔綠、差一檔黃。`,
        `Bangumi 票數分檔：${tierText('bangumiVoteCount')}；同檔綠、差一檔黃。`,
        '全年齡：只有相同或不同。',
        '平台：有共同的主要平台是黃；+ 表示答案的平台更多。',
        '標籤：各取最重要的三個，有重疊是黃。',
        '斜紋：任一邊沒有資料，無法判斷。',
      ])),
      part('賽制', list('ul', [
        '每局 8 次機會，先猜中的人拿下這一局。',
        '單人一局定勝負；1v1 和多人可以打 BO3／BO5／BO7。',
        '對手只看得到你用了幾次（★），看不到你猜了什麼。',
        '兩局之間有 60 秒休息，大家都按準備可以提早開始。',
        '比賽中有人退出、只剩一人時，剩下的人直接獲勝。',
      ])),
      part('連線', list('ul', [
        '房主的手機就是伺服器：房主的畫面要一直開著，關掉房間就沒了。',
        '連不上時，讓大家接同一個 Wi-Fi 比較穩。',
        '電腦玩家只會亂猜熱門作品，用來湊人數或試玩。',
      ])),
    ));
  document.body.append(dialog);
  dialog.showModal();
}
