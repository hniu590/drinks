// 兩條流程（團主開團收錢、同事點飲料付錢）在真的瀏覽器裡跑一遍。
// 不連 Firebase：把 store.js 換成 store-memory.js（假資料庫轉接器）。
// 需要 Playwright：PLAYWRIGHT=<playwright 的 index.mjs> CHROME=<chromium 執行檔> node tests/flow.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const page = await (await browser.newContext({ viewport: { width: 390, height: 900 } })).newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
const type = (f) => (f.endsWith('.js') || f.endsWith('.mjs') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html');
await page.route('http://site/**', (r) => {
  let f = new URL(r.request().url()).pathname.slice(1) || 'index.html';
  if (f === 'store.js') f = 'store-memory.js'; // ← 接縫：正式換成測試
  r.fulfill({ body: fs.readFileSync(path.join(root, f)), contentType: type(f) });
});
await page.route('https://www.gstatic.com/**', (r) => r.abort()); // 保證沒連到 Firebase

let pass = 0; let fail = 0;
const ok = (name, cond) => { if (cond) pass++; else fail++; console.log((cond ? '✔ ' : '✘ ') + name); };
const T = async () => (await page.locator('#app').innerText()).replace(/\s+/g, ' ');
const go = async (h) => { await page.evaluate((x) => { location.hash = '#/x'; location.hash = x; }, h); await page.waitForTimeout(120); };
const as = (n) => page.evaluate((x) => (x ? localStorage.setItem('drinks.me', JSON.stringify(x)) : localStorage.removeItem('drinks.me')), n);
const T$ = () => page.evaluate(() => window.__drinksTesting);

await page.goto('http://site/index.html'); await page.waitForTimeout(200);
ok('網站載入、用的是假資料庫', !!(await T$()));

// ===== 首頁、怎麼用？ =====
await as('王懷憲'); await go('#/');
ok('首頁沒有團時有「當第一個」提示', (await T()).includes('當第一個'));
await page.click('.howto summary'); await page.waitForTimeout(80);
let t = await T();
ok('「怎麼用？」打開有兩張流程圖', t.includes('我要開團（團主）') && t.includes('我要點飲料（跟團）') && await page.locator('.flow li').count() === 9);

// ===== 團主開團 =====
await page.click('a.btn.primary[href="#/new"]'); await page.waitForTimeout(120);
ok('開團頁自動選好「我是誰」', (await page.locator('.chips[data-group=leader] .chip.on').innerText()) === '王懷憲');
await page.click('#go'); ok('沒填帳號會擋', (await page.locator('#msg').innerText()).includes('郵局帳號'));
await page.fill('#account', '0001234-0567890');
await page.click('.chips[data-group=day] .chip >> nth=0');
await page.fill('#deadline', '00:00'); await page.click('#go'); await page.waitForTimeout(80);
ok('今天已過的時間會擋', (await page.locator('#msg').innerText()).includes('已經過了'));
await page.click('.chips[data-group=day] .chip >> nth=1');
await page.fill('#deadline', '15:00'); await page.click('#go'); await page.waitForTimeout(200);
const gid = (await page.evaluate(() => location.hash)).match(/g\/([^/]+)/)[1];
t = await T();
ok('開團後到彙整頁、LINE 那段寫明天', t.includes('開團成功') && t.includes('明天') && t.includes('15:00 截止'));
await go('#/mine'); ok('我開的團看得到這團', (await T()).includes('看彙整、對帳'));

// ===== 跟團點飲料 =====
async function order(name, item, pay, { add = false } = {}) {
  await as(add ? '' : name); await go('#/g/' + gid);
  if (await page.locator('#more').count()) { await page.click('#more'); await page.waitForTimeout(60); }
  if (add) {
    await page.click('#addname'); await page.fill('#newname', name); await page.click('#addok'); await page.waitForTimeout(60);
  } else {
    await page.click(`.chips[data-group=name] .chip[data-value="${name}"]`);
  }
  await page.click(`.item >> text="${item}"`);
  await page.click('#send'); await page.waitForTimeout(60);
  const firstMsg = await page.locator('#msg').innerText();
  await page.click('.chips[data-group=size] .chip:not([hidden]) >> nth=0');
  await page.click('.chips[data-group=sugar] >> text=半糖'); await page.click('.chips[data-group=ice] >> text=少冰');
  await page.click(`.chips[data-group=pay] >> text=${pay}`);
  await page.click('#send'); await page.waitForTimeout(150);
  return firstMsg;
}
await as('陳淑貞'); await go('#/g/' + gid);
ok('點飲料頁有付款提示', (await page.locator('.hint').innerText()).includes('請在備註寫上自己的名字'));
ok('點飲料頁有「＋ 名單沒有我」', await page.locator('#addname').count() === 1);
ok('沒選完會提示（先選大小）', (await order('陳淑貞', '茉莉綠茶', '轉帳')).includes('先選大小'));
let done = await T();
ok('點完顯示要付 40 元給王懷憲＋帳號＋備註名字＋我匯好了', done.includes('40 元') && done.includes('0001234-0567890') && done.includes('請備註自己的名字') && done.includes('我匯好了'));
await page.click('#more'); await page.waitForTimeout(60);
await page.click('.item >> text="阿薩姆紅茶"'); await page.click('.chips[data-group=size] .chip:not([hidden]) >> nth=0');
await page.click('.chips[data-group=sugar] >> text=無糖'); await page.click('.chips[data-group=ice] >> text=去冰');
await page.click('#send'); await page.waitForTimeout(150);
ok('再點一杯後總共 80 元', (await page.locator('#done').innerText()).includes('80 元'));
await page.click('#tellNow'); await page.waitForTimeout(120);
ok('按「我匯好了」後顯示已告訴團主', (await page.locator('#done').innerText()).includes('已告訴團主匯好了'));
await order('龍潘凱勤', '黃金烏龍', '現金');
done = await page.locator('#done').innerText();
ok('現金的人不顯示帳號、有「我給現金了」', !done.includes('0001234') && done.includes('我給現金了'));

// 臨時名字（＋）
await as(''); await go('#/g/' + gid);
await page.click('#addname'); await page.click('#addok'); await page.waitForTimeout(40);
ok('＋ 沒打名字會提示', (await page.locator('#addmsg').innerText()).includes('先打'));
await page.fill('#newname', '一二三四五六七八九十一');
ok('＋ 名字最多 10 個字', (await page.locator('#newname').inputValue()).length === 10);
await page.click('#addno');
await order('林代課', '四季春青茶', '轉帳', { add: true });
ok('臨時名字「林代課」點好了', (await page.locator('#done').innerText()).includes('林代課'));
await as(''); await go('#/g/' + gid);
ok('臨時名字出現在這一團的名單', await page.locator('.chips[data-group=name] .chip[data-value="林代課"]').count() === 1);
const gid2 = await page.evaluate(async () => { const s = await import('/store.js'); return s.openGroup({ storeId: 'teas', storeName: "TEA'S原味", leader: '蔡睿音', account: '999', deadline: new Date(Date.now() + 3600e3) }); });
await go('#/g/' + gid2);
ok('別團的名單沒有林代課（只在這一團有效）', await page.locator('.chips[data-group=name] .chip[data-value="林代課"]').count() === 0);
await as('林代課'); await go('#/pay');
t = await T();
ok('林代課的手機：我要付錢找得到自己', t.includes('我是 林代課') && t.includes('四季春青茶 大杯 半糖 少冰'));
await as('柯淑華'); await go('#/g/' + gid);
await page.click('.chips[data-group=name] .chip[data-value="柯淑華"]');
ok('只能刪自己的（柯淑華沒點，沒有刪掉按鈕）', await page.locator('.del').count() === 0);
await as('林代課'); await go('#/g/' + gid);
ok('林代課可以刪自己那杯', await page.locator('.del').count() === 1);

// 我要付錢
await as('龍潘凱勤'); await go('#/pay');
ok('我要付錢：現金 40 元、寫完整飲料', (await T()).includes('黃金烏龍 大杯 半糖 少冰') && (await T()).includes('我給現金了'));
await page.click('button.tell'); await page.waitForTimeout(100);
ok('按了變「等團主確認」', (await T()).includes('等團主確認'));
await page.click('button.undo'); await page.waitForTimeout(100);
ok('按錯了可以收回', (await T()).includes('我給現金了'));
await page.click('button.tell'); await page.waitForTimeout(100);

// ===== 團主收錢 =====
await as('王懷憲'); await go('#/mine');
t = await T();
ok('我開的團：4 杯、已收 0 / 160、2 人說已付', t.includes('4 杯') && t.includes('已收 0 / 160 元') && t.includes('2 人說已付'));
await page.click('text=看彙整、對帳'); await page.waitForTimeout(150);
const row = async (n) => (await page.locator('label.row', { hasText: n }).innerText()).replace(/\s+/g, ' ');
const person = async (n) => (await page.locator('.person', { hasText: n }).innerText()).replace(/\s+/g, ' ');
ok('陳淑貞 80 元 說已匯款，下面列兩杯', (await row('陳淑貞')).includes('80 元') && (await row('陳淑貞')).includes('說已匯款') && (await person('陳淑貞')).includes('阿薩姆紅茶 大杯 無糖 去冰'));
ok('龍潘凱勤 說已給現金', (await row('龍潘凱勤')).includes('說已給現金'));
ok('林代課 還沒付', (await row('林代課')).includes('還沒付'));
ok('跟店家說的清單 4 杯', (await T()).includes('共 4 杯，160 元'));
ok('LINE 網址不超出框框', await page.evaluate(() => { const p = document.querySelector('.box pre'); return p.scrollWidth <= p.clientWidth + 1; }));
await page.locator('label.row', { hasText: '陳淑貞' }).locator('input').check(); await page.waitForTimeout(120);
ok('打勾陳淑貞 → 收到、已收 80 / 160', (await row('陳淑貞')).includes('收到') && (await T()).includes('已收 80 / 160'));
await page.click('#toggle'); await page.waitForTimeout(120);
ok('結束點單 → 已截止', (await T()).includes('已截止') && (await T()).includes('重新開放點單'));
await as('柯淑華'); await go('#/g/' + gid);
ok('截止後不能點、沒有刪掉、有看彙整大按鈕', (await T()).includes('已經截止') && await page.locator('.del').count() === 0 && await page.locator('.sumbtn').count() === 1);
await as('陳淑貞'); await go('#/pay'); ok('團主打勾後，陳淑貞沒有要付的錢', (await T()).includes('沒有要付的錢'));
await as('王懷憲'); await go('#/g/' + gid + '/sum');
ok('提早結束後要再開：先填好原本的時間（明天 15:00）', await page.inputValue('#until') === '15:00' && (await page.locator('#reopen .chip.on').innerText()).includes('明天'));
await page.click('#reopenGo'); await page.waitForTimeout(100);
await order('陳淑貞', '檸檬綠', '轉帳');
ok('陳淑貞再點一杯後只要付新的那杯 60 元', (await page.locator('#done').innerText()).includes('60 元'));
await as('王懷憲'); await go('#/g/' + gid + '/sum');
ok('彙整：陳淑貞 140 元（還差 60）、已收 80', (await row('陳淑貞')).includes('140 元（還差 60）') && (await T()).includes('已收 80 /'));

// ===== 留多久（12 小時／3 天／7 天） =====
await page.evaluate(() => {
  const H = 3600e3; const T = window.__drinksTesting;
  [['A', 6], ['B', 48], ['C', 120], ['D', 200]].forEach(([n, h]) => {
    T.putGroup({ id: 'keep' + n, storeId: '50lan', storeName: '留' + n, leader: '葉澄銘', account: '1', deadline: Date.now() - h * H });
    T.putCup('keep' + n, { id: 'c' + n, name: '葉澄銘', item: '紅茶', size: '大', sugar: '半糖', ice: '少冰', price: 40, pay: '轉帳' });
  });
});
await as('葉澄銘');
const seen = async (h) => { await go(h); return ((await T()).match(/留[A-D]/g) || []).join(''); };
ok('首頁只留 12 小時內截止的', (await seen('#/')) === '留A');
ok('我開的團留 3 天（最近截止的在前）', (await seen('#/mine')) === '留A留B');
ok('我要付錢留 7 天', (await seen('#/pay')) === '留A留B留C');

// ===== 截止後再開（12/31）=====
await as('葉澄銘'); await go('#/g/keepA/sum');
ok('時間到截止：可以選今天／明天和幾點，沒有「結束點單」', await page.locator('#reopen .chip').count() === 2 && await page.locator('#until').count() === 1 && await page.locator('#toggle').count() === 0);
await page.click('#reopen .chip >> nth=0'); await page.fill('#until', '00:00'); await page.click('#reopenGo'); await page.waitForTimeout(80);
ok('選已經過的時間會擋、選的時間還在', (await page.locator('#reopenErr').innerText()).includes('已經過了') && await page.inputValue('#until') === '00:00');
await page.click('#reopen .chip >> nth=1'); await page.fill('#until', '16:20');
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '/before.png' });
await page.click('#reopenGo'); await page.waitForTimeout(150);
t = await T();
ok('開到明天 16:20', (await page.locator('.store-head').innerText()).includes('明天 16:20 截止'));
ok('按了變點單中、LINE 那段話寫「再開放點單」、原本那杯還在', t.includes('點單中') && t.includes('再開放點單囉') && t.includes('共 1 杯') && await page.locator('#reopen').count() === 0);
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '/after.png' });
await as('柯淑華'); await go('#/g/keepA');
ok('再開後同事可以點', await page.locator('#send').count() === 1);
await page.evaluate(() => window.__drinksTesting.patchGroup('keepA', { deadline: Date.now() + 1200 }));
await page.waitForTimeout(1500);
ok('停在點飲料頁時間到，自動變「已經截止了」、不能送出', (await T()).includes('已經截止') && await page.locator('#send').count() === 0);
await page.evaluate(() => window.__drinksTesting.patchGroup('keepA', { deadline: Date.now() + 1200 })); await page.waitForTimeout(100);
ok('同事停在這頁，團主一再開就馬上能點', await page.locator('#send').count() === 1);
await go('#/g/keepA/sum');
ok('還沒截止時沒有再開、有「結束點單」', await page.locator('#reopen').count() === 0 && await page.locator('#toggle').count() === 1);
await page.waitForTimeout(1500);
ok('開著彙整頁時間到，自動出現再開按鈕', await page.locator('#reopen').count() === 1);
await page.evaluate(() => window.__drinksTesting.patchGroup('keepA', { deadline: Date.now() - 6 * 3600e3 }));

