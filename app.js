(function () {
  const API_URL = 'https://kahrabakv.abdullahjaber1452003.workers.dev';
  const GOOGLE_CLIENT_ID = ''; // ضع هنا Google OAuth Client ID عند تفعيل تسجيل الدخول بجوجل
  const MINISTRY_REF_RATE = 0.58;

  const STORAGE_KEY = 'lb_kahraba_app_v3';
  const AUTH_KEY = 'lb_kahraba_auth_v1';
  const THEME_KEY = 'lb_kahraba_theme';

  let appData = null;
  let authSession = null;
  let chart = null;
  let archChart = null;
  let modalCb = null;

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

  try { if (localStorage.getItem(THEME_KEY) === 'dark') document.documentElement.classList.add('dark'); } catch (e) {}

  function loadAuth() { try { const r = localStorage.getItem(AUTH_KEY); return r ? JSON.parse(r) : null; } catch (e) { return null; } }
  function saveAuth(s) { authSession = s; try { if (s) localStorage.setItem(AUTH_KEY, JSON.stringify(s)); else localStorage.removeItem(AUTH_KEY); } catch (e) {} }
  function loadAppData() { try { const raw = localStorage.getItem(STORAGE_KEY); if (raw) { const p = JSON.parse(raw); if (p && Array.isArray(p.meters) && p.meters.length) return p; } } catch (e) {} return null; }
  function saveLocalOnly() { try { if (appData) localStorage.setItem(STORAGE_KEY, JSON.stringify(appData)); } catch (e) {} }
  function setCloudBadge(txt) { const el = document.getElementById('cloudBadge'); if (el) el.textContent = txt; }
  let pendingInvite = null;
  try { pendingInvite = sessionStorage.getItem('kahraba_pending_invite') || null; } catch (e) {}
  function setPendingInvite(code) {
    pendingInvite = code || null;
    try { if (pendingInvite) sessionStorage.setItem('kahraba_pending_invite', pendingInvite); else sessionStorage.removeItem('kahraba_pending_invite'); } catch (e) {}
  }
  function applyRemoteConfig(cfg) {
    if (!cfg) return;
    const ad = document.getElementById('adSlotBanner');
    if (ad) {
      ad.classList.toggle('hidden', !cfg.showAdBanner);
      const t = document.getElementById('adSlotText');
      if (t && cfg.adText) t.textContent = cfg.adText;
      const l = document.getElementById('adSlotLink');
      if (l && cfg.adWhatsapp) l.href = cfg.adWhatsapp;
    }
    const sol = document.getElementById('solarInsightBox');
    if (sol) sol.classList.toggle('hidden', cfg.showSolarInsight === false);
    const ann = document.getElementById('globalAnnouncement');
    if (ann) {
      const isLive = new URLSearchParams(location.search).has('live');
      if (isLive) { ann.classList.add('hidden'); ann.innerHTML = ''; return; }
      const escH = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
      const whish = String(cfg.whishNumber || '79117048');
      const waNum = String(cfg.supportWhatsapp || '96179117048').replace(/\D/g, '') || '96179117048';
      const price = Number.isFinite(Number(cfg.pricePerMeterYear)) ? Number(cfg.pricePerMeterYear) : 1;
      const tDays = Math.max(1, Number(cfg.trialDays) || 30);
      const payNote = cfg.paymentNote ? `<div class="text-[11px] opacity-85">${escH(cfg.paymentNote)}</div>` : '';
      let htmlParts = [];
      if (cfg.announcement) {
        htmlParts.push(`<div class="font-bold leading-relaxed">${escH(cfg.announcement)}</div>`);
      }
      if (!cfg.isPro && Array.isArray(cfg.meterBilling) && cfg.meterBilling.length && price > 0) {
        const due = cfg.meterBilling.filter(m => m.expired);
        const trials = cfg.meterBilling.filter(m => !m.expired && !m.paid).sort((a, b) => a.daysLeft - b.daysLeft);
        if (due.length > 0) {
          const totalDue = Math.round(due.reduce((s, m) => s + (Number(m.priceUsd) || price), 0) * 100) / 100;
          const names = due.map(m => m.title).join('، ');
          const waMsg = `مرحباً ⚡ أرسلت مبلغ *$${totalDue}* عبر Whish Money (${whish}) لتجديد عداد: ${names}${cfg.userPhone ? ' | رقمي: ' + cfg.userPhone : ''}`;
          htmlParts.push(`<div class="rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 p-3 text-rose-900 dark:text-rose-100 space-y-2">
            <div class="font-black text-xs">⚠️ انتهت المهلة المجانية لـ ${due.length} عداد (${escH(names)}) — المستحق: <span class="num">$${totalDue}</span> لسنة كاملة</div>
            ${payNote}
            <div class="flex flex-wrap items-center gap-2 pt-0.5">
              <button type="button" onclick="navigator.clipboard&&navigator.clipboard.writeText('${escH(whish)}');this.textContent='تم نسخ الرقم ✓'" class="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200 text-[11px] font-black num">نسخ Whish: ${escH(whish)}</button>
              <a href="https://wa.me/${escH(waNum)}?text=${encodeURIComponent(waMsg)}" target="_blank" rel="noopener" class="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-[11px] font-black">إرسال الإيصال واتساب 📲</a>
            </div>
          </div>`);
        } else if (trials.length > 0) {
          const t = trials[0];
          const pct = Math.max(4, Math.min(100, Math.round((t.daysLeft / tDays) * 100)));
          htmlParts.push(`<div class="rounded-2xl bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 p-3 text-amber-950 dark:text-amber-100 space-y-1.5">
            <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
              <span>⏳ عداد "${escH(t.title)}" ضمن المهلة المجانية (بقي <b class="num">${t.daysLeft}</b> يوم)</span>
              <span class="num font-black">$${price} / سنة عبر Whish: ${escH(whish)}</span>
            </div>
            <div class="h-1.5 rounded-full bg-amber-200/70 dark:bg-amber-900/50 overflow-hidden"><div class="h-full bg-amber-500 rounded-full" style="width:${pct}%"></div></div>
          </div>`);
        }
      }
      if (htmlParts.length) {
        ann.className = 'space-y-2 text-xs';
        ann.innerHTML = htmlParts.join('');
        ann.classList.remove('hidden');
      } else {
        ann.innerHTML = '';
        ann.classList.add('hidden');
      }
    }
  }
  async function loadRemoteConfig() {
    try {
      const headers = authSession && authSession.token ? { Authorization: `Bearer ${authSession.token}` } : {};
      const res = await fetch(`${API_URL}/api/config`, { headers });
      const json = await res.json();
      if (json && json.ok && json.config) applyRemoteConfig(json.config);
    } catch (e) {}
  }

  async function syncToCloud() {
    saveLocalOnly();
    if (!authSession || !authSession.token || !appData) { setCloudBadge('حفظ محلي'); return; }
    setCloudBadge('جاري الحفظ...');
    try {
      const res = await fetch(`${API_URL}/api/data`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authSession.token}` },
        body: JSON.stringify({ data: appData })
      });
      const sj = await res.json().catch(() => ({}));
      if (sj && sj.config) applyRemoteConfig(sj.config);
      if (res.status === 403 && sj && sj.error) { showToast(sj.error, 'error'); setCloudBadge('الحساب موقوف / منتهي'); }
      else setCloudBadge(res.ok ? 'محفوظ بالسحابة ✓' : 'تعذّر الحفظ');
    } catch (e) { setCloudBadge('حفظ مؤقت بالجهاز'); }
  }

  async function pullFromCloud() {
    if (!authSession || !authSession.token) return;
    setCloudBadge('جاري التحديث...');
    try {
      const res = await fetch(`${API_URL}/api/data`, { headers: { Authorization: `Bearer ${authSession.token}` } });
      if (res.status === 401) { saveAuth(null); setCloudBadge('حفظ محلي'); return; }
      const json = await res.json();
      if (json.ok && json.config) applyRemoteConfig(json.config);
      if (json.blocked) showToast(json.blocked, 'error');
      if (json.ok && json.shareId) { authSession.shareId = json.shareId; saveAuth(authSession); }
      if (json.ok && json.data && Array.isArray(json.data.meters) && json.data.meters.length) {
        appData = json.data; saveLocalOnly(); renderApp();
      }
      setCloudBadge('محفوظ بالسحابة ✓');
    } catch (e) { setCloudBadge('حفظ محلي'); }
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
  const rawDaysDiff = (isoA, isoB) => { if (!isoA || !isoB) return 1; const [ya, ma, da] = isoA.split('-').map(Number); const [yb, mb, db] = isoB.split('-').map(Number); return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86400000); };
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

  function openModal({ title, bodyHtml, confirmLabel = 'تأكيد', confirmClass = 'bg-blue-700 hover:bg-blue-800', hideCancel = false, onConfirm }) {
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').innerHTML = bodyHtml;
    const b = document.getElementById('modalConfirmBtn');
    const c = document.getElementById('modalCancelBtn');
    if (c) c.classList.toggle('hidden', !!hideCancel);
    b.textContent = confirmLabel;
    b.className = `px-4 py-2.5 rounded-xl text-sm font-bold text-white ${confirmClass}`;
    modalCb = onConfirm;
    document.getElementById('modalBackdrop').classList.remove('hidden');
    document.getElementById('modalBackdrop').classList.add('flex');
  }
  function closeModal() {
    document.getElementById('modalBackdrop').classList.add('hidden');
    document.getElementById('modalBackdrop').classList.remove('flex');
    modalCb = null;
  }

  function showScreen(name) {
    ['authView', 'setupView', 'mainApp', 'sharedView'].forEach(id => {
      document.getElementById(id).classList.toggle('hidden', id !== name + 'View' && id !== name);
    });
    if (window.lucide) window.lucide.createIcons();
  }

  function openEntryModal(prefillVal = '') {
    const m = activeMeter(), sum = compute(m);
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
          const maxDim = 720;
          let w = img.width, h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w > h) { h = Math.round(h * maxDim / w); w = maxDim; }
            else { w = Math.round(w * maxDim / h); h = maxDim; }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.70).split(',')[1]);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function scanPhotoWithAI(file, mode) {
    const base64 = await compressImage(file);
    const scanHeaders = { 'Content-Type': 'application/json' };
    if (authSession && authSession.token) scanHeaders.Authorization = `Bearer ${authSession.token}`;
    const res = await fetch(`${API_URL}/api/scan`, {
      method: 'POST',
      headers: scanHeaders,
      body: JSON.stringify({ base64, mimeType: 'image/jpeg', mode })
    });
    const data = await res.json();
    if (data && data.error) { showToast(String(data.error), 'error'); return null; }
    return data;
  }

  function compute(meterObj) {
    const s = meterObj.settings;
    const rate = Number(s.kwhPrice) || 0;
    const startM = Number(s.startMeter) || 0;
    const fee = Number(s.fixedFee) || 0;
    const sorted = [...(meterObj.readings || [])].sort((a, b) => a.date !== b.date ? a.date.localeCompare(b.date) : a.meter - b.meter);
    const rows = [];
    let prev = startM;
    let prevDate = null;
    for (const r of sorted) {
      const diffKwh = Math.max(0, Number((r.meter - prev).toFixed(2)));
      const rawGap = prevDate ? rawDaysDiff(prevDate, r.date) : 1;
      const isSameDay = !!prevDate && rawGap === 0;
      const daysSpan = isSameDay ? 1 : Math.max(1, rawGap);
      const dailyKwh = Number((diffKwh / daysSpan).toFixed(2));
      const dailyUsd = dailyKwh * rate;
      const diffUsd = diffKwh * rate;
      const cumKwh = Math.max(0, Number((r.meter - startM).toFixed(2)));
      const cumBillUsd = cumKwh * rate + fee;
      rows.push({ ...r, diffKwh, diffUsd, daysSpan, isSameDay, dailyKwh, dailyUsd, cumKwh, cumBillUsd });
      prev = r.meter;
      prevDate = r.date;
    }
    const latestRow = rows.length ? rows[rows.length - 1] : null;
    const latestMeter = latestRow ? latestRow.meter : startM;
    const totalKwh = Math.max(0, Number((latestMeter - startM).toFixed(2)));
    const kwhUsd = totalKwh * rate;
    const totalUsd = kwhUsd + fee;
    const totalDays = rows.length ? Math.max(1, rawDaysDiff(rows[0].date, latestRow.date) + 1) : 0;
    const avgKwh = totalDays > 0 ? totalKwh / totalDays : 0;
    const avgUsd = avgKwh * rate;
    return { rows, latestRow, latestMeter, totalKwh, totalDays, kwhUsd, totalUsd, avgKwh, avgUsd, fKwh: avgKwh * 30, fUsd: avgKwh * 30 * rate + fee };
  }

  function renderSharedMeter(meterObj) {
    // If there is an unpaid closed month, keep showing it to Dad until marked paid!
    const unpaidList = (meterObj.archive || []).filter(a => a.paid === false);
    const unpaid = unpaidList.length ? unpaidList[unpaidList.length - 1] : null; // oldest unpaid first
    const unpaidBanner = document.getElementById('shUnpaidBanner');
    const statusLabel = document.getElementById('shStatusLabel');
    const logBox = document.getElementById('shLogBox');

    if (unpaid) {
      unpaidBanner.classList.remove('hidden');
      unpaidBanner.textContent = `فاتورة شهر «${unpaid.monthLabel}» — بانتظار الدفع`;
      statusLabel.textContent = `المستحق للدفع عن ${unpaid.monthLabel}`;
      document.getElementById('shTitle').textContent = `${meterObj.settings.title} • ${unpaid.monthLabel}`;
      document.getElementById('shTotalUsd').textContent = fmtUsd(unpaid.totalUsd);
      document.getElementById('shTotalLbp').textContent = fmtLbp(unpaid.totalUsd, meterObj.settings.exchangeRate);
      document.getElementById('shStart').textContent = fmtNum(unpaid.startMeter);
      document.getElementById('shLatest').textContent = fmtNum(unpaid.endMeter);
      document.getElementById('shKwh').textContent = `${fmtNum(unpaid.totalKwh)} ك.و`;
      logBox.classList.add('hidden');
      return;
    }

    unpaidBanner.classList.add('hidden');
    logBox.classList.remove('hidden');
    statusLabel.textContent = 'المجموع عليك حتى اليوم';
    const sum = compute(meterObj);
    document.getElementById('shTitle').textContent = `${meterObj.settings.title} • ${meterObj.settings.monthLabel}`;
    document.getElementById('shTotalUsd').textContent = fmtUsd(sum.totalUsd);
    document.getElementById('shTotalLbp').textContent = fmtLbp(sum.totalUsd, meterObj.settings.exchangeRate);
    document.getElementById('shStart').textContent = fmtNum(meterObj.settings.startMeter);
    document.getElementById('shLatest').textContent = fmtNum(sum.latestMeter);
    document.getElementById('shKwh').textContent = `${fmtNum(sum.totalKwh)} ك.و`;
    document.getElementById('shReadingsList').innerHTML = sum.rows.length
      ? [...sum.rows].reverse().slice(0, 10).map(r => `
          <div class="py-3 flex items-center justify-between">
            <div><div class="font-bold num">${fmtDate(r.date)}</div><div class="text-xs text-slate-500">عداد: <b class="num">${fmtNum(r.meter)}</b> • ${r.daysSpan > 1 ? `خلال ${r.daysSpan} أيام: <b class="num">+${fmtNum(r.diffKwh)} ك.و</b> (<span class="num">${fmtNum(r.dailyKwh)}</span>/يوم)` : `اليوم: <b class="num">+${fmtNum(r.diffKwh)} ك.و</b>`}</div></div>
            <div class="font-extrabold text-blue-800 dark:text-sky-400 text-base num">${fmtUsd(r.cumBillUsd)}</div>
          </div>`).join('')
      : '<p class="py-4 text-center text-slate-500">لا توجد قراءات بعد.</p>';
  }

  // Handle Shared / Live Family Links (No login required!)
  const params = new URLSearchParams(window.location.search);
  const liveId = params.get('live');
  const shareParam = params.get('share');

  if (liveId) {
    showScreen('shared');
    const refBtn = document.getElementById('shRefreshBtn');
    refBtn.classList.remove('hidden');
    async function loadLive() {
      document.getElementById('shBadge').textContent = 'جاري التحديث...';
      try {
        const r = await fetch(`${API_URL}/api/live?id=${encodeURIComponent(liveId)}&_t=${Date.now()}`);
        const d = await r.json();
        if (d.ok && d.meter) {
          renderSharedMeter(d.meter);
          document.getElementById('shBadge').textContent = 'محدّث تلقائياً ✓';
        }
      } catch (e) { document.getElementById('shBadge').textContent = 'تعذّر التحديث'; }
    }
    refBtn.addEventListener('click', loadLive);
    document.getElementById('openOwnTrackerBtn').addEventListener('click', () => { window.location.href = window.location.origin + window.location.pathname; });
    loadLive();
    return;
  }

  if (shareParam) {
    try {
      showScreen('shared');
      renderSharedMeter(JSON.parse(decodeB64(shareParam)));
      document.getElementById('openOwnTrackerBtn').addEventListener('click', () => { window.location.href = window.location.origin + window.location.pathname; });
      return;
    } catch (e) {}
  }

  function updateLivePreview() {
    const m = activeMeter(); if (!m) return;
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
    const entryDate = document.getElementById('dateInput').value || todayISO();
    const gap = sum.latestRow ? Math.max(1, rawDaysDiff(sum.latestRow.date, entryDate)) : 1;
    const dk = Number((v - sum.latestMeter).toFixed(2)), perDay = Number((dk / gap).toFixed(2));
    const tk = Number((v - s.startMeter).toFixed(2)), tu = tk * s.kwhPrice + s.fixedFee;
    p.className = 'p-3 rounded-xl border text-xs bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 flex flex-wrap justify-between gap-2';
    p.innerHTML = gap > 1
      ? `<span>خلال <b>${gap} أيام</b>: <b class="num">+${fmtNum(dk)} ك.و</b> • المعدل: <b class="num">${fmtNum(perDay)} ك.و/يوم (${fmtUsd(perDay * s.kwhPrice)})</b></span><span>المجموع: <b class="num">${fmtUsd(tu)}</b></span>`
      : `<span>اليوم: <b class="num">+${fmtNum(dk)} ك.و (${fmtUsd(dk * s.kwhPrice)})</b></span><span>المجموع: <b class="num">${fmtUsd(tu)}</b></span>`;
  }

  function renderApp() {
    const m = activeMeter(); if (!m) return;
    const s = m.settings, sum = compute(m);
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

    // Unpaid Banner
    const unpaid = (m.archive || []).find(a => a.paid === false);
    const uBanner = document.getElementById('unpaidBanner');
    if (unpaid) {
      uBanner.classList.remove('hidden');
      document.getElementById('unpaidBannerTitle').textContent = `فاتورة «${unpaid.monthLabel}» (${fmtUsd(unpaid.totalUsd)}) بانتظار الدفع`;
    } else {
      uBanner.classList.add('hidden');
    }

    // Month-to-Month Comparison Pill (compare latest archived month vs current or previous archived)
    const cmpPill = document.getElementById('monthComparePill');
    const archList = m.archive || [];
    if (archList.length >= 1) {
      const prevM = archList[0];
      const baseUsd = sum.rows.length ? sum.totalUsd : (archList[1] ? archList[1].totalUsd : null);
      const compareTarget = sum.rows.length ? prevM : (archList[1] || null);
      const currentVal = sum.rows.length ? sum.totalUsd : prevM.totalUsd;
      const currentName = sum.rows.length ? s.monthLabel : prevM.monthLabel;
      if (compareTarget && compareTarget.totalUsd > 0) {
        const diff = currentVal - compareTarget.totalUsd;
        const pct = Math.round((diff / compareTarget.totalUsd) * 100);
        cmpPill.classList.remove('hidden');
        if (diff <= 0) {
          cmpPill.innerHTML = `<span class="font-bold text-emerald-700 dark:text-emerald-400">📉 تحسّن (${esc(currentName)} مقارنة بـ ${esc(compareTarget.monthLabel)}): وفّرت <b class="num">${fmtUsd(Math.abs(diff))} (${Math.abs(pct)}%)</b></span>`;
        } else {
          cmpPill.innerHTML = `<span class="font-bold text-rose-700 dark:text-rose-400">📈 زيادة (${esc(currentName)} مقارنة بـ ${esc(compareTarget.monthLabel)}): <b class="num">+${fmtUsd(diff)} (+${pct}%)</b></span>`;
        }
      } else { cmpPill.classList.add('hidden'); }
    } else { cmpPill.classList.add('hidden'); }

    // Budget bar + Circular Ring Gauge + Daily Budget Pace
    const budget = Number(s.budgetUsd) || 0, bBar = document.getElementById('budgetBar'), bTxt = document.getElementById('budgetStatusText');
    const ringEl = document.getElementById('budgetRingCircle'), ringPct = document.getElementById('budgetRingPct');
    const alwKwh = document.getElementById('bentoAllowedKwh'), alwSub = document.getElementById('bentoAllowedSub'), alwBar = document.getElementById('bentoAllowedBar');
    if (budget > 0) {
      const pct = Math.min(100, Math.round((sum.totalUsd / budget) * 100)), rem = budget - sum.totalUsd;
      bBar.style.width = pct + '%';
      if (ringEl && ringPct) {
        ringPct.textContent = pct + '%';
        ringEl.setAttribute('stroke-dashoffset', (207.35 - (207.35 * pct / 100)).toFixed(2));
        ringEl.setAttribute('stroke', pct >= 100 ? '#fb7185' : pct >= 75 ? '#fcd34d' : '#34d399');
      }
      if (pct >= 100) { bBar.className = 'h-full rounded-full bg-rose-400'; bTxt.innerHTML = `⚠️ تجاوزت السقف (<span class="num">${fmtUsd(budget)}</span>) بـ <span class="num">${fmtUsd(Math.abs(rem))}</span>`; }
      else if (pct >= 75) { bBar.className = 'h-full rounded-full bg-amber-300'; bTxt.innerHTML = `وصلت <span class="num">${pct}%</span> • بقي <span class="num">${fmtUsd(rem)}</span>`; }
      else { bBar.className = 'h-full rounded-full bg-emerald-400'; bTxt.innerHTML = `بقي <span class="num">${fmtUsd(rem)}</span> على سقفك (<span class="num">${fmtUsd(budget)}</span>)`; }
      if (alwKwh && alwSub && alwBar) {
        const now = new Date(), dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
        const remDays = Math.max(1, dim - now.getDate() + 1);
        const rate = Number(s.kwhPrice) || 0.65;
        if (rem <= 0) {
          alwKwh.textContent = '0 ك.و'; alwKwh.className = 'text-lg sm:text-xl font-black text-rose-600 dark:text-rose-400 num';
          alwSub.textContent = 'تجاوزت السقف الشهري'; alwBar.style.width = '100%'; alwBar.className = 'h-full rounded-full bg-rose-500';
        } else {
          const dailyAllowed = rem / remDays / rate;
          alwKwh.textContent = `${dailyAllowed.toFixed(1)} ك.و`; alwKwh.className = 'text-lg sm:text-xl font-black text-emerald-700 dark:text-emerald-400 num';
          alwSub.textContent = `لـ ${remDays} يوم متبقي بالشهر`;
          const pacePct = sum.avgKwh > 0 ? Math.min(100, Math.round((sum.avgKwh / Math.max(0.1, dailyAllowed)) * 100)) : 50;
          alwBar.style.width = pacePct + '%'; alwBar.className = `h-full rounded-full ${pacePct > 100 ? 'bg-amber-400' : 'bg-emerald-500'}`;
        }
      }
    } else { bTxt.textContent = 'لم تحدد سقفاً شهرياً'; bBar.style.width = '0%'; if (ringPct) ringPct.textContent = '—'; }

    // Smart Spike Alert (>= 30% above average)
    const alertEl = document.getElementById('smartAlertBanner'), alertTxt = document.getElementById('smartAlertText');
    if (alertEl && alertTxt) {
      if (sum.rows.length >= 3 && sum.latestRow && sum.avgKwh > 0 && sum.latestRow.dailyKwh > sum.avgKwh * 1.3) {
        const spikePct = Math.round(((sum.latestRow.dailyKwh - sum.avgKwh) / sum.avgKwh) * 100);
        alertEl.classList.remove('hidden');
        alertTxt.innerHTML = `تنبيه ارتفاع: معدل آخر قراءة (<b class="num">${fmtNum(sum.latestRow.dailyKwh)} ك.و/يوم</b>${sum.latestRow.daysSpan > 1 ? ` موزّعاً على ${sum.latestRow.daysSpan} أيام` : ''}) أعلى من معدلك بـ <b class="num">${spikePct}%</b> — راجع السخان أو التدفئة.`;
      } else { alertEl.classList.add('hidden'); }
    }

    // Solar Annual Savings Insight
    const solarTxt = document.getElementById('solarInsightText');
    if (solarTxt && sum.fUsd > 0) {
      const yearly = Math.round(sum.fUsd * 12), saveYr = Math.round(yearly * 0.6);
      solarTxt.innerHTML = `بهذا المعدل تدفع تقريباً <b class="num">$${yearly.toLocaleString('en-US')}</b> سنوياً للاشتراك — منظومة طاقة شمسية صغيرة توفر لك نحو <b class="num text-emerald-700 dark:text-emerald-400">$${saveYr.toLocaleString('en-US')}</b> بالسنة.`;
    }

    const diffPct = Math.round(((Number(s.kwhPrice) - MINISTRY_REF_RATE) / MINISTRY_REF_RATE) * 100);
    document.getElementById('ministryText').innerHTML = diffPct <= 5
      ? `تسعيرة اشتراكك قريبة من المرجعية (<span class="num">$${MINISTRY_REF_RATE}</span>) ✓`
      : `تسعيرتك أعلى بـ <span class="text-rose-600 dark:text-rose-400 num font-extrabold">${diffPct}%</span> من المرجعية (<span class="num">$${MINISTRY_REF_RATE}</span>)`;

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
        <td class="py-3 px-2.5 sm:px-3"><div class="font-bold num">${fmtDate(r.date)}</div>${r.note ? `<div class="text-[11px] text-slate-400">${esc(r.note)}</div>` : ''}</td>
        <td class="py-3 px-2 sm:px-3 font-extrabold num">${fmtNum(r.meter)}</td>
        <td class="py-3 px-2 sm:px-3"><span class="px-2 py-0.5 rounded-lg text-xs font-bold bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 num">+${fmtNum(r.diffKwh)} ك.و</span>${r.daysSpan > 1 ? `<div class="text-[10px] font-bold text-slate-500 mt-0.5 num">÷ ${r.daysSpan} أيام = ${fmtNum(r.dailyKwh)}/يوم</div>` : ''}</td>
        <td class="py-3 px-2 sm:px-3 hidden sm:table-cell font-bold num">${fmtUsd(r.diffUsd)}${r.daysSpan > 1 ? `<div class="text-[10px] text-slate-400">${fmtUsd(r.dailyUsd)}/يوم</div>` : ''}</td>
        <td class="py-3 px-2 sm:px-3 font-extrabold text-blue-800 dark:text-sky-400 num">${fmtUsd(r.cumBillUsd)}</td>
        <td class="py-3 px-2 text-center"><button type="button" data-del="${r.id}" class="del-btn p-1.5 rounded-lg text-slate-400 hover:text-rose-600"><i data-lucide="trash-2" class="w-4 h-4"></i></button></td>
      </tr>`).join('');

    // Today's Logged Appliances Summary
    const appCard = document.getElementById('applianceSummaryCard'), appTot = document.getElementById('applianceTodayTotal'), appListEl = document.getElementById('applianceTodayList');
    if (appCard && appTot && appListEl) {
      const todayLogs = (m.applianceLogs || []).filter(x => x.date === todayISO());
      if (todayLogs.length) {
        appCard.classList.remove('hidden');
        const totKwh = todayLogs.reduce((acc, x) => acc + (Number(x.kwh) || 0), 0);
        const totUsd = totKwh * (Number(s.kwhPrice) || 0);
        const todayRead = (sum.latestRow && sum.latestRow.date === todayISO()) ? sum.latestRow.dailyKwh : 0;
        const shareTxt = todayRead > 0 ? ` • ${Math.min(100, Math.round((totKwh / todayRead) * 100))}% من صرف اليوم` : '';
        appTot.textContent = `${totKwh.toFixed(1)} ك.و (${fmtUsd(totUsd)})${shareTxt}`;
        appListEl.innerHTML = todayLogs.map(x => `
          <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
            <div class="min-w-0">
              <div class="font-extrabold text-slate-800 dark:text-slate-100 truncate">${esc(x.name || 'جهاز')}</div>
              <div class="text-[11px] text-slate-500 num">${fmtNum(x.amps)}A • ${fmtNum(x.hours)} ساعة</div>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <div class="text-left">
                <div class="font-extrabold text-violet-700 dark:text-violet-300 num">${Number(x.kwh).toFixed(1)} ك.و</div>
                <div class="text-[10px] text-slate-500 num">${fmtUsd(Number(x.kwh) * (Number(s.kwhPrice) || 0))}</div>
              </div>
              <button type="button" data-del-app="${x.id}" class="del-app-btn p-1 rounded-lg text-slate-400 hover:text-rose-600"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
            </div>
          </div>`).join('');
      } else {
        appCard.classList.add('hidden');
      }
    }

    document.getElementById('setTitle').value = s.title;
    document.getElementById('setMonth').value = s.monthLabel;
    document.getElementById('setStart').value = s.startMeter;
    document.getElementById('setRate').value = s.kwhPrice;
    document.getElementById('setFee').value = s.fixedFee;
    document.getElementById('setBudget').value = s.budgetUsd || '';
    document.getElementById('setLbp').value = s.exchangeRate;

    // Archive with Paid Toggle + Month-to-Month Diff
    const archEl = document.getElementById('archiveList');
    if (!archList.length) {
      archEl.innerHTML = '<p class="text-sm text-slate-500">لا توجد أشهر مؤرشفة بعد. عند ضغط «شهر جديد» يُحفظ الشهر هنا وتظهر المقارنة تلقائياً.</p>';
      document.getElementById('archiveChartBox').classList.add('hidden');
    } else {
      document.getElementById('archiveChartBox').classList.remove('hidden');
      archEl.innerHTML = archList.map((a, idx) => {
        const prevA = archList[idx + 1];
        let diffHtml = '';
        if (prevA && prevA.totalUsd > 0) {
          const d = a.totalUsd - prevA.totalUsd;
          const p = Math.round((d / prevA.totalUsd) * 100);
          diffHtml = d <= 0
            ? `<span class="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">📉 وفّرت ${fmtUsd(Math.abs(d))} (${Math.abs(p)}%) عن ${esc(prevA.monthLabel)}</span>`
            : `<span class="text-[11px] font-bold text-rose-600 dark:text-rose-400">📈 +${fmtUsd(d)} (+${p}%) عن ${esc(prevA.monthLabel)}</span>`;
        }
        const isPaid = a.paid !== false;
        return `
          <div class="rounded-2xl border ${isPaid ? 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60' : 'border-amber-400 bg-amber-50/60 dark:bg-amber-950/30'} p-4 space-y-2.5">
            <div class="flex items-start justify-between gap-2">
              <div>
                <div class="font-extrabold text-sm">${esc(a.monthLabel)}</div>
                <div class="text-xs text-slate-500 num mt-0.5">${fmtNum(a.startMeter)} → ${fmtNum(a.endMeter)} (${fmtNum(a.totalKwh)} ك.و)</div>
                ${diffHtml ? `<div class="mt-1">${diffHtml}</div>` : ''}
              </div>
              <div class="text-left">
                <div class="font-extrabold text-blue-800 dark:text-sky-400 text-base num">${fmtUsd(a.totalUsd)}</div>
                <button type="button" data-toggle-paid="${idx}" class="toggle-paid-btn mt-1 px-2.5 py-1 rounded-lg text-[11px] font-extrabold ${isPaid ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300' : 'bg-amber-400 text-slate-950'}">
                  ${isPaid ? 'مدفوع ✓' : 'اضغط: تم الدفع'}
                </button>
              </div>
            </div>
          </div>`;
      }).join('');

      try {
        const isDark = document.documentElement.classList.contains('dark');
        const chartItems = [...archList].reverse();
        if (sum.rows.length) chartItems.push({ monthLabel: s.monthLabel + ' (حالي)', totalUsd: sum.totalUsd });
        if (archChart) archChart.destroy();
        archChart = new Chart(document.getElementById('archiveChart').getContext('2d'), {
          type: 'bar',
          data: {
            labels: chartItems.map(x => x.monthLabel),
            datasets: [{ data: chartItems.map(x => Number(x.totalUsd.toFixed(2))), backgroundColor: isDark ? 'rgba(251,191,36,0.85)' : 'rgba(15,76,154,0.85)', borderRadius: 8, maxBarThickness: 38 }]
          },
          options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true }, x: { grid: { display: false } } } }
        });
      } catch (e) {}
    }

    const emptyC = document.getElementById('chartEmpty'), canvas = document.getElementById('consumptionChart');
    if (!sum.rows.length) { emptyC.classList.remove('hidden'); if (chart) { chart.destroy(); chart = null; } }
    else {
      emptyC.classList.add('hidden');
      if (chart) chart.destroy();
      const isDark = document.documentElement.classList.contains('dark');
      try {
        chart = new Chart(canvas.getContext('2d'), {
          type: 'bar',
          data: { labels: sum.rows.map(r => fmtDate(r.date).slice(0, 5) + (r.daysSpan > 1 ? ` (${r.daysSpan}أ)` : '')), datasets: [{ data: sum.rows.map(r => r.dailyKwh), backgroundColor: sum.rows.map(r => r.daysSpan > 1 ? (isDark ? 'rgba(167,139,250,0.85)' : 'rgba(109,40,217,0.82)') : (isDark ? 'rgba(56,189,248,0.85)' : 'rgba(20,86,168,0.88)')), borderRadius: 8, maxBarThickness: 32 }] },
          options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => { const r = sum.rows[ctx.dataIndex]; return r && r.daysSpan > 1 ? `${fmtNum(r.dailyKwh)} ك.و/يوم (إجمالي +${fmtNum(r.diffKwh)} على ${r.daysSpan} أيام)` : `${fmtNum(r.dailyKwh)} ك.و`; } } } }, scales: { y: { beginAtZero: true, grid: { color: isDark ? '#1e293b' : '#f1f5f9' }, ticks: { color: isDark ? '#94a3b8' : '#475569' } }, x: { grid: { display: false }, ticks: { color: isDark ? '#94a3b8' : '#475569' } } } }
        });
      } catch (e) {}
    }
    if (window.lucide) window.lucide.createIcons();
  }

  // Event Listeners
  document.getElementById('markPaidBannerBtn').addEventListener('click', () => {
    const m = activeMeter();
    const unpaid = (m.archive || []).find(a => a.paid === false);
    if (!unpaid) return;
    unpaid.paid = true;
    unpaid.paidAt = todayISO();
    renderApp(); syncToCloud();
    showToast(`تم تأكيد دفع «${unpaid.monthLabel}» — تحوّل عرض الوالد للشهر الجديد ✓`, 'success');
  });

  document.getElementById('archiveList').addEventListener('click', (e) => {
    const btn = e.target.closest('.toggle-paid-btn');
    if (!btn) return;
    const idx = parseInt(btn.getAttribute('data-toggle-paid'), 10);
    const m = activeMeter();
    if (!m.archive || !m.archive[idx]) return;
    m.archive[idx].paid = m.archive[idx].paid === false ? true : false;
    renderApp(); syncToCloud();
    showToast(m.archive[idx].paid ? 'تم تحديد الشهر كـ مدفوع ✓' : 'تم تحديد الشهر كـ غير مدفوع', 'info');
  });

  document.getElementById('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const phone = document.getElementById('authPhone').value.trim(), pin = document.getElementById('authPin').value.trim();
    const btn = document.getElementById('authSubmitBtn'); btn.textContent = 'جاري التحقق...'; btn.disabled = true;
    try {
      const existingLocal = loadAppData();
      const res = await fetch(`${API_URL}/api/auth`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, pin, initialData: existingLocal, inviteCode: pendingInvite || undefined }) });
      const json = await res.json();
      if (!json.ok) { showToast(json.error || 'خطأ في الدخول', 'error'); }
      else {
        const usedInv = !!pendingInvite;
        setPendingInvite(null);
        if (json.config) applyRemoteConfig(json.config);
        saveAuth({ token: json.token, shareId: json.shareId, phone });
        if (usedInv) {
          const mainUrl = window.location.origin + window.location.pathname;
          try { history.replaceState({}, '', mainUrl); } catch (e) {}
          setTimeout(() => openModal({
            title: 'تم تفعيل حسابك بنجاح 🎉',
            bodyHtml: `<p class="mb-2 font-bold text-emerald-700 dark:text-emerald-400">رابط التفعيل أصبح منتهي الصلاحية الآن ولا يعمل مرة أخرى.</p><p class="text-xs text-slate-600 dark:text-slate-300 mb-3">احفظ رابط الموقع الرئيسي عندك (أو أضفه للشاشة الرئيسية) حتى تفتح حسابك دائماً:</p><div class="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs num break-all font-bold">${esc(mainUrl)}</div><p class="text-[11px] text-slate-500 mt-2">لديك مهلة شهر مجاني لكل عداد تضيفه، وبعدها $1 لسنة كاملة لكل عداد عبر Whish Money على الرقم 79117048.</p>`,
            confirmLabel: 'نسخ رابط الموقع', hideCancel: true,
            onConfirm: () => copyText(mainUrl, 'تم نسخ رابط الموقع الرئيسي ✓')
          }), 300);
        }
        if (json.data && Array.isArray(json.data.meters) && json.data.meters.length) {
          appData = json.data; saveLocalOnly(); showScreen('mainApp'); renderApp();
        } else if (existingLocal) {
          appData = existingLocal; showScreen('mainApp'); renderApp(); await syncToCloud();
        } else { showScreen('setup'); }
        setCloudBadge('محفوظ بالسحابة ✓');
        showToast(json.isNew ? 'تم إنشاء حسابك وحفظه بالسحابة ✓' : 'تم تسجيل الدخول واستعادة بياناتك ✓', 'success');
      }
    } catch (err) { showToast('تعذّر الاتصال بالسحابة', 'error'); }
    btn.textContent = 'دخول / إنشاء حساب جديد'; btn.disabled = false;
  });

  document.getElementById('skipAuthBtn').addEventListener('click', () => {
    if (appData && appData.meters.length) { showScreen('mainApp'); renderApp(); } else showScreen('setup');
  });

  const setupAuthBtn = document.getElementById('setupOpenAuthBtn');
  if (setupAuthBtn) setupAuthBtn.addEventListener('click', () => { initGoogleSignIn(); showScreen('auth'); });

  async function handleGoogleCredential(response) {
    if (!response || !response.credential) return;
    showToast('جاري تسجيل الدخول بحساب Google...', 'info');
    try {
      const existingLocal = loadAppData();
      const res = await fetch(`${API_URL}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: response.credential, initialData: existingLocal, inviteCode: pendingInvite || undefined })
      });
      const json = await res.json();
      if (!json.ok) { showToast(json.error || 'تعذّر الدخول بحساب Google', 'error'); return; }
      setPendingInvite(null);
      if (json.config) applyRemoteConfig(json.config);
      saveAuth({ token: json.token, shareId: json.shareId, email: json.email, name: json.name });
      if (json.data && Array.isArray(json.data.meters) && json.data.meters.length) {
        appData = json.data; saveLocalOnly(); showScreen('mainApp'); renderApp();
      } else if (existingLocal) {
        appData = existingLocal; showScreen('mainApp'); renderApp(); await syncToCloud();
      } else { showScreen('setup'); }
      setCloudBadge('محفوظ بالسحابة ✓');
      showToast(json.isNew ? 'تم إنشاء حسابك بحساب Google ✓' : 'أهلاً بك! تم استعادة بياناتك ✓', 'success');
    } catch (e) { showToast('تعذّر الاتصال بالسحابة', 'error'); }
  }

  function initGoogleSignIn() {
    const wrap = document.getElementById('googleBtnWrap');
    const fb = document.getElementById('googleFallbackBtn');
    if (!wrap || !fb) return;
    if (!GOOGLE_CLIENT_ID || !window.google || !window.google.accounts) {
      wrap.classList.add('hidden');
      fb.classList.remove('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    fb.classList.add('hidden');
    if (!wrap.dataset.ready) {
      window.google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: handleGoogleCredential });
      window.google.accounts.id.renderButton(wrap, { theme: 'outline', size: 'large', width: 280, text: 'continue_with', shape: 'pill', locale: 'ar' });
      wrap.dataset.ready = '1';
    }
  }

  const gFallback = document.getElementById('googleFallbackBtn');
  if (gFallback) gFallback.addEventListener('click', () => {
    if (!GOOGLE_CLIENT_ID) {
      openModal({
        title: 'تفعيل الدخول بحساب Google',
        bodyHtml: '<p class="mb-2">لتفعيل زر Google، أنشئ <b>OAuth Client ID</b> مجاني من Google Cloud Console ثم ضعه في <code class="px-1.5 py-0.5 bg-slate-100 dark:bg-slate-800 rounded">GOOGLE_CLIENT_ID</code> داخل ملف <code class="px-1.5 py-0.5 bg-slate-100 dark:bg-slate-800 rounded">app.js</code>.</p><p class="text-xs text-slate-500">يمكنك حالياً استخدام رقم الهاتف + PIN بشكل فوري.</p>',
        confirmLabel: 'حسناً', hideCancel: true
      });
    } else { initGoogleSignIn(); }
  });

  document.getElementById('accountBtn').addEventListener('click', () => {
    if (authSession && authSession.token) {
      const label = authSession.email ? `البريد: <b class="num">${esc(authSession.email)}</b>` : `الرقم: <b class="num">${esc(authSession.phone || '')}</b>`;
      openModal({
        title: 'حسابك السحابي',
        bodyHtml: `<p class="mb-2">مسجّل بـ ${label}</p><p class="text-xs text-slate-500">جميع عداداتك وقراءاتك محفوظة تلقائياً في السحابة.</p>`,
        confirmLabel: 'تسجيل الخروج', confirmClass: 'bg-rose-600 hover:bg-rose-700',
        onConfirm: () => { saveAuth(null); setCloudBadge('حفظ محلي'); }
      });
    } else { initGoogleSignIn(); showScreen('auth'); }
  });

  document.getElementById('themeToggleBtn').addEventListener('click', () => {
    const isDark = document.documentElement.classList.toggle('dark');
    try { localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light'); } catch (e) {}
    renderApp();
  });

  document.getElementById('meterSwitcher').addEventListener('change', (e) => { appData.activeId = e.target.value; renderApp(); syncToCloud(); });

  document.getElementById('addMeterBtn').addEventListener('click', () => {
    openModal({
      title: 'إضافة اشتراك / عداد جديد (شهر مجاني ثم $1/سنة)',
      bodyHtml: `<div class="space-y-3"><div><label class="block text-xs font-bold mb-1">اسم الاشتراك</label><input id="nmTitle" type="text" placeholder="اشتراك المحل" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-bold" /></div><div class="grid grid-cols-2 gap-2"><div><label class="block text-xs font-bold mb-1">العداد السابق</label><input id="nmStart" type="number" step="any" placeholder="1000" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-extrabold num" /></div><div><label class="block text-xs font-bold mb-1">سعر الكيلو ($)</label><input id="nmRate" type="number" step="any" value="0.65" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-bold num" /></div></div></div>`,
      confirmLabel: 'إضافة',
      onConfirm: () => {
        const title = document.getElementById('nmTitle').value.trim() || 'اشتراك جديد', start = parseFloat(document.getElementById('nmStart').value) || 0, rate = parseFloat(document.getElementById('nmRate').value) || 0.65, id = 'm_' + Date.now();
        appData.meters.push({ id, settings: { title, monthLabel: 'الشهر الحالي', startMeter: start, kwhPrice: rate, fixedFee: 6.00, budgetUsd: 100, exchangeRate: 89500 }, readings: [], archive: [] });
        appData.activeId = id; renderApp(); syncToCloud(); showToast(`تمت إضافة "${title}"`, 'success');
      }
    });
  });

  document.getElementById('deleteMeterBtn').addEventListener('click', () => {
    if (appData.meters.length <= 1) return;
    const cur = activeMeter();
    openModal({
      title: 'حذف الاشتراك', bodyHtml: `هل تريد حذف "${esc(cur.settings.title)}" وسجله؟`, confirmLabel: 'حذف', confirmClass: 'bg-rose-600 hover:bg-rose-700',
      onConfirm: () => { appData.meters = appData.meters.filter(x => x.id !== cur.id); appData.activeId = appData.meters[0].id; renderApp(); syncToCloud(); }
    });
  });

  document.getElementById('receiptPhotoInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0]; if (!file) return;
    const lbl = document.getElementById('receiptScanText'); lbl.textContent = '⏳ جاري قراءة الوصل...';
    try {
      const data = await scanPhotoWithAI(file, 'receipt');
      const cm = data ? parseFloat(data.currentMeter) : NaN;
      if (Number.isFinite(cm)) {
        if (data.title) document.getElementById('onbName').value = data.title;
        document.getElementById('onbStart').value = cm;
        if (Number.isFinite(parseFloat(data.fixedFee))) document.getElementById('onbFee').value = parseFloat(data.fixedFee);
        if (Number.isFinite(parseFloat(data.kwhPrice)) && parseFloat(data.kwhPrice) > 0) document.getElementById('onbRate').value = parseFloat(data.kwhPrice);
        showToast('تم قراءة الوصل تلقائياً!', 'success');
      }
    } catch (err) { showToast('تعذّرت قراءة الصورة', 'error'); }
    lbl.textContent = '📷 صوّر آخر وصل اشتراك (تعبئة تلقائية)'; e.target.value = '';
  });

  document.getElementById('meterPhotoInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0]; if (!file) return;
    const pill = document.getElementById('scanStatusPill'), lbl = document.getElementById('meterScanText');
    if (pill) pill.classList.remove('hidden');
    if (lbl) lbl.textContent = '⏳ جاري قراءة العداد بالذكاء الاصطناعي...';
    try {
      const data = await scanPhotoWithAI(file, 'meter');
      const mVal = data ? parseFloat(data.meter) : NaN;
      if (Number.isFinite(mVal)) { openEntryModal(mVal); showToast(`تم قراءة العداد: ${mVal}`, 'success'); }
      else if (data) { openEntryModal(); showToast('الرقم غير واضح بالصورة', 'error'); }
    } catch (err) { openEntryModal(); showToast('تعذّرت قراءة الصورة', 'error'); }
    if (pill) pill.classList.add('hidden');
    if (lbl) lbl.textContent = 'صوّر العداد'; e.target.value = '';
  });

  const openEntryBtn = document.getElementById('openEntryModalBtn');
  if (openEntryBtn) openEntryBtn.addEventListener('click', () => openEntryModal());
  document.getElementById('closeEntryModalBtn').addEventListener('click', closeEntryModal);
  document.getElementById('entryModal').addEventListener('click', (e) => { if (e.target.id === 'entryModal') closeEntryModal(); });
  document.getElementById('toggleRateHelperBtn').addEventListener('click', () => document.getElementById('rateHelperBox').classList.toggle('hidden'));
  document.getElementById('calcRateBtn').addEventListener('click', () => {
    const bill = parseFloat(document.getElementById('helpBill').value), kwh = parseFloat(document.getElementById('helpKwh').value), fee = parseFloat(document.getElementById('onbFee').value) || 0;
    if (!bill || !kwh || kwh <= 0) { showToast('أدخل قيمة الفاتورة والاستهلاك أولاً', 'error'); return; }
    const rate = Math.max(0, (bill - fee) / kwh);
    document.getElementById('onbRate').value = rate.toFixed(3); document.getElementById('rateHelperBox').classList.add('hidden');
    showToast(`سعر الكيلو عندك هو ${fmtUsd(rate)}`, 'success');
  });

  document.getElementById('setupForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = 'm_' + Date.now();
    appData = {
      activeId: id,
      meters: [{ id, settings: { title: document.getElementById('onbName').value.trim() || 'اشتراك البيت', monthLabel: 'الشهر الحالي', startMeter: parseFloat(document.getElementById('onbStart').value) || 0, kwhPrice: parseFloat(document.getElementById('onbRate').value) || 0.65, fixedFee: parseFloat(document.getElementById('onbFee').value) || 0, budgetUsd: parseFloat(document.getElementById('onbBudget').value) || 100, exchangeRate: 89500 }, readings: [], archive: [] }]
    };
    showScreen('mainApp'); renderApp(); syncToCloud();
  });

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const t = btn.getAttribute('data-tab');
      document.querySelectorAll('.tab-btn').forEach(b => { b.classList.remove('bnav-active', 'font-extrabold'); b.classList.add('bnav-inactive', 'font-bold'); });
      btn.classList.remove('bnav-inactive', 'font-bold'); btn.classList.add('bnav-active', 'font-extrabold');
      ['daily', 'analytics', 'archive', 'settings'].forEach(k => { const el = document.getElementById('tab-' + k); if (el) el.classList.toggle('hidden', k !== t); });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  const centerQ = document.getElementById('centerQuickBtn');
  if (centerQ) centerQ.addEventListener('click', () => {
    openModal({
      title: 'إضافة قراءة جديدة',
      bodyHtml: `<div class="grid grid-cols-1 gap-2.5 pt-1">
        <button id="qCamBtn" type="button" class="w-full py-3.5 px-4 rounded-2xl bg-blue-700 hover:bg-blue-800 text-white font-extrabold text-sm flex items-center justify-center gap-2">📷 تصوير العداد بالذكاء الاصطناعي</button>
        <button id="qManBtn" type="button" class="w-full py-3.5 px-4 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2">✏️ إدخال رقم العداد يدوياً</button>
      </div>`,
      confirmLabel: 'إغلاق', hideCancel: true
    });
    setTimeout(() => {
      const qc = document.getElementById('qCamBtn'), qm = document.getElementById('qManBtn');
      if (qc) qc.onclick = () => { closeModal(); document.getElementById('meterPhotoInput').click(); };
      if (qm) qm.onclick = () => { closeModal(); openEntryModal(); };
    }, 50);
  });

  const appTodayEl = document.getElementById('applianceTodayList');
  if (appTodayEl) appTodayEl.addEventListener('click', (e) => {
    const b = e.target.closest('.del-app-btn'); if (!b) return;
    const id = b.getAttribute('data-del-app'), m = activeMeter();
    if (!m || !m.applianceLogs) return;
    m.applianceLogs = m.applianceLogs.filter(x => x.id !== id);
    renderApp(); syncToCloud();
    showToast('تم حذف سجل الجهاز', 'info');
  });

  const appCalcBtn = document.getElementById('openApplianceCalcBtn');
  if (appCalcBtn) appCalcBtn.addEventListener('click', () => {
    const m = activeMeter(), rate = m ? (Number(m.settings.kwhPrice) || 0.65) : 0.65, lbp = m ? (Number(m.settings.exchangeRate) || 89500) : 89500;
    openModal({
      title: 'حاسبة وسجل الأجهزة (أمبير / واط)',
      bodyHtml: `<div class="space-y-3 text-xs">
        <p class="text-slate-500">احسب بالأمبير (220V) أو بالواط وسجّل تشغيل الجهاز اليوم (<b class="num">$${rate}</b>/ك.و):</p>
        <div class="grid grid-cols-2 gap-2" id="appPresets">
          <button type="button" data-name="سخان ماء" data-a="5" data-h="3" class="app-pre p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 font-bold hover:border-blue-500">🚿 سخان ماء (5A)</button>
          <button type="button" data-name="مكيف" data-a="5.5" data-h="4" class="app-pre p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 font-bold hover:border-blue-500">❄️ مكيف (5.5A)</button>
          <button type="button" data-name="غسالة" data-a="7" data-h="1.5" class="app-pre p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 font-bold hover:border-blue-500">🧺 غسالة (7A)</button>
          <button type="button" data-name="دفاية / فرن" data-a="8" data-h="1" class="app-pre p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 font-bold hover:border-blue-500">🔥 دفاية / فرن (8A)</button>
        </div>
        <div>
          <label class="block font-bold mb-1">اسم الجهاز</label>
          <input id="calcAppName" type="text" value="سخان ماء" maxlength="30" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold" />
        </div>
        <div class="grid grid-cols-3 gap-2">
          <div><label class="block font-bold mb-1">الأمبير (A)</label><input id="calcAppA" type="number" step="any" value="5" class="w-full px-2.5 py-2 rounded-xl border-2 border-violet-300 dark:border-violet-700 bg-slate-50 dark:bg-slate-800 font-extrabold num" /></div>
          <div><label class="block font-bold mb-1">الواط (W)</label><input id="calcAppW" type="number" step="any" value="1100" class="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-extrabold num" /></div>
          <div><label class="block font-bold mb-1">الساعات</label><input id="calcAppH" type="number" step="any" value="3" class="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-extrabold num" /></div>
        </div>
        <div id="calcAppOut" class="p-3.5 rounded-2xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 text-center space-y-1"></div>
        <button id="saveAppLogBtn" type="button" class="w-full py-3 rounded-2xl bg-violet-700 hover:bg-violet-800 text-white font-extrabold text-sm shadow-sm">+ سجّل استخدام اليوم</button>
      </div>`,
      confirmLabel: 'إغلاق', hideCancel: true
    });
    const updateAppCalc = () => {
      const a = parseFloat(document.getElementById('calcAppA')?.value) || 0;
      const w = parseFloat(document.getElementById('calcAppW')?.value) || 0;
      const h = parseFloat(document.getElementById('calcAppH')?.value) || 0;
      const kwhDay = (w / 1000) * h, usdDay = kwhDay * rate, usdMon = usdDay * 30;
      const out = document.getElementById('calcAppOut');
      if (out) out.innerHTML = `<div class="font-extrabold text-violet-900 dark:text-violet-200 text-sm num">${kwhDay.toFixed(1)} ك.و • ${fmtUsd(usdDay)} <span class="text-xs font-normal">(${fmtLbp(usdDay, lbp)})</span></div><div class="text-xs font-bold text-slate-600 dark:text-slate-300 num">لو تكرر يومياً بالشهر: ${fmtUsd(usdMon)} (${fmtNum(a)}A)</div>`;
      return { a, w, h, kwhDay, usdDay };
    };
    setTimeout(() => {
      updateAppCalc();
      const aEl = document.getElementById('calcAppA'), wEl = document.getElementById('calcAppW'), hEl = document.getElementById('calcAppH'), nEl = document.getElementById('calcAppName');
      aEl?.addEventListener('input', () => { const a = parseFloat(aEl.value) || 0; if (wEl) wEl.value = Math.round(a * 220); updateAppCalc(); });
      wEl?.addEventListener('input', () => { const w = parseFloat(wEl.value) || 0; if (aEl) aEl.value = (w / 220).toFixed(1); updateAppCalc(); });
      hEl?.addEventListener('input', updateAppCalc);
      document.querySelectorAll('.app-pre').forEach(b => b.addEventListener('click', () => {
        const a = parseFloat(b.dataset.a) || 0;
        if (nEl) nEl.value = b.dataset.name || '';
        if (aEl) aEl.value = a;
        if (wEl) wEl.value = Math.round(a * 220);
        if (hEl) hEl.value = b.dataset.h || 1;
        updateAppCalc();
      }));
      document.getElementById('saveAppLogBtn')?.addEventListener('click', () => {
        const calc = updateAppCalc(), meter = activeMeter();
        if (!meter || calc.kwhDay <= 0) { showToast('أدخل الأمبير والساعات أولاً', 'error'); return; }
        const name = (nEl?.value || '').trim() || 'جهاز';
        meter.applianceLogs = meter.applianceLogs || [];
        meter.applianceLogs.unshift({ id: 'ap_' + Date.now(), date: todayISO(), name, amps: calc.a, hours: calc.h, kwh: Number(calc.kwhDay.toFixed(2)), usd: Number(calc.usdDay.toFixed(2)) });
        closeModal(); renderApp(); syncToCloud();
        showToast(`تم تسجيل ${name} (${calc.kwhDay.toFixed(1)} ك.و) لليوم ✓`, 'success');
      });
    }, 50);
  });

  document.getElementById('readingInput').addEventListener('input', updateLivePreview);
  document.getElementById('dateInput').addEventListener('change', updateLivePreview);
  document.getElementById('readingForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const m = activeMeter(), sum = compute(m), val = parseFloat(document.getElementById('readingInput').value);
    if (!Number.isFinite(val) || val < sum.latestMeter) { showToast(`أدخل رقماً يساوي أو أكبر من ${fmtNum(sum.latestMeter)}`, 'error'); return; }
    m.readings.push({ id: 'r_' + Date.now(), date: document.getElementById('dateInput').value || todayISO(), meter: val, note: document.getElementById('noteInput').value.trim() });
    closeEntryModal(); renderApp(); syncToCloud();
    showToast('تم حفظ القراءة وتحديث المجموع', 'success');
  });

  document.getElementById('readingsBody').addEventListener('click', (e) => {
    const b = e.target.closest('.del-btn'); if (!b) return;
    const id = b.getAttribute('data-del');
    openModal({ title: 'حذف القراءة', bodyHtml: 'هل تريد حذف هذه القراءة؟', confirmLabel: 'حذف', confirmClass: 'bg-rose-600 hover:bg-rose-700', onConfirm: () => { const m = activeMeter(); m.readings = m.readings.filter(r => r.id !== id); renderApp(); syncToCloud(); } });
  });

  document.getElementById('clearReadingsBtn').addEventListener('click', () => {
    openModal({ title: 'مسح سجل الشهر', bodyHtml: 'سيتم مسح قراءات الشهر الحالي لهذا الاشتراك.', confirmLabel: 'مسح', confirmClass: 'bg-rose-600 hover:bg-rose-700', onConfirm: () => { activeMeter().readings = []; renderApp(); syncToCloud(); } });
  });

  document.getElementById('quickEditStartBtn').addEventListener('click', () => {
    const m = activeMeter();
    openModal({ title: 'تعديل العداد السابق الثابت', bodyHtml: `<input id="mStart" type="number" step="any" value="${m.settings.startMeter}" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-lg font-extrabold num" />`, onConfirm: () => { const v = parseFloat(document.getElementById('mStart').value); if (Number.isFinite(v)) { m.settings.startMeter = v; renderApp(); syncToCloud(); } } });
  });

  document.getElementById('editBudgetBtn').addEventListener('click', () => {
    const m = activeMeter();
    openModal({ title: 'تحديد سقف الميزانية الشهرية ($)', bodyHtml: `<input id="mBudget" type="number" step="any" min="0" value="${m.settings.budgetUsd || 100}" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-lg font-extrabold num" />`, onConfirm: () => { m.settings.budgetUsd = parseFloat(document.getElementById('mBudget').value) || 0; renderApp(); syncToCloud(); } });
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
    renderApp(); syncToCloud(); showToast('تم حفظ التعديلات', 'success');
  });

  document.getElementById('newMonthBtn').addEventListener('click', () => {
    const m = activeMeter(), sum = compute(m);
    openModal({
      title: 'إقفال الشهر وبدء شهر جديد',
      bodyHtml: `<p class="mb-2 text-xs text-slate-500">سيُحفظ هذا الشهر كـ «بانتظار الدفع» ويبقى ظاهراً عند الوالد حتى تضغط «تم الدفع».</p><p class="mb-2">العداد السابق للشهر الجديد: <b class="num">${fmtNum(sum.latestMeter)}</b></p><input id="mMonth" type="text" value="الشهر القادم" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-bold" />`,
      onConfirm: () => {
        m.archive.unshift({ id: 'arc_' + Date.now(), monthLabel: m.settings.monthLabel, startMeter: m.settings.startMeter, endMeter: sum.latestMeter, totalKwh: sum.totalKwh, totalUsd: sum.totalUsd, paid: false });
        m.settings.startMeter = sum.latestMeter; m.settings.monthLabel = document.getElementById('mMonth').value.trim() || 'شهر جديد'; m.readings = [];
        renderApp(); syncToCloud(); showToast('تم بدء الشهر الجديد — الفاتورة السابقة بانتظار الدفع', 'success');
      }
    });
  });

  document.getElementById('shareFamilyBtn').addEventListener('click', () => {
    if (authSession && authSession.shareId) {
      copyText(`${window.location.origin}${window.location.pathname}?live=${authSession.shareId}`, 'تم نسخ رابط العيلة الثابت — بدون تسجيل دخول!');
    } else {
      const m = activeMeter(), compact = { settings: m.settings, readings: m.readings.slice(-15), archive: (m.archive || []).slice(0, 3) };
      copyText(`${window.location.origin}${window.location.pathname}?share=${encodeB64(JSON.stringify(compact))}`, 'تم نسخ رابط العيلة!');
    }
  });

  document.getElementById('copySummaryBtn').addEventListener('click', () => {
    const m = activeMeter(), s = m.settings, sum = compute(m);
    copyText(`⚡ *${s.title}*\n• السابق: ${fmtNum(s.startMeter)} | الحالي: ${fmtNum(sum.latestMeter)}\n• الاستهلاك: ${fmtNum(sum.totalKwh)} ك.واط\n💰 *المجموع حتى الآن: ${fmtUsd(sum.totalUsd)}* (${fmtLbp(sum.totalUsd, s.exchangeRate)})`, 'تم نسخ الملخص');
  });

  document.getElementById('exportJsonBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(appData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = `kahraba-backup-${todayISO()}.json`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
    showToast('تم تنزيل النسخة الاحتياطية', 'success');
  });

  document.getElementById('importJsonInput').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => { try { const p = JSON.parse(r.result); if (!p || !Array.isArray(p.meters)) throw new Error(); appData = p; renderApp(); syncToCloud(); showToast('تمت استعادة البيانات', 'success'); } catch (err) { showToast('ملف غير صالح', 'error'); } e.target.value = ''; };
    r.readAsText(f);
  });

  const aboutBtn = document.getElementById('aboutBtn');
  if (aboutBtn) aboutBtn.addEventListener('click', () => {
    openModal({
      title: 'عن تطبيق عداد الاشتراك',
      bodyHtml: '<p class="mb-2">تطبيق مجاني لمساعدة العائلات في لبنان على متابعة استهلاك عداد اشتراك الكهرباء يومياً، قراءة العداد بالذكاء الاصطناعي، ومقارنة الفاتورة بتسعيرة وزارة الطاقة والأشهر السابقة.</p><p class="text-xs text-slate-500">يمكنك مشاركة رابط ثابت مع العيلة لمتابعة الفاتورة بدون تسجيل دخول.</p>',
      confirmLabel: 'إغلاق', hideCancel: true
    });
  });

  const privacyBtn = document.getElementById('privacyBtn');
  if (privacyBtn) privacyBtn.addEventListener('click', () => {
    openModal({
      title: 'سياسة الخصوصية',
      bodyHtml: '<p class="mb-2">يحفظ التطبيق قراءات العداد على جهازك محلياً، وعند تسجيل الدخول تُحفظ بياناتك بشكل مشفّر في السحابة لتتمكن من فتحها من أي جهاز ومشاركة رابط القراءة مع عائلتك.</p><p class="text-xs text-slate-500">صور العداد تُستخدم فقط لاستخراج الرقم لحظياً ولا يتم تخزينها على خوادمنا.</p>',
      confirmLabel: 'موافق', hideCancel: true
    });
  });

  document.getElementById('modalCloseBtn').addEventListener('click', closeModal);
  document.getElementById('modalCancelBtn').addEventListener('click', closeModal);
  document.getElementById('modalConfirmBtn').addEventListener('click', () => { const cb = modalCb; closeModal(); if (cb) cb(); });

  authSession = loadAuth();
  appData = loadAppData();
  const inviteParam = params.get('invite');
  if (appData && appData.meters.length) {
    showScreen('mainApp'); renderApp();
    if (authSession && authSession.token) pullFromCloud();
  } else {
    showScreen('setup');
    if (authSession && authSession.token) pullFromCloud();
  }
  loadRemoteConfig();

  if (inviteParam) {
    (async () => {
      try {
        const vr = await fetch(`${API_URL}/api/invite/verify`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: inviteParam })
        });
        const vj = await vr.json();
        if (!vj.ok) {
          setPendingInvite(null);
          openModal({ title: 'رابط التفعيل غير متاح', bodyHtml: `<p class="text-rose-600 font-bold">${esc(vj.error || 'هذا الرابط غير صالح أو تم استخدامه مسبقاً.')}</p>`, confirmLabel: 'حسناً', hideCancel: true });
          return;
        }
        if (authSession && authSession.token) {
          const rr = await fetch(`${API_URL}/api/invite/redeem`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authSession.token}` },
            body: JSON.stringify({ code: inviteParam })
          });
          const rj = await rr.json();
          if (rj.ok) {
            const mainUrl = window.location.origin + window.location.pathname;
            setPendingInvite(null);
            try { history.replaceState({}, '', mainUrl); } catch (e) {}
            if (rj.config) applyRemoteConfig(rj.config);
            openModal({
              title: 'تم تفعيل حسابك بنجاح 🎉',
              bodyHtml: `<p class="mb-2 font-bold text-emerald-700 dark:text-emerald-400">هذا الرابط أصبح منتهي الصلاحية الآن ولا يمكن استخدامه مرة أخرى.</p><p class="text-xs text-slate-600 dark:text-slate-300 mb-3">احفظ رابط الموقع الرئيسي عندك لتفتحه دائماً:</p><div class="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs num break-all font-bold">${esc(mainUrl)}</div>`,
              confirmLabel: 'نسخ رابط الموقع', hideCancel: true,
              onConfirm: () => copyText(mainUrl, 'تم نسخ رابط الموقع الرئيسي ✓')
            });
          } else {
            showToast(rj.error || 'تعذّر تفعيل الكود', 'error');
          }
        } else {
          setPendingInvite(inviteParam.toUpperCase());
          initGoogleSignIn();
          showScreen('auth');
          showToast(`رابط تفعيل صالح (${vj.planDays || 30} يوم) — سجّل حسابك لتفعيله`, 'success');
        }
      } catch (e) {}
    })();
  }
})();