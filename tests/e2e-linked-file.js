// اختبار حقيقي في Chrome: الإضافة محمّلة، صفحة نور مزيفة، نافذة الربط، مقبض ملف في IndexedDB.
const { chromium } = require('playwright'); // npm i -D playwright
const XLSX = require('xlsx');
const assert = require('assert');
const path = require('path');
const EXT = path.join(__dirname, '..', 'extension');

const mk = (g40) => {
  const aoa = [['م', 'رقم الهوية', 'الاسم', 'المهام الأدائية والمشاركة والتفاعل (40)', 'تقويمات تحريرية وتطبيقات عملية (60)'],
    [1, 1000000001, 'طالب أ', g40, 50], [2, 1000000002, 'طالب ب', 30, 40], [3, 1000000003, 'طالب ج', 20, 30], [4, 1000000004, 'طالب د', 25, 35]];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'الدرجات');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
};
const v1 = mk(10), v2 = mk(33);

function row(i, id, name) {
  const p = `ctl00_PlaceHolderMain_gvDynamicStudentsMark_ctl${String(i + 2).padStart(2, '0')}`;
  return `<tr><td>${id}</td><td>${name}</td><td><input type="text" id="${p}_2_tbMark_0" maxlength="5"></td><td><input type="text" id="${p}_3_tbMark_0" maxlength="5"></td><td>0</td><td><input type="text"></td></tr>`;
}
const PAGE = `<!doctype html><html><body>
<input type="radio" name="ctl00$PlaceHolderMain$rblCourse" id="rc" checked><label for="rc">المهارات الرقمية</label>
<table id="ctl00_PlaceHolderMain_gvDynamicStudentsMark"><tr><th>رقم الهوية</th><th>الطالب</th><th>المهام الأدائية والمشاركة والتفاعل / 40</th><th>تقويمات تحريرية وتطبيقات عملية / 60</th><th>المجموع</th><th>ملاحظات</th></tr>
${row(0, '1000000001', 'طالب أ')}${row(1, '1000000002', 'طالب ب')}${row(2, '1000000003', 'طالب ج')}${row(3, '1000000004', 'طالب د')}</table></body></html>`;

// يعمل داخل صفحات الإضافة فقط: يستبدل نافذة اختيار الملف بمقبض ملف حقيقي من OPFS
const INIT = `(() => {
  if (location.protocol !== 'chrome-extension:') return;
  window.showOpenFilePicker = async () => {
    const d = await navigator.storage.getDirectory();
    const fh = await d.getFileHandle('grades.xlsx', { create: true });
    return [fh];
  };
})();`;