// ===== 只能冷飲的飲料（11/3：得正、迷客夏）=====
await page.evaluate(() => {
  const T = window.__drinksTesting;
  T.putGroup({ id: 'hotcold', storeId: 'dezheng', storeName: '得正 八德廣福計劃', leader: '葉澄銘', account: '1', deadline: Date.now() + 3600e3 });
});
await as('葉澄銘'); await go('#/g/hotcold');
const ices = async () => page.$$eval('.chips[data-group=ice] .chip', (cs) => cs.filter((c) => !c.hidden).map((c) => c.dataset.value).join(','));
ok('得正有 5 個分頁', await page.locator('.tab').count() === 5);
await page.click('.item >> text="紅茶"'); ok('原茶可以選溫、熱', (await ices()).includes('熱'));
await page.click('.chips[data-group=ice] >> text=熱');
await page.click('.tab >> text=雙倍水果'); await page.click('.item >> text="檸檬春烏龍"');
ok('水果茶不能選溫、熱，選過的熱被清掉', !(await ices()).includes('熱') && await page.locator('.chips[data-group=ice] .chip.on').count() === 0);
await page.click('.tab >> text=芝士奶蓋'); await page.click('.item >> text="芝士奶蓋春烏龍"');
ok('芝士奶蓋只能少冰、自動選好', (await ices()) === '少冰' && (await page.locator('.chips[data-group=ice] .chip.on').innerText()) === '少冰');
await page.click('.tab >> text=經典奶茶'); await page.click('.item >> text="烘吉奶茶"');
ok('烘吉奶茶只有大杯、自動選好', (await page.locator('.chips[data-group=size] .chip.on').innerText()).includes('大'));
await page.click('.chips[data-group=sugar] >> text=半糖'); await page.click('.chips[data-group=ice] >> text=熱');
await page.click('.chips[data-group=toppings] >> text=/黃金珍珠/'); await page.click('#send'); await page.waitForTimeout(150);
ok('得正 烘吉奶茶熱的＋黃金珍珠 60 元送出', (await T()).includes('60 元'));

