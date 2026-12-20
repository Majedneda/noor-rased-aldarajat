/* صفحة الربط: تختار ملف إكسل (من مجلد OneDrive المتزامن مثلاً) وتحفظ مقبضه محلياً داخل الإضافة،
 * ثم تقرأ أحدث محتوى منه وتسلّمه للوحة في صفحة نور عبر chrome.storage.local.
 * لا تستخدم الشبكة ولا ترسل شيئاً خارج المتصفح. */
(() => {
  'use strict';
  const params = new URLSearchParams(location.search);
  const req = (params.get('req') || '').replace(/[^a-z0-9]/gi, '');
  const mode = params.get('mode') === 'pick' ? 'pick' : 'read';
  const MAX_BYTES = 8 * 1024 * 1024;

  const $ = (id) => document.getElementById(id);
  const msg = (t, cls) => { $('msg').textContent = ''; const d = document.createElement('div'); if (cls) d.className = cls; d.textContent = t; $('msg').append(d); };

  /* ───────── تخزين المقبض في IndexedDB الخاصة بالإضافة ───────── */
  function idb() {
    return new Promise((res, rej) => {
      const o = indexedDB.open('nge-link', 1);
      o.onupgradeneeded = () => o.result.createObjectStore('kv');
      o.onsuccess = () => res(o.result);
      o.onerror = () => rej(o.error);
    });
  }
  async function kv(op, key, val) {
    const db = await idb();
    return new Promise((res, rej) => {
      const tx = db.transaction('kv', op === 'get' ? 'readonly' : 'readwrite');
      const st = tx.objectStore('kv');
      const r = op === 'get' ? st.get(key) : op === 'put' ? st.put(val, key) : st.delete(key);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }

  function toB64(buf) {
    const u = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  }
  const setStore = (o) => new Promise((res) => chrome.storage.local.set(o, res));

  async function fail(text) {
    await setStore({ nge_link_result: { req, error: text, ts: Date.now() } });
    msg(text, 'err');
  }

  /* ───────── قراءة الملف وتسليمه للّوحة ───────── */
  async function deliver(handle) {
    msg('جارٍ قراءة الملف…');
    let file;
    try {
      file = await handle.getFile();
    } catch (e) {
      const nf = e && e.name === 'NotFoundError';
      await fail(nf
        ? 'لم يُعثر على الملف المربوط؛ ربما نُقل أو حُذف أو لم يُنزَّل بعد من OneDrive. اختر الملف من جديد.'
        : 'تعذّرت قراءة الملف: ' + (e && e.message ? e.message : e));
      $('pick').hidden = false;
      return;
    }
    if (file.size > MAX_BYTES) { await fail('حجم الملف أكبر من 8 ميجابايت.'); return; }
    const buf = await file.arrayBuffer();
    await setStore({
      nge_link_result: { req, name: file.name, mtime: file.lastModified, b64: toB64(buf), ts: Date.now() },
      nge_link_meta: { name: file.name, ts: Date.now() },
    });
    msg(`تمت قراءة «${file.name}». يمكنك إغلاق هذه النافذة.`, 'ok');
    $('hint').textContent = 'آخر تعديل للملف: ' + new Date(file.lastModified).toLocaleString('ar-SA-u-nu-latn');
    setTimeout(() => window.close(), 900);
  }

  async function pickFile() {
    let handles;
    try {
      handles = await window.showOpenFilePicker({
        multiple: false,
        types: [{
          description: 'ملفات إكسل',
          accept: {
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx', '.xlsm'],
            'application/vnd.ms-excel': ['.xls'],
            'text/csv': ['.csv'],
          },
        }],
      });
    } catch (e) {
      if (e && e.name === 'AbortError') { msg('لم يُختر ملف.'); $('pick').hidden = false; return; }
      await fail('تعذّر فتح نافذة اختيار الملف: ' + (e && e.message ? e.message : e));
      return;
    }
    const h = handles[0];
    await kv('put', 'handle', h);
    $('pick').hidden = true;
    await deliver(h);
  }

  async function readLinked() {
    let h;
    try { h = await kv('get', 'handle'); } catch (e) { h = null; }
    if (!h) { msg('لا يوجد ملف مربوط بعد. اختر الملف مرة واحدة.'); $('pick').hidden = false; return; }
    $('unlink').hidden = false;
    let perm = 'prompt';
    try { perm = await h.queryPermission({ mode: 'read' }); } catch (e) { /* تجاهل */ }
    if (perm === 'granted') { await deliver(h); return; }
    msg('يحتاج المتصفح إلى إذنك لقراءة الملف المربوط مرة واحدة في هذه الجلسة.');
    $('allow').hidden = false;
  }

  /* ───────── الأزرار ───────── */
  $('pick').addEventListener('click', pickFile);
  $('allow').addEventListener('click', async () => {
    let h;
    try { h = await kv('get', 'handle'); } catch (e) { h = null; }
    if (!h) { $('allow').hidden = true; $('pick').hidden = false; return; }
    let perm = 'denied';
    try { perm = await h.requestPermission({ mode: 'read' }); } catch (e) { /* تجاهل */ }
    if (perm !== 'granted') { await fail('لم يُمنح الإذن بقراءة الملف.'); return; }
    $('allow').hidden = true;
    await deliver(h);
  });
  $('unlink').addEventListener('click', async () => {
    try { await kv('del', 'handle'); } catch (e) { /* تجاهل */ }
    chrome.storage.local.remove(['nge_link_meta', 'nge_link_result']);
    $('allow').hidden = true; $('unlink').hidden = true; $('pick').hidden = false;
    msg('أُلغي الربط. يمكنك اختيار ملف جديد.');
  });

  if (!window.showOpenFilePicker) { fail('هذا المتصفح لا يدعم اختيار الملفات المربوطة. استخدم رفع الملف اليدوي.'); return; }
  if (!req) { msg('طلب غير صالح. أغلق النافذة وأعد المحاولة من لوحة نور.', 'err'); return; }

  if (mode === 'pick') {
    msg('اختر ملف الإكسل من مجلد OneDrive المتزامن على جهازك.');
    $('pick').hidden = false;
    $('hint').textContent = 'تُحفظ الإضافة موضع الملف فقط داخل المتصفح، ولا تُرسل شيئاً إلى أي خادم.';
  } else {
    readLinked();
  }
})();