(async () => {
  const ctx = await chromium.launchPersistentContext(require('os').tmpdir() + '/e2e-profile-' + Date.now(), {
    channel: 'chrome', headless: false,
    args: ['--headless=new', '--no-sandbox', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--allow-insecure-localhost'],
  });
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = sw.url().split('/')[2];
  console.log('extension id', id);
  await ctx.addInitScript(INIT);
  await ctx.route('https://noor.moe.gov.sa/**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: PAGE }));

  // كتابة نسخة الملف الأولى في OPFS الخاصة بالإضافة
  const helper = await ctx.newPage();
  await helper.goto(`chrome-extension://${id}/link.html`);
  const writeFile = (buf) => helper.evaluate(async (b64) => {
    const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const d = await navigator.storage.getDirectory(); const fh = await d.getFileHandle('grades.xlsx', { create: true });
    const w = await fh.createWritable(); await w.write(u); await w.close();
  }, buf.toString('base64'));
  await writeFile(v1);

  const noor = await ctx.newPage();
  await noor.goto('https://noor.moe.gov.sa/Noor/EduWaveEducational/DegreesEducationalPathSystem.aspx');
  await noor.waitForSelector('#nge-host', { state: 'attached' });
  await noor.locator('#pill').click();
  assert.ok(await noor.locator('#linkPick').isVisible(), 'زر الربط ظاهر');
  assert.ok(await noor.locator('#linkRead').isHidden(), 'زر التحديث مخفي قبل الربط');

  // ① ربط الملف لأول مرة
  let [pop] = await Promise.all([ctx.waitForEvent('page'), noor.locator('#linkPick').click()]);
  await pop.waitForLoadState();
  assert.match(pop.url(), /link\.html\?req=[a-z0-9]+&mode=pick/);
  await pop.locator('#pick').click();
  await noor.locator('#fileinfo').filter({ hasText: 'grades.xlsx' }).waitFor({ timeout: 10000 });
  assert.ok(await noor.locator('#cfg').isVisible(), 'اللوحة حمّلت الملف المربوط');
  assert.ok(await noor.locator('#linkRead').isVisible(), 'زر التحديث ظهر بعد الربط');
  assert.match(await noor.locator('#linkinfo').innerText(), /grades\.xlsx/);
  console.log('① الربط لأول مرة OK');

  // رصد للتأكد أن البيانات صحيحة (/40 للطالب الأول = 10)
  await noor.locator('#go').click();
  assert.strictEqual(await noor.locator('[id$="ctl02_2_tbMark_0"]').inputValue(), '10');
  console.log('   الرصد من الملف المربوط: القيمة 10 OK');

  // ② تعديل الملف الأصلي ثم «تحديث من الملف المربوط» بلا اختيار جديد (المقبض من IndexedDB)
  await writeFile(v2);
  [pop] = await Promise.all([ctx.waitForEvent('page'), noor.locator('#linkRead').click()]);
  await pop.waitForLoadState();
  assert.match(pop.url(), /mode=read/);
  await noor.waitForFunction(() => {
    const s = document.getElementById('nge-host').shadowRoot; return s.getElementById('fileinfo').textContent.includes('آخر تعديل');
  }, null, { timeout: 10000 });
  await noor.locator('#skip').uncheck();
  await noor.locator('#go').click();
  assert.strictEqual(await noor.locator('[id$="ctl02_2_tbMark_0"]').inputValue(), '33');
  console.log('② التحديث من الملف المربوط يقرأ أحدث نسخة (33) OK');

  // ③ لا بيانات عالقة في التخزين بعد التسليم
  const left = await sw.evaluate(() => chrome.storage.local.get(['nge_link_result']));
  assert.ok(!left.nge_link_result, 'لا بيانات ربط عالقة');
  console.log('③ تنظيف بيانات التسليم OK');

  // ④ رسالة من صفحة عادية (ليست نور) تُرفض
  const other = await ctx.newPage();
  await other.goto(`chrome-extension://${id}/link.html`);
  await new Promise((r) => setTimeout(r, 2000)); // انتظر إغلاق النوافذ السابقة تلقائياً
  const pagesBefore = ctx.pages().length;
  await other.evaluate(() => new Promise((r) => chrome.runtime.sendMessage({ type: 'nge-open-link', req: 'zzz', mode: 'pick' }, () => r())));
  await new Promise((r) => setTimeout(r, 800));
  assert.strictEqual(ctx.pages().length, pagesBefore, 'لا نافذة تُفتح من مرسل غير نور');
  console.log('④ رفض المرسل غير الصحيح OK');

  // ⑤ فك الربط
  const [pop3] = await Promise.all([ctx.waitForEvent('page'), noor.locator('#linkRead').click()]);
  await pop3.waitForLoadState();
  await pop3.locator('#unlink').waitFor({ timeout: 8000 });
  await pop3.locator('#unlink').click();
  await noor.locator('#linkRead').waitFor({ state: 'hidden', timeout: 5000 });
  console.log('⑤ فك الربط OK');

  console.log('\nE2E PASSED');
  await ctx.close();
  process.exit(0);
})().catch((e) => { console.error('E2E FAIL', e); process.exit(1); });