// ===== 甜度固定、只有熱飲（11/3：COMEBUY）=====
await page.evaluate(() => {
  window.__drinksTesting.putGroup({ id: 'cb', storeId: 'comebuy', storeName: 'COMEBUY 八德福國店', leader: '葉澄銘', account: '1', deadline: Date.now() + 3600e3 });
});
await go('#/g/cb');
const sugars = async () => page.$$eval('.chips[data-group=sugar] .chip', (cs) => cs.filter((c) => !c.hidden).map((c) => c.dataset.value).join(','));
await page.click('.item >> text="四季春"');
ok('COMEBUY 甜度照菜單寫法、沒有「甜度固定」', (await sugars()) === '標準糖,少糖,半糖,微糖,無糖');
await page.click('.chips[data-group=sugar] >> text=無糖');
await page.click('.tab >> text=/冬季限定/'); await page.click('.item >> text="桂圓紅棗"');
ok('桂圓紅棗：甜度固定、熱飲都自動選好', (await sugars()) === '甜度固定' && (await ices()) === '熱飲'
  && (await page.locator('.chips[data-group=sugar] .chip.on').innerText()) === '甜度固定' && (await page.locator('.chips[data-group=ice] .chip.on').innerText()) === '熱飲');
await page.click('.tab >> text=鮮調果茶'); await page.click('.item >> text="芭樂檸檬綠"');
ok('芭樂檸檬綠：沒有無糖、沒有熱飲', !(await sugars()).includes('無糖') && !(await ices()).includes('熱飲'));
await page.click('.chips[data-group=sugar] >> text=半糖'); await page.click('.chips[data-group=ice] >> text=少冰');
await page.click('#send'); await page.waitForTimeout(150);
ok('COMEBUY 芭樂檸檬綠 65 元送出', (await T()).includes('65 元'));

