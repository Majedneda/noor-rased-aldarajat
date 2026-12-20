const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const XLSX = require('xlsx');
const assert = require('assert');

// ───── ملف إكسل تجريبي (بيانات وهمية بالكامل) ─────
const aoa = [
  ['كشف درجات المهارات الرقمية'],
  [],
  ['م', 'رقم الهوية', 'اسم الطالب', 'المهام الأدائية والمشاركة والتفاعل (40)', 'تقويمات تحريرية وتطبيقات عملية (60)'],
  [1, 1000000001, 'طالب أ', 38, 55.5],          // رقم
  [2, '١٠٠٠٠٠٠٠٠٢', 'طالب ب', '٣٩٫٥', '٦٠'],    // أرقام عربية وفاصلة عربية
  [3, '1000000003 ', 'طالب ج', 41, 20],          // /40 أكبر من الحد
  [4, 1000000004, 'طالب د', '', 33],             // /40 فارغ
  [5, 1000000005, 'طالب هـ', 'غائب', 10],        // نص غير رقمي
  [6, 1000000006, 'طالب و', 20, 30],             // له قيمة مرصودة مسبقاً مختلفة
  [7, 1000000099, 'طالب ليس في الصفحة', 10, 10], // غير موجود في الصفحة
  [8, 1000000001, 'مكرر', 1, 1],                 // هوية مكررة
];
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'الدرجات');
const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

// ───── صفحة نور مبسطة بنفس البنية ─────
function row(i, id, name, v40 = '', v60 = '') {
  const p = `ctl00_PlaceHolderMain_gvDynamicStudentsMark_ctl${String(i + 2).padStart(2, '0')}`;
  return `<tr>
    <td>${id}</td><td>${name}</td>
    <td><input type="text" id="${p}_2_tbMark_0" maxlength="5" value="${v40}" onchange="window.__changes=(window.__changes||[]).concat('${p}_2')">
        <select id="${p}_ddlAbsenceType2_0"><option value="1" selected>حاضر</option></select></td>
    <td><input type="text" id="${p}_3_tbMark_0" maxlength="5" value="${v60}" onchange="window.__changes=(window.__changes||[]).concat('${p}_3')">
        <select id="${p}_ddlAbsenceType3_0"><option value="1" selected>حاضر</option></select></td>
    <td><span>0</span></td><td><input type="text"></td></tr>`;
}
const html = `<!doctype html><html><body>
  <input type="radio" name="ctl00$PlaceHolderMain$rblCourse" id="rblCourse_0" checked><label for="rblCourse_0">المهارات الرقمية</label>
  <input type="radio" name="ctl00$PlaceHolderMain$rblPeriod" id="rblPeriod_1" checked><label for="rblPeriod_1">فترة ثانية</label>
  <select id="ctl00_PlaceHolderMain_ddlClass"><option>الرابع الابتدائي</option></select>
  <table id="ctl00_PlaceHolderMain_gvDynamicStudentsMark">
    <tr><th>رقم الهوية</th><th>الطالب</th><th>المهام الأدائية والمشاركة والتفاعل / 40 -- الكل --</th><th>تقويمات تحريرية وتطبيقات عملية / 60</th><th>المجموع</th><th>ملاحظات</th></tr>
    ${row(0, '1000000001', 'طالب أ')}
    ${row(1, '1000000002', 'طالب ب')}
    ${row(2, '1000000003', 'طالب ج')}
    ${row(3, '1000000004', 'طالب د')}
    ${row(4, '1000000005', 'طالب هـ')}
    ${row(5, '1000000006', 'طالب و', '15', '25')}
    ${row(6, '1000000007', 'طالب ليس في الملف')}
    <tr><td colspan="6">321</td></tr>
  </table></body></html>`;

const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://noor.moe.gov.sa/Noor/EduWaveEducational/DegreesEducationalPathSystem.aspx', pretendToBeVisual: true });
const w = dom.window;
const store = {};
let __msgCb, __chgCb; const __sent = [];
w.chrome = { runtime: { onMessage: { addListener(f){ __msgCb = f; } }, sendMessage(m, cb) { __sent.push(m); if (cb) cb(); } }, storage: { onChanged: { addListener(f) { __chgCb = f; } }, local: {
  get(k, cb) { const o = {}; (Array.isArray(k) ? k : [k]).forEach((x) => { if (x in store) o[x] = store[x]; }); cb(o); },
  set(o) { Object.assign(store, JSON.parse(JSON.stringify(o))); },
  remove(k) { delete store[k]; },
} } };
w.eval(fs.readFileSync(path.join(__dirname,'..','extension','lib','xlsx.full.min.js'), 'utf8'));
w.eval(fs.readFileSync(path.join(__dirname,'..','extension','content.js'), 'utf8'));

