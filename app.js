(function () {
  const AI_WORKER_URL = '';
  const MINISTRY_REF_RATE = 0.58;

  const STORAGE_KEY = 'lb_kahraba_app_v3';
  const THEME_KEY = 'lb_kahraba_theme';
  let appData = null;
  let chart = null;
  let modalCb = null;
  let deferredPwaPrompt = null;

  function encodeB64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function decodeB64(b64) {
    const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function initTheme() {
    try { if (localStorage.getItem(THEME_KEY) === 'dark') document.documentElement.classList.add('dark'); } catch (e) {}
  }
  initTheme();

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    const btn = document.getElementById('installPwaBtn');
    if (btn) { btn.classList.remove('hidden'); btn.classList.add('inline-flex'); }
  });

  function loadAppData() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.meters) && parsed.meters.length) return parsed;
      }
      const old = localStorage.getItem('lb_kahraba_public_v2') || localStorage.getItem('lb_kahraba_public_v1');
      if (old) {
        const o = JSON.parse(old);
        if (o && o.settings) {
          const id = 'm_' + Date.now();
          return { activeId: id, meters: [{ id, settings: { budgetUsd: 100, ...o.settings }, readings: o.readings || [], archive: o.archive || [] }] };
        }
      }
    } catch (e) {}
    return null;
  }

  function saveAppData() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(appData)); } catch (e) {}
  }

  function activeMeter() {
    if (!appData || !appData.meters.length) return null;
    return appData.meters.find(m => m.id === appData.activeId) || appData.meters[0];
  }

  const fmtNum = (v, d = 1) => { const n = Number(v); return !Number.isFinite(n) ? '0' : (Number.isInteger(n) ? String(n) : n.toFixed(d)); };
  const fmtUsd = (v) => '$' + (Number.isFinite(Number(v)) ? Number(v).toFixed(2) : '0.00');
  const fmtLbp = (usd, rate) => Math.round((Number(usd) || 0) * (Number(rate) || 89500)).toLocaleString('en-US') + ' ل.ل';
  const fmtDate = (iso) => { if (!iso) return '—'; const p = iso.split('-'); return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : iso; };
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function showToast(msg, type = 'info') {
    const t = document.getElementById('toast');
    document.getElementById('toastText').textContent = msg;
    document.getElementById('toastIcon').textContent = type === 'error' ? '⚠️' : '✓';
    t.className = 'fixed bottom-5 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-4 py-3 rounded-2xl shadow-xl text-sm font-bold text-white max-w-[92vw] ' +
      (type === 'error' ? 'bg-rose-600' : type === 'success' ? 'bg-emerald-600' : 'bg-slate-900');
    clearTimeout(window.__tt);
    window.__tt = setTimeout(() => { t.classList.add('hidden'); t.classList.remove('flex'); }, 3000);
  }

  function copyText(txt, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(() => showToast(okMsg, 'success')).catch(() => showToast('تعذّر النسخ', 'error'));
    }
  }

  function openModal({ title, bodyHtml, confirmLabel = 'تأكيد', confirmClass = 'bg-blue-700 hover:bg-blue-800', onConfirm }) {
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').innerHTML = bodyHtml;
    const b = document.getElementById('modalConfirmBtn');
    b.textContent = confirmLabel;
    b.className = `px-4 py-2 rounded-xl text-sm font-bold text-white ${confirmClass}`;
    modalCb = onConfirm;
    document.getElementById('modalBackdrop').classList.remove('hidden');
    document.getElementById('modalBackdrop').classList.add('flex');
  }
  function closeModal() {
    document.getElementById('modalBackdrop').classList.add('hidden');
    document.getElementById('modalBackdrop').classList.remove('flex');
    modalCb = null;
  }

  function openEntryModal(prefillVal = '') {
    const m = activeMeter();
    const sum = compute(m);
    document.getElementById('entryLastHint').textContent = `آخر قراءة مسجلة: ${fmtNum(sum.latestMeter)} ك.واط`;
    const inp = document.getElementById('readingInput');
    inp.value = prefillVal;
    document.getElementById('dateInput').value = todayISO();
    document.getElementById('noteInput').value = '';
    updateLivePreview();
    const em = document.getElementById('entryModal');
    em.classList.remove('hidden'); em.classList.add('flex');
    setTimeout(() => inp.focus(), 100);
  }
  function closeEntryModal() {
    const em = document.getElementById('entryModal');
    em.classList.add('hidden'); em.classList.remove('flex');
  }

  function compressImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => {
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          const maxDim = 1024;
          let w = img.width, h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w > h) { h = Math.round(h * maxDim / w); w = maxDim; }
            else { w = Math.round(w * maxDim / h); h = maxDim; }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.78).split(',')[1]);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function scanPhotoWithAI(file, mode) {
    if (!AI_WORKER_URL || !AI_WORKER_URL.startsWith('https://')) {
      showToast('ميزة قراءة الصور تُفعّل بعد ربط Cloudflare Worker — يمكنك الإدخال يدوياً الآن', 'info');
      if (mode === 'meter') openEntryModal();
      return null;
    }
    const base64 = await compressImage(file);
    const res = await fetch(AI_WORKER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64, mimeType: 'image/jpeg', mode })
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  }

  function compute(meterObj) {
    const s = meterObj.settings;
    const sorted = [...(meterObj.readings || [])].sort((a, b) => a.date !== b.date ? a.date.localeCompare(b.date) : a.meter - b.meter);
    const rows = [];
    let prev = Number(s.startMeter) || 0;
    for (const r of sorted) {
      const dailyKwh = Math.max(0, Number((r.meter - prev).toFixed(2)));
      const dailyUsd = dailyKwh * (Number(s.kwhPrice) || 0);
      const cumKwh = Math.max(0, Number((r.meter - (Number(s.startMeter) || 0)).toFixed(2)));
      const cumBillUsd = cumKwh * (Number(s.kwhPrice) || 0) + (Number(s.fixedFee) || 0);
      rows.push({ ...r, dailyKwh, dailyUsd, cumKwh, cumBillUsd });
      prev = r.meter;
    }
    const latestRow = rows.length ? rows[rows.length - 1] : null;
    const latestMeter = latestRow ? latestRow.meter : (Number(s.startMeter) || 0);
    const totalKwh = Math.max(0, Number((latestMeter - (Number(s.startMeter) || 0)).toFixed(2)));
    const kwhUsd = totalKwh * (Number(s.kwhPrice) || 0);
    const totalUsd = kwhUsd + (Number(s.fixedFee) || 0);
    const avgKwh = rows.length ? totalKwh / rows.length : 0;
    const avgUsd = avgKwh * (Number(s.kwhPrice) || 0);
    const fKwh = avgKwh * 30;
    const fUsd = fKwh * (Number(s.kwhPrice) || 0) + (Number(s.fixedFee) || 0);
    return { rows, latestRow, latestMeter, totalKwh, kwhUsd, totalUsd, avgKwh, avgUsd, fKwh, fUsd };
  }

  const shareParam = new URLSearchParams(window.location.search).get('share');
  if (shareParam) {
    try {
      const sharedState = JSON.parse(decodeB64(shareParam));
      const sum = compute(sharedState);
      document.getElementById('sharedView').classList.remove('hidden');
      document.getElementById('shTitle').textContent = `${sharedState.settings.title} • ${sharedState.settings.monthLabel}`;
      document.getElementById('shTotalUsd').textContent = fmtUsd(sum.totalUsd);
      document.getElementById('shTotalLbp').textContent = fmtLbp(sum.totalUsd, sharedState.settings.exchangeRate);
      document.getElementById('shStart').textContent = fmtNum(sharedState.settings.startMeter);
      document.getElementById('shLatest').textContent = fmtNum(sum.latestMeter);
      document.getElementById('shKwh').textContent = `${fmtNum(sum.totalKwh)} ك.و`;
      document.getElementById('shReadingsList').innerHTML = sum.rows.length
        ? [...sum.rows].reverse().slice(0, 10).map(r => `
            <div class="py-3 flex items-center justify-between">
              <div><div class="font-bold num">${fmtDate(r.date)}</div><div class="text-xs text-slate-500">عداد: <b class="num">${fmtNum(r.meter)}</b> • اليوم: <b class="num">+${fmtNum(r.dailyKwh)} ك.و</b></div></div>
              <div class="font-extrabold text-blue-800 dark:text-sky-400 text-base num">${fmtUsd(r.cumBillUsd)}</div>
            </div>`).join('')
        : '<p class="py-4 text-center text-slate-500">لا توجد قراءات بعد.</p>';
      document.getElementById('openOwnTrackerBtn').addEventListener('click', () => {
        window.location.href = window.location.origin + window.location.pathname;
      });
      if (window.lucide) window.lucide.createIcons();
      return;
    } catch (e) {}
  }

  function updateLivePreview() {
    const m = activeMeter();
    if (!m) return;
    const raw = document.getElementById('readingInput').value;
    const p = document.getElementById('livePreview');
    if (!raw) { p.classList.add('hidden'); return; }
    const v = parseFloat(raw), sum = compute(m), s = m.settings;
    p.classList.remove('hidden');
    if (v < sum.latestMeter) {
      p.className = 'p-3 rounded-xl border text-xs bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 font-bold';
      p.textContent = `الرقم أصغر من آخر قراءة (${fmtNum(sum.latestMeter)})`;
      return;
    }
    const dk = Number((v - sum.latestMeter).toFixed(2));
    const tk = Number((v - s.startMeter).toFixed(2));
    const tu = tk * s.kwhPrice + s.fixedFee;
    p.className = 'p-3 rounded-xl border text-xs bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 flex flex-wrap justify-between gap-2';
    p.innerHTML = `<span>اليوم: <b class="num">+${fmtNum(dk)} ك.و (${fmtUsd(dk * s.kwhPrice)})</b></span><span>المجموع: <b class="num">${fmtUsd(tu)}</b></span>`;
  }

  function renderApp() {
    const m = activeMeter();
    if (!m) return;
    const s = m.settings;
    const sum = compute(m);

    const sw = document.getElementById('meterSwitcher');
    sw.innerHTML = appData.meters.map(item => `<option value="${item.id}" class="text-slate-900">${esc(item.settings.title)}</option>`).join('');
    sw.value = m.id;
    document.getElementById('deleteMeterBtn').classList.toggle('hidden', appData.meters.length <= 1);

    document.getElementById('hdrMonth').textContent = s.monthLabel;
    document.getElementById('kpiStart').textContent = fmtNum(s.startMeter);
    document.getElementById('kpiLatest').textContent = fmtNum(sum.latestMeter);
    document.getElementById('kpiKwh').textContent = `${fmtNum(sum.totalKwh)} ك.و`;
    document.getElementById('kpiTotalUsd').textContent = fmtUsd(sum.totalUsd);
    document.getElementById('kpiTotalLbp').textContent = fmtLbp(sum.totalUsd, s.exchangeRate);

    const budget = Number(s.budgetUsd) || 0;
    const bWrap = document.getElementById('budgetWrap');
    const bBar = document.getElementById('budgetBar');
    const bTxt = document.getElementById('budgetStatusText');
    if (budget > 0) {
      bWrap.classList.remove('hidden');
      const pct = Math.min(100, Math.round((sum.totalUsd / budget) * 100));
      const rem = budget - sum.totalUsd;
      bBar.style.width = pct + '%';
      if (pct >= 100) {
        bBar.className = 'h-full rounded-full bg-rose-400 transition-all duration-300';
        bTxt.innerHTML = `⚠️ تجاوزت السقف (<span class="num">${fmtUsd(budget)}</span>) بـ <span class="num">${fmtUsd(Math.abs(rem))}</span>`;
      } else if (pct >= 75) {
        bBar.className = 'h-full rounded-full bg-amber-300 transition-all duration-300';
        bTxt.innerHTML = `وصلت <span class="num">${pct}%</span> من السقف • بقي <span class="num">${fmtUsd(rem)}</span>`;
      } else {
        bBar.className = 'h-full rounded-full bg-emerald-400 transition-all duration-300';
        bTxt.innerHTML = `بقي <span class="num">${fmtUsd(rem)}</span> على سقفك الشهري (<span class="num">${fmtUsd(budget)}</span>)`;
      }
    } else {
      bTxt.textContent = 'لم تحدد سقفاً شهرياً بعد';
      bBar.style.width = '0%';
    }

    const diffPct = Math.round(((Number(s.kwhPrice) - MINISTRY_REF_RATE) / MINISTRY_REF_RATE) * 100);
    const minEl = document.getElementById('ministryText');
    if (diffPct <= 5) {
      minEl.innerHTML = `تسعيرة اشتراكك قريبة من التسعيرة المرجعية (<span class="num">$${MINISTRY_REF_RATE}</span>) ✓`;
    } else {
      minEl.innerHTML = `تسعيرتك أعلى بـ <span class="text-rose-600 dark:text-rose-400 num font-extrabold">${diffPct}%</span> من التسعيرة المرجعية (<span class="num">$${MINISTRY_REF_RATE}</span>)`;
    }

    document.getElementById('badgeRate').textContent = fmtUsd(s.kwhPrice);
    document.getElementById('badgeFee').textContent = fmtUsd(s.fixedFee);
    document.getElementById('statAvgKwh').textContent = `${sum.avgKwh.toFixed(1)} ك.و`;
    document.getElementById('statAvgUsd').textContent = `${fmtUsd(sum.avgUsd)} / يوم`;
    document.getElementById('statForecastUsd').textContent = fmtUsd(sum.fUsd);
    document.getElementById('statForecastKwh').textContent = `~${Math.round(sum.fKwh)} ك.و`;
    document.getElementById('calcDiff').textContent = `${fmtNum(sum.latestMeter)} − ${fmtNum(s.startMeter)} = ${fmtNum(sum.totalKwh)} ك.و`;
    document.getElementById('calcKwhCost').textContent = fmtUsd(sum.kwhUsd);
    document.getElementById('calcFee').textContent = fmtUsd(s.fixedFee);

    const tbody = document.getElementById('readingsBody');
    document.getElementById('tableEmpty').classList.toggle('hidden', sum.rows.length > 0);
    document.getElementById('clearReadingsBtn').classList.toggle('hidden', sum.rows.length === 0);
    tbody.innerHTML = [...sum.rows].reverse().map(r => `
      <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50">
        <td class="py-3 px-3"><div class="font-bold num">${fmtDate(r.date)}</div>${r.note ? `<div class="text-[11px] text-slate-400">${esc(r.note)}</div>` : ''}</td>
        <td class="py-3 px-3 font-extrabold num">${fmtNum(r.meter)}</td>
        <td class="py-3 px-3"><span class="px-2 py-0.5 rounded-lg text-xs font-bold bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 num">+${fmtNum(r.dailyKwh)} ك.و</span></td>
        <td class="py-3 px-3 font-bold num">${fmtUsd(r.dailyUsd)}</td>
        <td class="py-3 px-3 font-extrabold text-blue-800 dark:text-sky-400 num">${fmtUsd(r.cumBillUsd)}</td>
        <td class="py-3 px-3 text-center"><button type="button" data-del="${r.id}" class="del-btn p-1.5 rounded-lg text-slate-400 hover:text-rose-600"><i data-lucide="trash-2" class="w-4 h-4"></i></button></td>
      </tr>`).join('');

    document.getElementById('setTitle').value = s.title;
    document.getElementById('setMonth').value = s.monthLabel;
    document.getElementById('setStart').value = s.startMeter;
    document.getElementById('setRate').value = s.kwhPrice;
    document.getElementById('setFee').value = s.fixedFee;
    document.getElementById('setBudget').value = s.budgetUsd || '';
    document.getElementById('setLbp').value = s.exchangeRate;

    const arch = document.getElementById('archiveList');
    arch.innerHTML = (m.archive && m.archive.length)
      ? m.archive.map(a => `
          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3.5 flex items-center justify-between">
            <div><div class="font-extrabold text-sm">${esc(a.monthLabel)}</div><div class="text-xs text-slate-500 num">${fmtNum(a.startMeter)} → ${fmtNum(a.endMeter)} (${fmtNum(a.totalKwh)} ك.و)</div></div>
            <div class="font-extrabold text-blue-800 dark:text-sky-400 num">${fmtUsd(a.totalUsd)}</div>
          </div>`).join('')
      : '<p class="text-sm text-slate-500">لا توجد أشهر مؤرشفة بعد.</p>';

    const emptyC = document.getElementById('chartEmpty');
    const canvas = document.getElementById('consumptionChart');
    if (!sum.rows.length) {
      emptyC.classList.remove('hidden');
      if (chart) { chart.destroy(); chart = null; }
    } else {
      emptyC.classList.add('hidden');
      if (chart) chart.destroy();
      const isDark = document.documentElement.classList.contains('dark');
      chart = new Chart(canvas.getContext('2d'), {
        type: 'bar',
        data: { labels: sum.rows.map(r => fmtDate(r.date).slice(0, 5)), datasets: [{ data: sum.rows.map(r => r.dailyKwh), backgroundColor: isDark ? 'rgba(56,189,248,0.85)' : 'rgba(20,86,168,0.88)', borderRadius: 8, maxBarThickness: 32 }] },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            y: { beginAtZero: true, grid: { color: isDark ? '#1e293b' : '#f1f5f9' }, ticks: { color: isDark ? '#94a3b8' : '#475569' } },
            x: { grid: { display: false }, ticks: { color: isDark ? '#94a3b8' : '#475569' } }
          }
        }
      });
    }
    if (window.lucide) window.lucide.createIcons();
  }

  document.getElementById('installPwaBtn').addEventListener('click', async () => {
    if (!deferredPwaPrompt) return;
    deferredPwaPrompt.prompt();
    await deferredPwaPrompt.userChoice;
    deferredPwaPrompt = null;
    document.getElementById('installPwaBtn').classList.add('hidden');
  });

  document.getElementById('themeToggleBtn').addEventListener('click', () => {
    const isDark = document.documentElement.classList.toggle('dark');
    try { localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light'); } catch (e) {}
    renderApp();
  });

  document.getElementById('meterSwitcher').addEventListener('change', (e) => {
    appData.activeId = e.target.value;
    saveAppData(); renderApp();
  });

  document.getElementById('addMeterBtn').addEventListener('click', () => {
    openModal({
      title: 'إضافة اشتراك / عداد جديد',
      bodyHtml: `
        <div class="space-y-3">
          <div><label class="block text-xs font-bold mb-1">اسم الاشتراك (مثلاً: المحل أو بيت الأهل)</label><input id="nmTitle" type="text" placeholder="اشتراك المحل" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-bold" /></div>
          <div class="grid grid-cols-2 gap-2">
            <div><label class="block text-xs font-bold mb-1">العداد السابق</label><input id="nmStart" type="number" step="0.1" placeholder="1000" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-extrabold num" /></div>
            <div><label class="block text-xs font-bold mb-1">سعر الكيلو ($)</label><input id="nmRate" type="number" step="0.001" value="0.65" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-bold num" /></div>
          </div>
        </div>`,
      confirmLabel: 'إضافة',
      onConfirm: () => {
        const title = document.getElementById('nmTitle').value.trim() || 'اشتراك جديد';
        const start = parseFloat(document.getElementById('nmStart').value) || 0;
        const rate = parseFloat(document.getElementById('nmRate').value) || 0.65;
        const id = 'm_' + Date.now();
        appData.meters.push({ id, settings: { title, monthLabel: 'الشهر الحالي', startMeter: start, kwhPrice: rate, fixedFee: 6.00, budgetUsd: 100, exchangeRate: 89500 }, readings: [], archive: [] });
        appData.activeId = id;
        saveAppData(); renderApp();
        showToast(`تمت إضافة "${title}"`, 'success');
      }
    });
  });

  document.getElementById('deleteMeterBtn').addEventListener('click', () => {
    if (appData.meters.length <= 1) return;
    const cur = activeMeter();
    openModal({
      title: 'حذف الاشتراك', bodyHtml: `هل تريد حذف "${esc(cur.settings.title)}" وسجله؟`, confirmLabel: 'حذف', confirmClass: 'bg-rose-600 hover:bg-rose-700',
      onConfirm: () => {
        appData.meters = appData.meters.filter(x => x.id !== cur.id);
        appData.activeId = appData.meters[0].id;
        saveAppData(); renderApp();
      }
    });
  });

  document.getElementById('receiptPhotoInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const lbl = document.getElementById('receiptScanText');
    lbl.textContent = '⏳ جاري قراءة الوصل...';
    try {
      const data = await scanPhotoWithAI(file, 'receipt');
      if (data && Number.isFinite(data.currentMeter)) {
        if (data.title) document.getElementById('onbName').value = data.title;
        document.getElementById('onbStart').value = data.currentMeter;
        if (Number.isFinite(data.fixedFee)) document.getElementById('onbFee').value = data.fixedFee;
        if (Number.isFinite(data.kwhPrice) && data.kwhPrice > 0) document.getElementById('onbRate').value = data.kwhPrice;
        showToast('تم قراءة الوصل تلقائياً!', 'success');
      }
    } catch (err) { showToast('تعذّرت قراءة الصورة، أدخل الأرقام يدوياً', 'error'); }
    lbl.textContent = '📷 صوّر آخر وصل اشتراك (تعبئة تلقائية)';
    e.target.value = '';
  });

  document.getElementById('meterPhotoInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const lbl = document.getElementById('meterScanText');
    lbl.textContent = '⏳ جاري القراءة...';
    try {
      const data = await scanPhotoWithAI(file, 'meter');
      if (data && Number.isFinite(data.meter)) {
        openEntryModal(data.meter);
        showToast(`تم قراءة العداد: ${data.meter}`, 'success');
      } else if (data) {
        openEntryModal();
        showToast('الرقم غير واضح بالصورة، اكتبه يدوياً', 'error');
      }
    } catch (err) { openEntryModal(); showToast('تعذّرت قراءة الصورة', 'error'); }
    lbl.textContent = 'صوّر العداد';
    e.target.value = '';
  });

  document.getElementById('openEntryModalBtn').addEventListener('click', () => openEntryModal());
  document.getElementById('closeEntryModalBtn').addEventListener('click', closeEntryModal);
  document.getElementById('entryModal').addEventListener('click', (e) => { if (e.target.id === 'entryModal') closeEntryModal(); });

  document.getElementById('toggleRateHelperBtn').addEventListener('click', () => document.getElementById('rateHelperBox').classList.toggle('hidden'));
  document.getElementById('calcRateBtn').addEventListener('click', () => {
    const bill = parseFloat(document.getElementById('helpBill').value);
    const kwh = parseFloat(document.getElementById('helpKwh').value);
    const fee = parseFloat(document.getElementById('onbFee').value) || 0;
    if (!bill || !kwh || kwh <= 0) { showToast('أدخل قيمة الفاتورة والاستهلاك أولاً', 'error'); return; }
    const rate = Math.max(0, (bill - fee) / kwh);
    document.getElementById('onbRate').value = rate.toFixed(3);
    document.getElementById('rateHelperBox').classList.add('hidden');
    showToast(`سعر الكيلو عندك هو ${fmtUsd(rate)}`, 'success');
  });

  document.getElementById('setupForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = 'm_' + Date.now();
    appData = {
      activeId: id,
      meters: [{
        id,
        settings: {
          title: document.getElementById('onbName').value.trim() || 'اشتراك البيت',
          monthLabel: 'الشهر الحالي',
          startMeter: parseFloat(document.getElementById('onbStart').value) || 0,
          kwhPrice: parseFloat(document.getElementById('onbRate').value) || 0.65,
          fixedFee: parseFloat(document.getElementById('onbFee').value) || 0,
          budgetUsd: parseFloat(document.getElementById('onbBudget').value) || 100,
          exchangeRate: 89500
        },
        readings: [],
        archive: []
      }]
    };
    saveAppData();
    document.getElementById('setupView').classList.add('hidden');
    document.getElementById('mainApp').classList.remove('hidden');
    renderApp();
  });

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const t = btn.getAttribute('data-tab');
      document.querySelectorAll('.tab-btn').forEach(b => { b.classList.remove('tab-active'); b.classList.add('tab-inactive'); });
      btn.classList.remove('tab-inactive'); btn.classList.add('tab-active');
      ['daily', 'settings', 'archive'].forEach(k => document.getElementById('tab-' + k).classList.toggle('hidden', k !== t));
    });
  });

  document.getElementById('readingInput').addEventListener('input', updateLivePreview);

  document.getElementById('readingForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const m = activeMeter(), sum = compute(m);
    const val = parseFloat(document.getElementById('readingInput').value);
    if (!Number.isFinite(val) || val < sum.latestMeter) { showToast(`أدخل رقماً يساوي أو أكبر من ${fmtNum(sum.latestMeter)}`, 'error'); return; }
    m.readings.push({ id: 'r_' + Date.now(), date: document.getElementById('dateInput').value || todayISO(), meter: val, note: document.getElementById('noteInput').value.trim() });
    saveAppData(); closeEntryModal(); renderApp();
    showToast('تم حفظ القراءة وتحديث المجموع', 'success');
  });

  document.getElementById('readingsBody').addEventListener('click', (e) => {
    const b = e.target.closest('.del-btn');
    if (!b) return;
    const id = b.getAttribute('data-del');
    openModal({
      title: 'حذف القراءة', bodyHtml: 'هل تريد حذف هذه القراءة؟', confirmLabel: 'حذف', confirmClass: 'bg-rose-600 hover:bg-rose-700',
      onConfirm: () => { const m = activeMeter(); m.readings = m.readings.filter(r => r.id !== id); saveAppData(); renderApp(); }
    });
  });

  document.getElementById('clearReadingsBtn').addEventListener('click', () => {
    openModal({
      title: 'مسح سجل الشهر', bodyHtml: 'سيتم مسح قراءات الشهر الحالي لهذا الاشتراك.', confirmLabel: 'مسح', confirmClass: 'bg-rose-600 hover:bg-rose-700',
      onConfirm: () => { activeMeter().readings = []; saveAppData(); renderApp(); }
    });
  });

  document.getElementById('quickEditStartBtn').addEventListener('click', () => {
    const m = activeMeter();
    openModal({
      title: 'تعديل العداد السابق الثابت',
      bodyHtml: `<input id="mStart" type="number" step="0.1" value="${m.settings.startMeter}" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-lg font-extrabold num" />`,
      onConfirm: () => { const v = parseFloat(document.getElementById('mStart').value); if (Number.isFinite(v)) { m.settings.startMeter = v; saveAppData(); renderApp(); } }
    });
  });

  document.getElementById('editBudgetBtn').addEventListener('click', () => {
    const m = activeMeter();
    openModal({
      title: 'تحديد سقف الميزانية الشهرية ($)',
      bodyHtml: `<input id="mBudget" type="number" step="1" min="0" value="${m.settings.budgetUsd || 100}" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-lg font-extrabold num" />`,
      onConfirm: () => { m.settings.budgetUsd = parseFloat(document.getElementById('mBudget').value) || 0; saveAppData(); renderApp(); }
    });
  });

  document.getElementById('settingsForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const m = activeMeter();
    m.settings.title = document.getElementById('setTitle').value.trim();
    m.settings.monthLabel = document.getElementById('setMonth').value.trim();
    m.settings.startMeter = parseFloat(document.getElementById('setStart').value) || 0;
    m.settings.kwhPrice = parseFloat(document.getElementById('setRate').value) || 0;
    m.settings.fixedFee = parseFloat(document.getElementById('setFee').value) || 0;
    m.settings.budgetUsd = parseFloat(document.getElementById('setBudget').value) || 0;
    m.settings.exchangeRate = parseFloat(document.getElementById('setLbp').value) || 89500;
    saveAppData(); renderApp(); showToast('تم حفظ التعديلات', 'success');
  });

  document.getElementById('newMonthBtn').addEventListener('click', () => {
    const m = activeMeter(), sum = compute(m);
    openModal({
      title: 'إقفال الشهر وبدء شهر جديد',
      bodyHtml: `<p class="mb-2">العداد السابق للشهر الجديد: <b class="num">${fmtNum(sum.latestMeter)}</b></p><input id="mMonth" type="text" value="الشهر القادم" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-bold" />`,
      onConfirm: () => {
        if (sum.rows.length) m.archive.unshift({ monthLabel: m.settings.monthLabel, startMeter: m.settings.startMeter, endMeter: sum.latestMeter, totalKwh: sum.totalKwh, totalUsd: sum.totalUsd });
        m.settings.startMeter = sum.latestMeter;
        m.settings.monthLabel = document.getElementById('mMonth').value.trim() || 'شهر جديد';
        m.readings = [];
        saveAppData(); renderApp(); showToast('تم بدء شهر جديد', 'success');
      }
    });
  });

  document.getElementById('shareFamilyBtn').addEventListener('click', () => {
    const m = activeMeter();
    const compact = { settings: m.settings, readings: m.readings.slice(-15) };
    copyText(window.location.origin + window.location.pathname + '?share=' + encodeB64(JSON.stringify(compact)), 'تم نسخ رابط العيلة — ابعته على واتساب!');
  });

  document.getElementById('copySummaryBtn').addEventListener('click', () => {
    const m = activeMeter(), s = m.settings, sum = compute(m);
    copyText(`⚡ *${s.title}*\n• السابق: ${fmtNum(s.startMeter)} | الحالي: ${fmtNum(sum.latestMeter)}\n• الاستهلاك: ${fmtNum(sum.totalKwh)} ك.واط\n💰 *المجموع حتى الآن: ${fmtUsd(sum.totalUsd)}* (${fmtLbp(sum.totalUsd, s.exchangeRate)})`, 'تم نسخ الملخص');
  });

  document.getElementById('exportJsonBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(appData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `kahraba-backup-${todayISO()}.json`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
    showToast('تم تنزيل النسخة الاحتياطية', 'success');
  });

  document.getElementById('importJsonInput').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const p = JSON.parse(r.result);
        if (!p || !Array.isArray(p.meters)) throw new Error();
        appData = p; saveAppData(); renderApp();
        showToast('تمت استعادة البيانات بنجاح', 'success');
      } catch (err) { showToast('ملف النسخة الاحتياطية غير صالح', 'error'); }
      e.target.value = '';
    };
    r.readAsText(f);
  });

  document.getElementById('modalCloseBtn').addEventListener('click', closeModal);
  document.getElementById('modalCancelBtn').addEventListener('click', closeModal);
  document.getElementById('modalConfirmBtn').addEventListener('click', () => { const cb = modalCb; closeModal(); if (cb) cb(); });

  appData = loadAppData();
  if (appData && appData.meters.length) {
    document.getElementById('mainApp').classList.remove('hidden');
    renderApp();
  } else {
    document.getElementById('setupView').classList.remove('hidden');
    if (window.lucide) window.lucide.createIcons();
  }
})();