// ===== 不能加料、拿鐵無常溫（11/13：林三茶研所）=====
await page.evaluate(() => {
  window.__drinksTesting.putGroup({ id: 'ls', storeId: 'linson', storeName: '林三茶研所', leader: '葉澄銘', account: '1', deadline: Date.now() + 3600e3 });
});
await go('#/g/ls');
const topsShown = async () => page.$eval('#tops', (x) => !x.hidden);
ok('林三有 6 個分頁', await page.locator('.tab').count() === 6);
await page.click('.item >> text="四季青茶"'); await page.click('.chips[data-group=toppings] >> text=/小紫蘇/');
ok('四季青茶可以加料、選溫熱', await topsShown() && (await ices()).includes('熱'));
await page.click('.item >> text=/坪林文山包種/');
ok('冷泡茶：無糖自動選好、沒有加料、沒有溫熱、價錢 49', (await sugars()) === '無糖' && !(await topsShown())
  && !(await ices()).includes('熱') && (await page.locator('#price').innerText()) === '49');
await page.click('.tab >> text=達人の拿鐵'); await page.click('.item >> text="珍珠紅茶拿鐵"');
ok('拿鐵沒有常溫、有熱、加料又出現', !(await ices()).includes('常溫') && (await ices()).includes('熱') && await topsShown());
await page.click('.item >> text="烏龍茶凍拿鐵"');
ok('烏龍茶凍拿鐵沒有常溫也沒有溫熱', (await ices()) === '正常冰,少冰,微冰,去冰,完全去冰');
await page.click('.tab >> text=招牌の奶茶'); await page.click('.item >> text="原汁原味泰奶"');
ok('泰奶糖度固定自動選好', (await page.locator('.chips[data-group=sugar] .chip.on').innerText()) === '糖度固定');
await page.click('.item >> text="琥珀珍珠奶茶"'); await page.click('.chips[data-group=size] >> text=/中/');
await page.click('.chips[data-group=sugar] >> text=5分糖'); await page.click('.chips[data-group=ice] >> text=完全去冰');
await page.click('.chips[data-group=toppings] >> text=/仙草凍/');
await page.click('#send'); await page.waitForTimeout(150);
ok('林三 琥珀珍珠奶茶中杯＋仙草凍 65 元送出', (await T()).includes('65 元'));