const T = w.__ngeTest;
// ───── اختبارات الدوال النقية ─────
assert.strictEqual(T.normId(1000000001), '1000000001');
assert.strictEqual(T.normId('١٠٠٠٠٠٠٠٠٢'), '1000000002');
assert.strictEqual(T.normId(' 1000000003 '), '1000000003');
assert.strictEqual(T.idKey('01000000004'), '1000000004');
assert.strictEqual(JSON.stringify(T.normGrade('٣٩٫٥')), JSON.stringify({ value: 39.5, text: '39.5' }));
assert.strictEqual(T.normGrade('38,5').text, '38.5');
assert.strictEqual(T.normGrade(55.5).text, '55.5');
assert.ok(T.normGrade('').empty);
assert.ok(T.normGrade('غائب').invalid);
assert.ok(T.normGrade(-3).invalid);
assert.strictEqual(T.colLetter(0), 'A'); assert.strictEqual(T.colLetter(27), 'AB');
console.log('pure functions OK');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  await sleep(50);
  const root = w.document.getElementById('nge-host').shadowRoot;
  const q = (id) => root.getElementById(id);

  // فتح اللوحة وقراءة السياق
  q('pill').click();
  assert.ok(!q('panel').hidden);
  assert.match(q('ctx').textContent, /الرابع الابتدائي/);
  assert.match(q('ctx').textContent, /المهارات الرقمية/);
  assert.ok(!q('ctx').classList.contains('warn'));

  // رفع الملف
  const file = new w.File([buf], 'grades.xlsx');
  Object.defineProperty(q('file'), 'files', { value: [file] });
  q('file').dispatchEvent(new w.Event('change'));
  await sleep(300);

  assert.ok(!q('cfg').hidden, 'cfg visible');
  assert.strictEqual(q('hdr').value, '1'.length ? q('hdr').value : '');
  console.log('guessed header row =', q('hdr').value, '| idCol =', q('cId').value, '| c40 =', q('c40').value, '| c60 =', q('c60').value);
  // التخمين: الهوية B(1)، /40 D(3)، /60 E(4)
  assert.strictEqual(q('cId').value, '1');
  assert.strictEqual(q('c40').value, '3');
  assert.strictEqual(q('c60').value, '4');
  assert.strictEqual(q('hdr').value, '3'); // صف العناوين الثالث

  // معاينة: لا تكتب شيئاً
  q('prev').click();
  const inp = (i, k) => w.document.getElementById(`ctl00_PlaceHolderMain_gvDynamicStudentsMark_ctl${String(i + 2).padStart(2, '0')}_${k}_tbMark_0`);
  assert.strictEqual(inp(0, 2).value, '');
  assert.ok(inp(0, 2).classList.contains('nge-prev'));
  console.log('preview OK (no writes)');

  // رصد فعلي
  q('go').click();
  const val = (i, k) => inp(i, k).value;
  assert.strictEqual(val(0, 2), '38');
  assert.strictEqual(val(0, 3), '55.5');
  assert.strictEqual(val(1, 2), '39.5');   // أرقام عربية
  assert.strictEqual(val(1, 3), '60');
  assert.strictEqual(val(2, 2), '');       // 41 > 40 لم يُكتب
  assert.strictEqual(val(2, 3), '20');
  assert.strictEqual(val(3, 2), '');       // فارغ في الملف
  assert.strictEqual(val(3, 3), '33');
  assert.strictEqual(val(4, 2), '');       // نص «غائب»
  assert.strictEqual(val(4, 3), '10');
  assert.strictEqual(val(5, 2), '15');     // مرصود مسبقاً ← يُتخطى
  assert.strictEqual(val(5, 3), '25');
  assert.strictEqual(val(6, 2), '');       // غير موجود في الملف
  assert.ok(w.document.querySelectorAll('.nge-miss').length === 1);
  assert.ok(inp(0, 2).classList.contains('nge-ok'));
  assert.ok(inp(5, 2).classList.contains('nge-skip'));
  // أحداث change أُطلقت لتعمل دوال الصفحة
  assert.ok((w.__changes || []).includes('ctl00_PlaceHolderMain_gvDynamicStudentsMark_ctl02_2'));
  console.log('changes fired:', (w.__changes || []).length);

  const txt = q('report').textContent;
  console.log('\n--- التقرير ---\n' + txt.replace(/\s+/g, ' ') + '\n');
  assert.match(txt, /عدد الخانات المرصودة: 7 \(\/40: 2 · \/60: 5\)/);
  assert.match(txt, /المطابقون لملف الإكسل: 6/);
  assert.match(txt, /هوية مكررة/);

  // التخزين: لا يُحفظ شيء قبل الرفع، ويُحفظ بعده
  assert.ok(store.nge_state_v1 && store.nge_state_v1.fileName === 'grades.xlsx');
  assert.strictEqual(Object.keys(store.nge_state_v1.applied).length, 5);

  // خيار الكتابة فوق المرصود
  q('skip').checked = false; q('skip').dispatchEvent(new w.Event('change'));
  q('go').click();
  assert.strictEqual(val(5, 2), '20');
  assert.strictEqual(val(5, 3), '30');
  console.log('overwrite option OK');

  // مسح بيانات الملف
  q('wipe').click();
  assert.ok(!store.nge_state_v1);
  assert.ok(q('cfg').hidden);
  console.log('wipe OK');

  // تنبيه المادة الخاطئة
  w.document.getElementById('rblCourse_0').nextElementSibling.textContent = 'العلوم';
  q('pill').hidden = false; q('min').click(); q('pill').click();
  assert.ok(q('ctx').classList.contains('warn'));
  console.log('wrong-subject warning OK');

  // النقر على أيقونة الإضافة (رسالة التبديل)
  q('min').click(); assert.ok(q('panel').hidden);
  __msgCb({ type: 'nge-toggle' }); assert.ok(!q('panel').hidden);
  __msgCb({ type: 'nge-toggle' }); assert.ok(q('panel').hidden);
  console.log('toolbar-icon toggle OK');

  // ───── الملف المربوط (OneDrive المتزامن) ─────
  q('min').click(); q('pill').click();
  assert.ok(q('linkRead').hidden, 'زر التحديث مخفي قبل الربط');
  assert.match(q('linkinfo').textContent, /OneDrive/);
  __chgCb({ nge_link_meta: { newValue: { name: 'درجات-المشتركة.xlsx' } } }, 'local');
  assert.ok(!q('linkRead').hidden, 'زر التحديث يظهر بعد الربط');
  assert.match(q('linkinfo').textContent, /درجات-المشتركة\.xlsx/);

  // الضغط على «تحديث» يرسل طلب فتح نافذة الربط
  q('linkRead').click();
  assert.strictEqual(__sent.length, 1);
  assert.strictEqual(__sent[0].type, 'nge-open-link');
  assert.strictEqual(__sent[0].mode, 'read');
  const req1 = __sent[0].req;
  assert.ok(req1 && req1.length > 6);

  // نتيجة بطلب مختلف تُتجاهل
  __chgCb({ nge_link_result: { newValue: { req: 'other', name: 'x.xlsx', b64: buf.toString('base64') } } }, 'local');
  assert.ok(q('cfg').hidden, 'نتيجة طلب غريب لا تُحمَّل');

  // نتيجة بالطلب الصحيح تُحمَّل كأنها رُفعت يدوياً
  store.nge_link_result = { req: req1 };
  __chgCb({ nge_link_result: { newValue: { req: req1, name: 'درجات-المشتركة.xlsx', mtime: Date.now(), b64: buf.toString('base64') } } }, 'local');
  assert.ok(!q('cfg').hidden, 'الملف المربوط يُحمَّل');
  assert.match(q('fileinfo').textContent, /درجات-المشتركة\.xlsx/);
  assert.ok(!('nge_link_result' in store), 'تُمسح بيانات الربط المؤقتة بعد التحميل');
  assert.strictEqual(q('cId').value, '1');
  assert.strictEqual(q('c40').value, '3');
  assert.strictEqual(q('c60').value, '4');
  // لا يُحمَّل نفس الطلب مرتين
  q('wipe').click();
  __chgCb({ nge_link_result: { newValue: { req: req1, name: 'x.xlsx', b64: buf.toString('base64') } } }, 'local');
  assert.ok(q('cfg').hidden, 'الطلب يُستهلك مرة واحدة');

  // خطأ من نافذة الربط يظهر للمستخدم
  q('linkPick').click();
  assert.strictEqual(__sent[1].mode, 'pick');
  __chgCb({ nge_link_result: { newValue: { req: __sent[1].req, error: 'لم يُمنح الإذن بقراءة الملف.' } } }, 'local');
  assert.match(q('report').textContent, /لم يُمنح الإذن/);

  // فك الربط يخفي زر التحديث
  __chgCb({ nge_link_meta: { newValue: undefined } }, 'local');
  assert.ok(q('linkRead').hidden);
  console.log('linked-file flow OK');
  console.log('\nALL TESTS PASSED');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
