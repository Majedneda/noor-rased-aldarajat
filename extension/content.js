/* رصد درجات نور من إكسل — content script
 * يعمل داخل صفحة إدخال الدرجات في نظام نور. لا يحفظ شيئاً في النظام؛ يكتب القيم في الخانات فقط،
 * ويترك زر «حفظ» للمستخدم.
 */
(() => {
  'use strict';
  if (window.__ngeLoaded) return;
  window.__ngeLoaded = true;

  /* ───────────────────────── ثوابت ───────────────────────── */
  const GRID_SEL = 'table[id$="gvDynamicStudentsMark"]';
  const STORE_KEY = 'nge_state_v1';
  const TTL_MS = 12 * 60 * 60 * 1000; // تُمسح بيانات الملف المحفوظة بعد 12 ساعة

  /* ───────────────────── أدوات التطبيع (دوال نقية) ───────────────────── */
  const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
  const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

  function normDigits(s) {
    return String(s)
      .replace(/[٠-٩]/g, (d) => AR_DIGITS.indexOf(d))
      .replace(/[۰-۹]/g, (d) => FA_DIGITS.indexOf(d));
  }

  /** يحوّل قيمة خلية/نص إلى أرقام فقط (رقم الهوية). */
  function normId(v) {
    if (v === null || v === undefined || v === '') return '';
    if (typeof v === 'number') {
      if (!isFinite(v)) return '';
      return String(Math.round(v));
    }
    return normDigits(v).replace(/\D/g, '');
  }

  /** مفتاح المطابقة: أرقام فقط بلا أصفار بادئة. */
  function idKey(v) {
    return normId(v).replace(/^0+/, '');
  }

  /**
   * يحوّل قيمة خلية إلى درجة.
   * يعيد {empty:true} أو {invalid:true, raw} أو {value:Number, text:String}
   */
  function normGrade(v) {
    if (v === null || v === undefined) return { empty: true };
    let n;
    if (typeof v === 'number') {
      n = v;
    } else {
      let s = normDigits(v).trim();
      if (s === '') return { empty: true };
      s = s.replace(/[٫،,]/g, '.').replace(/\s+/g, '');
      if (!/^\d+(\.\d+)?$/.test(s)) return { invalid: true, raw: String(v).trim() };
      n = parseFloat(s);
    }
    if (!isFinite(n) || n < 0) return { invalid: true, raw: String(v) };
    n = Math.round(n * 100) / 100;
    return { value: n, text: String(n) };
  }

  function colLetter(i) {
    let s = '';
    i += 1;
    while (i > 0) {
      const m = (i - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      i = Math.floor((i - 1) / 26);
    }
    return s;
  }

  const isBlank = (v) => v === '' || v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

  /* ───────────────────── تخمين الصف والأعمدة ───────────────────── */
  function guessHeaderRow(rows) {
    const lim = Math.min(rows.length, 15);
    for (let r = 0; r < lim; r++) {
      const cells = rows[r].filter((c) => !isBlank(c));
      if (cells.length >= 2 && cells.some((c) => typeof c === 'string' && /\D/.test(normDigits(c)))) {
        return r + 1;
      }
    }
    return 1;
  }

  function maxCols(rows) {
    let m = 0;
    for (const r of rows) if (r.length > m) m = r.length;
    return m;
  }

  function guessCols(rows, headerRow) {
    const n = maxCols(rows);
    const head = rows[headerRow - 1] || [];
    let idCol = -1;
    let best = 0;
    for (let c = 0; c < n; c++) {
      let cnt = 0;
      for (let r = headerRow; r < rows.length; r++) {
        const k = idKey(rows[r][c]);
        if (k.length >= 9 && k.length <= 10 && typeof rows[r][c] !== 'undefined') cnt++;
      }
      if (cnt > best) { best = cnt; idCol = c; }
    }
    if (best < 3) idCol = -1;
    const hdr = (c) => String(head[c] == null ? '' : head[c]);
    let c40 = -1;
    let c60 = -1;
    for (let c = 0; c < n; c++) {
      const h = normDigits(hdr(c));
      if (c === idCol) continue;
      if (c40 < 0 && (/40/.test(h) || /المهام|الأدائية|الاداىية|مشاركة|تفاعل/.test(h))) c40 = c;
      else if (c60 < 0 && (/60/.test(h) || /تحريري|تطبيقات|الاختبار/.test(h))) c60 = c;
    }
    return { idCol, c40, c60 };
  }

  /* ───────────────────── الحالة والتخزين ───────────────────── */
  let S = freshState();
  function freshState() {
    return {
      fileName: '',
      sheets: {},
      sel: { sheet: '', headerRow: 1, idCol: -1, c40: -1, c60: -1, skipFilled: true },
      applied: {},
      ts: 0,
    };
  }

  const store = {
    get() {
      return new Promise((res) => {
        try { chrome.storage.local.get(STORE_KEY, (o) => res((o && o[STORE_KEY]) || null)); } catch (e) { res(null); }
      });
    },
    set(v) {
      try { chrome.storage.local.set({ [STORE_KEY]: v }); } catch (e) { /* تجاهل */ }
    },
    clear() {
      try { chrome.storage.local.remove(STORE_KEY); } catch (e) { /* تجاهل */ }
    },
  };
  const persist = () => { S.ts = Date.now(); store.set(S); };

  /* ───────────────────── قراءة سياق الصفحة ───────────────────── */
  function checkedLabel(nameSuffix) {
    const r = document.querySelector(`input[type="radio"][name$="${nameSuffix}"]:checked`);
    if (!r) return '';
    const l = r.id ? document.querySelector(`label[for="${r.id}"]`) : null;
    return ((l && l.textContent) || (r.nextSibling && r.nextSibling.textContent) || '').trim();
  }
  function selectedText(idSuffix) {
    const s = document.querySelector(`select[id$="${idSuffix}"]`);
    return s && s.selectedIndex >= 0 ? s.options[s.selectedIndex].text.trim() : '';
  }
  function pageContext() {
    return {
      grade: selectedText('ddlClass'),
      section: checkedLabel('rblSection'),
      course: checkedLabel('rblCourse'),
      period: checkedLabel('rblPeriod'),
    };
  }

  /* ───────────────────── بناء فهرس الملف ───────────────────── */
  function buildIndex() {
    const rows = S.sheets[S.sel.sheet] || [];
    const { headerRow, idCol, c40, c60 } = S.sel;
    const map = new Map();
    let dupes = 0;
    let ignored = 0;
    for (let r = headerRow; r < rows.length; r++) {
      const row = rows[r] || [];
      if (row.every(isBlank)) continue;
      const k = idKey(row[idCol]);
      if (k.length < 8 || k.length > 12) { ignored++; continue; }
      if (map.has(k)) { dupes++; continue; }
      map.set(k, {
        excelRow: r + 1,
        v40: c40 >= 0 ? row[c40] : undefined,
        v60: c60 >= 0 ? row[c60] : undefined,
      });
    }
    return { map, dupes, ignored };
  }

  /* ───────────────────── جدول الصفحة ───────────────────── */
  function readGrid() {
    const g = document.querySelector(GRID_SEL);
    if (!g || !g.rows.length) return null;
    const head = g.rows[0];
    const idx = { 40: -1, 60: -1 };
    const max = { 40: 40, 60: 60 };
    [...head.cells].forEach((c, i) => {
      const m = normDigits(c.textContent).match(/\/\s*(\d+)/);
      if (!m) return;
      const mx = parseInt(m[1], 10);
      if (mx === 40 && idx[40] < 0) idx[40] = i;
      if (mx === 60 && idx[60] < 0) idx[60] = i;
    });
    const students = [];
    [...g.rows].slice(1).forEach((row) => {
      if (row.cells.length < 3) return; // صف الترقيم
      const key = idKey(row.cells[0].textContent);
      if (key.length < 8) return;
      const pick = (k) => {
        let inp = null;
        if (idx[k] >= 0 && row.cells[idx[k]]) {
          inp = row.cells[idx[k]].querySelector('input[type="text"][id*="tbMark"]');
        }
        if (!inp) {
          const fb = k === 40 ? '_2_tbMark_' : '_3_tbMark_';
          inp = row.querySelector(`input[type="text"][id*="${fb}"]`);
        }
        return inp;
      };
      students.push({
        key,
        cell: row.cells[0],
        name: (row.cells[1] && row.cells[1].textContent.trim()) || key,
        in40: pick(40),
        in60: pick(60),
      });
    });
    return { students, max, idx };
  }

  function setInputValue(inp, text) {
    inp.value = text;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function clearMarks() {
    document.querySelectorAll('.nge-ok,.nge-prev,.nge-skip,.nge-bad,.nge-miss').forEach((e) => {
      e.classList.remove('nge-ok', 'nge-prev', 'nge-skip', 'nge-bad', 'nge-miss');
    });
  }

  /* ───────────────────── المعاينة / الرصد ───────────────────── */
  function run(dry) {
    const grid = readGrid();
    if (!grid || !grid.students.length) {
      return { error: 'لم أجد جدول الدرجات في الصفحة. اختر السنة والفصل والصف والمادة والفترة ثم اضغط «ابحث» أولاً.' };
    }
    const { idCol, c40, c60, skipFilled } = S.sel;
    if (idCol < 0) return { error: 'حدّد عمود رقم الهوية أولاً.' };
    if (c40 < 0 && c60 < 0) return { error: 'حدّد عمود الدرجة /40 أو /60 على الأقل.' };

    const { map, dupes, ignored } = buildIndex();
    clearMarks();

    const rep = {
      dry,
      pageCount: grid.students.length,
      matched: 0,
      set: { 40: 0, 60: 0 },
      same: 0,
      skipped: [],
      empty: 0,
      invalid: [],
      over: [],
      locked: [],
      hidden: [],
      missing: [],
      dupes,
      ignored,
      fileTotal: map.size,
    };

    const targets = [[40, c40, 'in40', 'v40'], [60, c60, 'in60', 'v60']];

    grid.students.forEach((st) => {
      const entry = map.get(st.key);
      if (!entry) {
        rep.missing.push(st.name);
        st.cell.classList.add('nge-miss');
        return;
      }
      rep.matched++;
      let didSet = false;

      targets.forEach(([k, colIdx, inKey, vKey]) => {
        if (colIdx < 0) return;
        const g = normGrade(entry[vKey]);
        if (g.empty) { rep.empty++; return; }
        if (g.invalid) { rep.invalid.push(`${st.name} (/${k}): «${g.raw}»`); return; }
        if (g.value > grid.max[k]) { rep.over.push(`${st.name} (/${k}): ${g.text} > ${grid.max[k]}`); return; }
        const inp = st[inKey];
        if (!inp) { if (!rep.hidden.includes(k)) rep.hidden.push(k); return; }
        if (inp.disabled || inp.readOnly) { rep.locked.push(`${st.name} (/${k})`); inp.classList.add('nge-bad'); return; }
        const cur = inp.value.trim();
        if (cur !== '') {
          const curN = normGrade(cur);
          if (!curN.invalid && !curN.empty && curN.value === g.value) { rep.same++; return; }
          if (skipFilled) {
            rep.skipped.push(`${st.name} (/${k}): في الصفحة ${cur} ← في الملف ${g.text}`);
            inp.classList.add('nge-skip');
            return;
          }
        }
        if (dry) {
          inp.classList.add('nge-prev');
        } else {
          setInputValue(inp, g.text);
          inp.classList.add('nge-ok');
        }
        rep.set[k]++;
        didSet = true;
      });

      if (didSet && !dry) S.applied[st.key] = 1;
    });

    rep.appliedTotal = Object.keys(S.applied).filter((k) => map.has(k)).length;
    if (!dry) persist();
    return rep;
  }

  /* ───────────────────── الواجهة (Shadow DOM) ───────────────────── */
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: "Segoe UI", Tahoma, "Noto Naskh Arabic", Arial, sans-serif; }
    .wrap { position: fixed; left: 16px; bottom: 16px; z-index: 2147483000; direction: rtl; color: #1f2933; font-size: 14px; line-height: 1.6; }
    .pill { background: #0b6b4d; color: #fff; border: 0; border-radius: 999px; padding: 10px 18px; font-size: 14px; font-weight: 700; cursor: pointer; box-shadow: 0 4px 14px rgba(0,0,0,.28); }
    .pill:hover { background: #095a40; }
    .panel { width: 390px; max-height: 86vh; overflow-y: auto; background: #fff; border: 1px solid #c9d3cf; border-radius: 12px; box-shadow: 0 10px 34px rgba(0,0,0,.30); }
    .panel[hidden], .pill[hidden], [hidden] { display: none !important; }
    header { display: flex; align-items: center; justify-content: space-between; background: #0b6b4d; color: #fff; padding: 10px 14px; border-radius: 12px 12px 0 0; position: sticky; top: 0; z-index: 1; }
    header b { font-size: 15px; }
    header button { background: transparent; color: #fff; border: 0; font-size: 18px; cursor: pointer; padding: 0 4px; }
    .body { padding: 12px 14px 14px; }
    .ctx { background: #f1f6f4; border: 1px solid #d3e2dc; border-radius: 8px; padding: 6px 10px; font-size: 12.5px; margin-bottom: 10px; }
    .ctx.warn { background: #fff4e0; border-color: #f0c36d; color: #7a4b00; }
    .step { margin-bottom: 12px; }
    .step > label.t { display: block; font-weight: 700; margin-bottom: 4px; color: #0b4f3a; }
    input[type=file] { width: 100%; font-size: 12.5px; }
    select, input[type=number] { width: 100%; padding: 5px 6px; border: 1px solid #b7c4bf; border-radius: 6px; font-size: 13px; background: #fff; }
    .row { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; }
    .row > label { min-width: 118px; font-size: 13px; }
    .row > .grow { flex: 1; min-width: 0; }
    .muted { color: #5b6b66; font-size: 12px; }
    .sample { color: #5b6b66; font-size: 11.5px; margin: -2px 0 8px; padding-right: 126px; direction: ltr; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .btns { display: flex; gap: 8px; margin-top: 8px; }
    .btns button, .links button { cursor: pointer; border-radius: 8px; font-size: 13.5px; padding: 8px 10px; border: 1px solid #0b6b4d; }
    .btn-main { flex: 1; background: #0b6b4d; color: #fff; font-weight: 700; }
    .btn-main:hover { background: #095a40; }
    .btn-alt { flex: 1; background: #fff; color: #0b6b4d; }
    .btn-alt:hover { background: #eaf4f0; }
    .links { display: flex; gap: 8px; margin-top: 8px; }
    .links button { flex: 1; background: #fff; color: #5b6b66; border-color: #c4cfcb; font-size: 12.5px; padding: 5px 8px; }
    .chk { display: flex; gap: 6px; align-items: flex-start; font-size: 13px; margin-top: 4px; }
    .report { border-top: 1px solid #e0e7e4; margin-top: 12px; padding-top: 10px; font-size: 13px; }
    .report .line { margin: 2px 0; }
    .ok { color: #0a7a4f; font-weight: 700; }
    .bad { color: #b3261e; font-weight: 700; }
    .warn-t { color: #8a5a00; font-weight: 700; }
    details { margin: 4px 0; }
    details summary { cursor: pointer; }
    details ul { margin: 4px 0 4px; padding: 0 18px 0 0; max-height: 120px; overflow-y: auto; font-size: 12.5px; }
    .linkbox { margin-top: 8px; padding-top: 6px; border-top: 1px dashed #c9d3cf; }
    .linkbox .btns { margin-top: 4px; }
    .note { background: #eef6ff; border: 1px solid #bcd7f5; color: #17406e; border-radius: 8px; padding: 6px 10px; margin-top: 8px; font-size: 12.5px; }
    .err { background: #fdecea; border: 1px solid #f1b0ab; color: #7a1710; border-radius: 8px; padding: 6px 10px; }
  `;

  const PAGE_CSS = `
    .nge-ok   { background-color: #d6f1e2 !important; outline: 2px solid #1f9d63 !important; }
    .nge-prev { background-color: #dcecff !important; outline: 2px dashed #2f7ad1 !important; }
    .nge-skip { background-color: #fff2c9 !important; outline: 2px solid #d9a400 !important; }
    .nge-bad  { background-color: #fddcd8 !important; outline: 2px solid #d33a2c !important; }
    .nge-miss { background-color: #ffe3c2 !important; }
  `;

  let host, root, $;

  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    if (props) Object.assign(e, props);
    kids.forEach((k) => e.append(k));
    return e;
  }

  function buildUI() {
    const pageStyle = document.createElement('style');
    pageStyle.textContent = PAGE_CSS;
    document.documentElement.appendChild(pageStyle);

    host = document.createElement('div');
    host.id = 'nge-host';
    document.documentElement.appendChild(host);
    root = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = CSS;
    root.appendChild(style);

    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.innerHTML = `
      <button class="pill" id="pill" type="button">رصد من إكسل</button>
      <section class="panel" id="panel" hidden>
        <header><b>رصد الدرجات من إكسل</b><button id="min" type="button" title="تصغير">—</button></header>
        <div class="body">
          <div class="ctx" id="ctx"></div>

          <div class="step">
            <label class="t">١) ملف الإكسل</label>
            <input type="file" id="file" accept=".xlsx,.xls,.xlsm,.csv">
            <div class="muted" id="fileinfo"></div>
            <div class="linkbox">
              <div class="muted" id="linkinfo"></div>
              <div class="btns">
                <button class="btn-alt" id="linkRead" type="button" hidden>تحديث من الملف المربوط</button>
                <button class="btn-alt" id="linkPick" type="button">ربط ملف متزامن (OneDrive)</button>
              </div>
            </div>
          </div>

          <div id="cfg" hidden>
            <div class="step">
              <label class="t">٢) تحديد الأعمدة</label>
              <div class="row" id="sheetRow"><label>الورقة</label><div class="grow"><select id="sheet"></select></div></div>
              <div class="row"><label>صف العناوين</label><div class="grow"><input type="number" id="hdr" min="1" step="1"></div></div>
              <div class="row"><label>رقم الهوية</label><div class="grow"><select id="cId"></select></div></div>
              <div class="sample" id="sId"></div>
              <div class="row"><label>المهام الأدائية /40</label><div class="grow"><select id="c40"></select></div></div>
              <div class="sample" id="s40"></div>
              <div class="row"><label>التقويمات /60</label><div class="grow"><select id="c60"></select></div></div>
              <div class="sample" id="s60"></div>
              <label class="chk"><input type="checkbox" id="skip"><span>تخطي الخانات المرصودة مسبقاً بقيمة مختلفة (يُنصح بتركه مفعلاً)</span></label>
            </div>

            <div class="btns">
              <button class="btn-alt" id="prev" type="button">معاينة</button>
              <button class="btn-main" id="go" type="button">رصد الصفحة الحالية</button>
            </div>
            <div class="links">
              <button id="clr" type="button">إزالة التلوين</button>
              <button id="wipe" type="button">مسح بيانات الملف</button>
            </div>
          </div>

          <div class="report" id="report" hidden></div>
        </div>
      </section>`;
    root.appendChild(wrap);

    $ = (id) => root.getElementById ? root.getElementById(id) : root.querySelector('#' + id);

    $('pill').addEventListener('click', () => togglePanel(true));
    $('min').addEventListener('click', () => togglePanel(false));
    $('file').addEventListener('change', onFile);
    $('linkPick').addEventListener('click', () => openLink('pick'));
    $('linkRead').addEventListener('click', () => openLink('read'));
    $('sheet').addEventListener('change', () => { S.sel.sheet = $('sheet').value; autoGuess(); persist(); renderCfg(); });
    $('hdr').addEventListener('change', () => {
      const v = Math.max(1, parseInt($('hdr').value, 10) || 1);
      S.sel.headerRow = v; autoGuess(); persist(); renderCfg();
    });
    ['cId', 'c40', 'c60'].forEach((id) => $(id).addEventListener('change', () => {
      S.sel.idCol = parseInt($('cId').value, 10);
      S.sel.c40 = parseInt($('c40').value, 10);
      S.sel.c60 = parseInt($('c60').value, 10);
      persist(); renderSamples();
    }));
    $('skip').addEventListener('change', () => { S.sel.skipFilled = $('skip').checked; persist(); });
    $('prev').addEventListener('click', () => showReport(run(true)));
    $('go').addEventListener('click', () => showReport(run(false)));
    $('clr').addEventListener('click', clearMarks);
    $('wipe').addEventListener('click', () => {
      clearMarks(); S = freshState(); store.clear();
      $('file').value = ''; $('report').hidden = true; renderCfg();
    });

    setInterval(() => { if (!$('panel').hidden) renderCtx(); }, 1500);
  }

  function togglePanel(open) {
    $('panel').hidden = !open;
    $('pill').hidden = open;
    if (open) renderCtx();
    try { chrome.storage.local.set({ nge_open: !!open }); } catch (e) { /* تجاهل */ }
  }

  function renderCtx() {
    const c = pageContext();
    const box = $('ctx');
    const parts = [
      c.grade && `الصف: ${c.grade}`,
      c.section && `الفصل: ${c.section}`,
      c.course && `المادة: ${c.course}`,
      c.period && `الفترة: ${c.period}`,
    ].filter(Boolean);
    box.textContent = parts.length ? parts.join(' · ') : 'افتح صفحة الدرجات واضغط «ابحث» ليظهر الجدول.';
    const wrongSubject = c.course && !/المهارات\s*الرقمية/.test(c.course);
    box.classList.toggle('warn', !!wrongSubject);
    if (wrongSubject) box.textContent += ' — تنبيه: المادة المحددة ليست «المهارات الرقمية».';
  }

  /* ───────────────────── رفع الملف ───────────────────── */
  function onFile(ev) {
    const f = ev.target.files && ev.target.files[0];
    if (!f) return;
    const fr = new FileReader();
    fr.onerror = () => showError('تعذّرت قراءة الملف.');
    fr.onload = () => loadWorkbook(fr.result, f.name);
    fr.readAsArrayBuffer(f);
  }

  /** يقرأ مصنف إكسل من ArrayBuffer ويجعله الملف الحالي (يُستعمل للرفع اليدوي وللملف المربوط). */
  function loadWorkbook(buf, name) {
    try {
      const wb = XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: false });
      const sheets = {};
      wb.SheetNames.forEach((n) => {
        sheets[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '', blankrows: true });
      });
      const names = Object.keys(sheets).filter((n) => sheets[n].length);
      if (!names.length) { showError('الملف لا يحتوي على بيانات.'); return false; }
      S = freshState();
      S.fileName = name;
      S.sheets = {};
      names.forEach((n) => { S.sheets[n] = sheets[n]; });
      S.sel.sheet = names[0];
      autoGuess();
      persist();
      renderCfg();
      $('report').hidden = true;
      return true;
    } catch (e) {
      showError('تعذّر فتح الملف: ' + (e && e.message ? e.message : e));
      return false;
    }
  }

  /* ───────────────────── الملف المربوط (مجلد OneDrive المتزامن) ─────────────────────
   * يُختار الملف مرة واحدة في نافذة صغيرة تابعة للإضافة (link.html)، ويُحفظ مقبضه داخل الإضافة،
   * ثم يُقرأ منه أحدث محتوى عند كل تحديث. لا شبكة ولا صلاحيات إضافية. */
  const LINK_RESULT = 'nge_link_result';
  const LINK_META = 'nge_link_meta';
  let pendingReq = '';

  function b64ToBuf(b64) {
    const bin = atob(b64);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u.buffer;
  }

  function renderLink(meta) {
    const has = !!(meta && meta.name);
    $('linkRead').hidden = !has;
    $('linkPick').textContent = has ? 'تغيير الملف المربوط' : 'ربط ملف متزامن (OneDrive)';
    $('linkinfo').textContent = has
      ? `الملف المربوط: ${meta.name}`
      : 'يمكنك ربط ملف إكسل من مجلد OneDrive المتزامن على جهازك، ثم تحديثه بضغطة واحدة.';
  }

  function openLink(mode) {
    pendingReq = Math.random().toString(36).slice(2) + Date.now().toString(36);
    try {
      chrome.runtime.sendMessage({ type: 'nge-open-link', req: pendingReq, mode }, () => {
        if (chrome.runtime.lastError) showError('تعذّر فتح نافذة الربط. أعد تحميل الصفحة وحاول مرة أخرى.');
      });
    } catch (e) {
      showError('تعذّر فتح نافذة الربط. أعد تحميل الصفحة وحاول مرة أخرى.');
    }
  }

  function onLinkResult(r) {
    if (!r || !pendingReq || r.req !== pendingReq) return;
    pendingReq = '';
    try { chrome.storage.local.remove(LINK_RESULT); } catch (e) { /* تجاهل */ }
    if (r.error) { showError(r.error); return; }
    if (r.b64 && loadWorkbook(b64ToBuf(r.b64), r.name || 'ملف مربوط')) {
      $('fileinfo').textContent += r.mtime ? ` — آخر تعديل للملف: ${new Date(r.mtime).toLocaleString('ar-SA-u-nu-latn')}` : '';
    }
  }

  function autoGuess() {
    const rows = S.sheets[S.sel.sheet] || [];
    S.sel.headerRow = guessHeaderRow(rows);
    const g = guessCols(rows, S.sel.headerRow);
    S.sel.idCol = g.idCol; S.sel.c40 = g.c40; S.sel.c60 = g.c60;
    S.applied = {};
  }

  /* ───────────────────── عرض الإعدادات ───────────────────── */
  function fillColSelect(sel, rows, headerRow, current, allowNone) {
    sel.textContent = '';
    sel.append(el('option', { value: '-1', textContent: allowNone ? '— بدون —' : '— اختر العمود —' }));
    const head = rows[headerRow - 1] || [];
    const n = maxCols(rows);
    for (let c = 0; c < n; c++) {
      const h = isBlank(head[c]) ? '' : String(head[c]).replace(/\s+/g, ' ').trim().slice(0, 34);
      sel.append(el('option', { value: String(c), textContent: `${colLetter(c)} — ${h || '(بلا عنوان)'}` }));
    }
    sel.value = String(current);
    if (sel.value !== String(current)) sel.value = '-1';
  }

  function renderCfg() {
    const has = !!S.fileName && S.sheets[S.sel.sheet];
    $('cfg').hidden = !has;
    if (!has) { $('fileinfo').textContent = ''; return; }
    const rows = S.sheets[S.sel.sheet];
    const names = Object.keys(S.sheets);
    $('fileinfo').textContent = `${S.fileName} — ${rows.length} صفاً`;

    const sh = $('sheet');
    sh.textContent = '';
    names.forEach((n) => sh.append(el('option', { value: n, textContent: n })));
    sh.value = S.sel.sheet;
    $('sheetRow').hidden = names.length < 2;

    $('hdr').value = S.sel.headerRow;
    fillColSelect($('cId'), rows, S.sel.headerRow, S.sel.idCol, false);
    fillColSelect($('c40'), rows, S.sel.headerRow, S.sel.c40, true);
    fillColSelect($('c60'), rows, S.sel.headerRow, S.sel.c60, true);
    $('skip').checked = !!S.sel.skipFilled;
    renderSamples();
  }

  function renderSamples() {
    const rows = S.sheets[S.sel.sheet] || [];
    const sample = (c) => {
      if (c < 0) return '';
      const out = [];
      for (let r = S.sel.headerRow; r < rows.length && out.length < 4; r++) {
        const v = rows[r][c];
        if (!isBlank(v)) out.push(String(v));
      }
      return out.length ? 'مثال: ' + out.join(' ، ') : 'لا توجد قيم تحت صف العناوين';
    };
    $('sId').textContent = sample(S.sel.idCol);
    $('s40').textContent = sample(S.sel.c40);
    $('s60').textContent = sample(S.sel.c60);
  }

  /* ───────────────────── عرض التقرير ───────────────────── */
  function showError(msg) {
    const box = $('report');
    box.hidden = false;
    box.textContent = '';
    box.append(el('div', { className: 'err', textContent: msg }));
  }

  function line(cls, text) {
    return el('div', { className: 'line ' + cls, textContent: text });
  }

  function listBlock(title, items, cls) {
    if (!items.length) return null;
    const d = document.createElement('details');
    const s = el('summary', { className: cls, textContent: `${title} (${items.length})` });
    const ul = document.createElement('ul');
    items.forEach((t) => ul.append(el('li', { textContent: t })));
    d.append(s, ul);
    return d;
  }

  function showReport(rep) {
    if (rep.error) { showError(rep.error); return; }
    const box = $('report');
    box.hidden = false;
    box.textContent = '';
    const n = (x) => x.toLocaleString('ar-SA-u-nu-latn');

    box.append(el('div', { className: 'line', innerHTML: '' }));
    box.firstChild.append(el('b', { textContent: rep.dry ? 'نتيجة المعاينة (لم يُكتب شيء)' : 'نتيجة الرصد' }));
    box.append(line('', `طلاب الصفحة الحالية: ${n(rep.pageCount)} — المطابقون لملف الإكسل: ${n(rep.matched)}`));
    const label = rep.dry ? 'عدد الخانات التي ستُرصد' : 'عدد الخانات المرصودة';
    box.append(line('ok', `${label}: ${n(rep.set[40] + rep.set[60])} (/40: ${n(rep.set[40])} · /60: ${n(rep.set[60])})`));
    if (rep.same) box.append(line('', `خانات مطابقة لما في الصفحة أصلاً: ${n(rep.same)}`));
    if (rep.empty) box.append(line('warn-t', `خانات بلا درجة في الملف (تُركت فارغة): ${n(rep.empty)}`));
    if (rep.hidden.length) box.append(line('warn-t', `العمود /${rep.hidden.join(' و/')} غير ظاهر في الصفحة حالياً (تحقق من فلتر «الاختبار»).`));

    [
      listBlock('درجات غير صالحة في الملف', rep.invalid, 'bad'),
      listBlock('درجات تتجاوز الحد الأعلى', rep.over, 'bad'),
      listBlock('خانات مقفلة في الصفحة', rep.locked, 'bad'),
      listBlock('تخطيتُها لأنها مرصودة مسبقاً بقيمة مختلفة', rep.skipped, 'warn-t'),
      listBlock('طلاب في الصفحة غير موجودين في الملف (بحسب رقم الهوية)', rep.missing, 'warn-t'),
    ].forEach((b) => b && box.append(b));

    if (rep.dupes) box.append(line('warn-t', `تنبيه: ${n(rep.dupes)} هوية مكررة في الملف؛ اعتُمد أول ظهور.`));
    box.append(line('muted', `تقدّم الملف — عدد الطلاب المرصودين من الملف: ${n(rep.appliedTotal)} من ${n(rep.fileTotal)}`));

    box.append(el('div', {
      className: 'note',
      textContent: rep.dry
        ? 'التلوين الأزرق يوضح الخانات التي ستُملأ. اضغط «رصد الصفحة الحالية» للتنفيذ.'
        : 'القيم كُتبت في الخانات فقط ولم تُحفظ بعد. راجعها ثم اضغط «حفظ» في الصفحة قبل الانتقال إلى الصفحة التالية، ثم كرّر الرصد فيها.',
    }));
  }

  /* ───────────────────── الإقلاع ───────────────────── */
  async function boot() {
    buildUI();
    try {
      chrome.runtime.onMessage.addListener((m) => {
        if (m && m.type === 'nge-toggle') togglePanel($('panel').hidden);
      });
    } catch (e) { /* تجاهل */ }
    try {
      chrome.storage.local.remove(LINK_RESULT); // أي بيانات ربط عالقة من جلسة سابقة
      chrome.storage.local.get(LINK_META, (o) => renderLink(o && o[LINK_META]));
      chrome.storage.onChanged.addListener((ch, area) => {
        if (area && area !== 'local') return;
        if (ch[LINK_RESULT] && ch[LINK_RESULT].newValue) onLinkResult(ch[LINK_RESULT].newValue);
        if (LINK_META in ch) renderLink(ch[LINK_META].newValue);
      });
    } catch (e) { renderLink(null); }
    const saved = await store.get();
    if (saved && saved.fileName && saved.ts && Date.now() - saved.ts < TTL_MS && saved.sheets && saved.sel) {
      S = saved;
      renderCfg();
    } else if (saved) {
      store.clear();
    }
    try {
      chrome.storage.local.get('nge_open', (o) => { if (o && o.nge_open) togglePanel(true); });
    } catch (e) { /* تجاهل */ }
  }

  // للاختبار الآلي فقط
  if (typeof window !== 'undefined') {
    window.__ngeTest = { normId, idKey, normGrade, guessHeaderRow, guessCols, colLetter, onLinkResult, openLink, b64ToBuf, setPending(v) { pendingReq = v; } };
  }

  boot();
})();