// ===== 滿上（11/17）：罐裝、葉子記號才有溫熱、團主頁有店家電話 =====
await page.evaluate(() => {
  window.__drinksTesting.putGroup({ id: 'ms', storeId: 'manshang', storeName: '滿上', leader: '葉澄銘', account: '1', deadline: Date.now() + 3600e3 });
});
await go('#/g/ms');
ok('滿上有 10 個分頁', await page.locator('.tab').count() === 10);
await page.click('.item >> text="百年仙草干茶"');
ok('百年仙草干茶（有葉子）可以選熱飲', (await ices()).includes('熱飲'));
await page.click('.item >> text=/特濃仙草茶/');
ok('特濃仙草茶：只有罐裝、無糖、不能加料、沒有熱飲', (await page.locator('.chips[data-group=size] .chip.on').innerText()).includes('罐裝')
  && (await sugars()) === '無糖' && !(await topsShown()) && !(await ices()).includes('熱飲'));
await page.click('.tab >> text=滿上特調'); await page.click('.item >> text="桑椹果茶"');
ok('桑椹果茶（沒葉子）沒有溫熱、有常溫', !(await ices()).includes('熱飲') && !(await ices()).includes('溫飲') && (await ices()).includes('常溫'));
await page.click('.tab >> text=泰奶系列'); await page.click('.item >> text=/泰沖凍/');
await page.click('.chips[data-group=size] >> text=/罐裝/');
await page.click('.chips[data-group=sugar] >> text=半糖'); await page.click('.chips[data-group=ice] >> text=少冰');
await page.click('.chips[data-group=toppings] >> text=小紫蘇');
await page.click('#send'); await page.waitForTimeout(150);
ok('滿上 泰沖凍罐裝＋小紫蘇 100 元送出', (await T()).includes('100 元'));
await go('#/g/ms/sum');
ok('團主彙整頁有打給店家的電話', (await page.getAttribute('#call', 'href')) === 'tel:033687516');
await page.evaluate(() => {
  window.__drinksTesting.putGroup({ id: 'mk', storeId: 'milksha', storeName: '迷客夏 八德興豐店', leader: '葉澄銘', account: '1', deadline: Date.now() + 3600e3 });
});
await go('#/g/mk/sum');
ok('迷客夏彙整頁有電話、線上訂購、外送提醒', (await page.getAttribute('#call', 'href')) === 'tel:033732484'
  && (await page.getAttribute('#orderUrl', 'href')) === 'https://order.nidin.shop/menu/18978'
  && (await page.locator('#shopNote').innerText()).includes('200'));
await go('#/g/ms/sum');
ok('滿上沒有線上訂購和提醒', (await page.locator('#orderUrl').count()) === 0 && (await page.locator('#shopNote').count()) === 0);

// ===== 珍煮丹（12/9）：只做冷飲、甜度固定、咖啡色、電話 =====
await page.evaluate(() => {
  window.__drinksTesting.putGroup({ id: 'zd', storeId: 'truedan', storeName: '珍煮丹 桃園八德店', leader: '葉澄銘', account: '1', deadline: Date.now() + 3600e3 });
});
await go('#/g/zd');
ok('珍煮丹有 5 個分頁、咖啡色', await page.locator('.tab').count() === 5 && (await page.locator('.store-head.store-brown').count()) === 1);
await page.click('.tab >> text=手作果漾茶'); await page.click('.item >> text="柳橙翡翠"');
ok('柳橙翡翠只做冷飲', (await ices()) === '正常冰,少冰,微冰,去冰,完全去冰');
await page.click('.item >> text="蜂蜜菊花茶"');
ok('蜂蜜菊花茶固定甜度自動選好、可以選熱飲', (await sugars()) === '固定甜度' && (await ices()).includes('熱飲'));
await page.click('.tab >> text=匠心職人黑糖'); await page.click('.item >> text=/暖暖燒仙草（芋頭控/');
ok('燒仙草只有熱飲、只有中杯', (await ices()) === '熱飲' && (await page.locator('.chips[data-group=size] .chip.on').innerText()).includes('中'));
await page.click('.tab >> text=匠心職人黑糖'); await page.click('.item >> text="黑糖珍珠鮮奶"');
await page.click('.chips[data-group=size] >> text=/中/');
await page.click('.chips[data-group=sugar] >> text=三分甜'); await page.click('.chips[data-group=ice] >> text=少冰');
await page.click('.chips[data-group=toppings] >> text=/芋圓/');
await page.click('#send'); await page.waitForTimeout(150);
ok('珍煮丹 黑糖珍珠鮮奶中杯＋芋圓 70 元送出', (await T()).includes('70 元'));
await go('#/g/zd/sum');
ok('珍煮丹彙整頁有電話', (await page.getAttribute('#call', 'href')) === 'tel:033760019');

// ===== 一沐日（12/16）：一種大小、熱記號、固定冰量糖量、橄欖綠、電話 =====
await page.evaluate(() => {
  window.__drinksTesting.putGroup({ id: 'ym', storeId: 'niceholiday', storeName: '一沐日 八德介壽店', leader: '葉澄銘', account: '1', deadline: Date.now() + 3600e3 });
});
await go('#/g/ym');
ok('一沐日有 7 個分頁、橄欖綠', await page.locator('.tab').count() === 7 && (await page.locator('.store-head.store-olive').count()) === 1);
await page.click('.tab >> text=原味茶'); await page.click('.item >> text="島韻紅茶"');
ok('島韻紅茶可以選熱、大小自動選好', (await ices()).endsWith('熱') && (await page.locator('.chips[data-group=size] .chip.on').count()) === 1);
await page.click('.tab >> text=奶蓋茶'); await page.click('.item >> text="奶蓋烏龍茶"');
ok('奶蓋茶只做冷飲', (await ices()) === '正常冰,少冰,微冰,去冰（小碎冰）,完全去冰');
await page.click('.tab >> text=香醇奶茶'); await page.click('.item >> text="粉粿黑糖奶茶"');
ok('粉粿黑糖奶茶固定冰量糖量自動選好', (await sugars()) === '固定甜度' && (await ices()) === '固定冰量');
await page.click('.tab >> text=冬瓜茶'); await page.click('.item >> text="冬瓜仙草蜜"');
ok('冬瓜仙草蜜固定微冰', (await ices()) === '微冰');
await page.click('.tab >> text=牧場鮮乳'); await page.click('.item >> text="糯香鮮奶茶"');
await page.click('.chips[data-group=sugar] >> text=三分甜'); await page.click('.chips[data-group=ice] >> text="熱"');
await page.click('.chips[data-group=toppings] >> text=/草仔粿/');
await page.click('#send'); await page.waitForTimeout(150);
ok('一沐日 糯香鮮奶茶熱＋草仔粿 90 元送出', (await T()).includes('90 元'));
await go('#/g/ym/sum');
ok('一沐日彙整頁有電話', (await page.getAttribute('#call', 'href')) === 'tel:033610618');

console.log(`\n通過 ${pass}，失敗 ${fail}`);
if (errs.length) console.log('畫面錯誤：', errs);
await browser.close();
process.exit(fail || errs.length ? 1 : 0);
