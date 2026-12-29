export default {
  async fetch(request, env) {
    // v11: Strict CORS allowlist & security headers
    const ALLOWED_ORIGIN_RE = /^https:\/\/(abdullahjaber1452003-maker\.github\.io|[a-z0-9-]+\.pages\.dev)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;
    const reqOrigin = request.headers.get('Origin') || '';
    const allowOrigin = ALLOWED_ORIGIN_RE.test(reqOrigin) ? reqOrigin : 'https://abdullahjaber1452003-maker.github.io';
    const cors = {
      'Access-Control-Allow-Origin': allowOrigin,
      'Vary': 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key'
    };
    const secHeaders = {
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin'
    };
    const jsonRes = (obj, status = 200) =>
      new Response(JSON.stringify(obj), {
        status,
        headers: { 'Content-Type': 'application/json', ...cors, ...secHeaders }
      });

    if (request.method === 'OPTIONS') return new Response(null, { headers: { ...cors, ...secHeaders } });

    const url = new URL(request.url);
    const path = url.pathname;
    const KV = env.KAHRABA_KV;

    const DEFAULT_CONFIG = {
      showAdBanner: false,
      adText: 'أعلن عن الطاقة الشمسية أو خدماتك هنا',
      adWhatsapp: 'https://wa.me/96171036413',
      showSolarInsight: true,
      announcement: '',
      trialDays: 30,
      pricePerMeterYear: 1,
      whishNumber: '79117048',
      supportWhatsapp: '96179117048',
      paymentNote: '',
      referralBonusDays: 30
    };

    const getGlobalConfig = async () => {
      try {
        const raw = await KV.get('config:global');
        const parsed = raw ? JSON.parse(raw) : {};
        const merged = { ...DEFAULT_CONFIG, ...parsed };
        merged.trialDays = Math.max(0, Math.min(365, Number(merged.trialDays) || 30));
        merged.pricePerMeterYear = Math.max(0, Number.isFinite(Number(merged.pricePerMeterYear)) ? Number(merged.pricePerMeterYear) : 1);
        merged.whishNumber = String(merged.whishNumber || '79117048').trim();
        merged.supportWhatsapp = String(merged.supportWhatsapp || '96179117048').replace(/\D/g, '') || '96179117048';
        merged.referralBonusDays = Math.max(0, Math.min(365, Number.isFinite(Number(merged.referralBonusDays)) ? Number(merged.referralBonusDays) : 30));
        return merged;
      } catch (e) {
        return { ...DEFAULT_CONFIG };
      }
    };

    const getIndex = async (key) => {
      try {
        const raw = await KV.get(key);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch (e) {
        return [];
      }
    };

    const addToIndex = async (key, value) => {
      const arr = await getIndex(key);
      if (!arr.includes(value)) {
        arr.unshift(value);
        await KV.put(key, JSON.stringify(arr.slice(0, 500)));
      }
    };

    const getPayments = async () => {
      try {
        const raw = await KV.get('payments:log');
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch (e) {
        return [];
      }
    };

    const logPayment = async (entry) => {
      const arr = await getPayments();
      const rec = {
        id: 'pay_' + crypto.randomUUID().replace(/-/g, '').slice(0, 10),
        uid: String(entry.uid || ''),
        name: String(entry.name || '').slice(0, 80),
        phone: String(entry.phone || '').slice(0, 20),
        meterId: String(entry.meterId || '').slice(0, 40),
        meterTitle: String(entry.meterTitle || '').slice(0, 60),
        amountUsd: Math.round((Number(entry.amountUsd) || 0) * 100) / 100,
        days: Number(entry.days) || 365,
        method: ['whish', 'cash', 'manual'].includes(entry.method) ? entry.method : 'whish',
        note: String(entry.note || '').slice(0, 120),
        createdAt: Date.now()
      };
      arr.unshift(rec);
      await KV.put('payments:log', JSON.stringify(arr.slice(0, 500)));
      return rec;
    };

    
    // v9: Referral System helpers
    const REF_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const genRefCode = () => {
      const arr = new Uint8Array(6);
      crypto.getRandomValues(arr);
      let s = 'KH';
      for (let i = 0; i < 6; i++) s += REF_CHARS[arr[i] % REF_CHARS.length];
      return s;
    };

    const getReferrals = async () => {
      try {
        const raw = await KV.get('referrals:log');
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch (e) {
        return [];
      }
    };

    const ensureReferralCode = async (uid, meta) => {
      if (meta && meta.referralCode) return meta.referralCode;
      let code = genRefCode();
      for (let attempt = 0; attempt < 5; attempt++) {
        const taken = await KV.get(`refcode:${code}`);
        if (!taken) break;
        code = genRefCode();
      }
      await KV.put(`refcode:${code}`, uid);
      const nextMeta = { ...(meta || {}), referralCode: code };
      await KV.put(`meta:${uid}`, JSON.stringify(nextMeta));
      return code;
    };

    const applyReferralBonus = async (newUid, rawRefCode, globalCfg, newLabel) => {
      const bonusDays = Math.max(0, Number(globalCfg.referralBonusDays) ?? 30);
      const code = String(rawRefCode || '').trim().toUpperCase();
      if (!code || bonusDays <= 0) return { ok: false, skipped: true };
      const referrerUid = await KV.get(`refcode:${code}`);
      if (!referrerUid || referrerUid === newUid) return { ok: false, error: 'invalid_ref' };

      const newMeta = (await getUserMeta(newUid)) || {};
      if (newMeta.referredBy) return { ok: false, error: 'already_referred' };

      const now = Date.now();
      const addMs = bonusDays * 86400000;

      // 1) Grant bonus to new user (extend first meter if exists, else save pendingRefBonusDays)
      const nextNewMeta = { ...newMeta, referredBy: referrerUid, referredByCode: code };
      const newDataRaw = await KV.get(`data:${newUid}`);
      let newApplied = false;
      if (newDataRaw) {
        try {
          const newMeters = JSON.parse(newDataRaw).meters || [];
          const syncedNew = syncMeterBilling(nextNewMeta, newMeters, globalCfg);
          nextNewMeta.meterBilling = syncedNew.meterBilling;
          const firstId = Object.keys(nextNewMeta.meterBilling).find(id => !nextNewMeta.meterBilling[id].removed);
          if (firstId) {
            const curExp = Number(nextNewMeta.meterBilling[firstId].expiresAt || now);
            nextNewMeta.meterBilling[firstId] = {
              ...nextNewMeta.meterBilling[firstId],
              expiresAt: Math.max(now, curExp) + addMs
            };
            newApplied = true;
          }
        } catch (e) {}
      }
      if (!newApplied) {
        nextNewMeta.pendingRefBonusDays = (Number(nextNewMeta.pendingRefBonusDays) || 0) + bonusDays;
      }
      await KV.put(`meta:${newUid}`, JSON.stringify(nextNewMeta));

      // 2) Grant bonus to referrer's first active meter + increment counters
      const refMeta = (await getUserMeta(referrerUid)) || {};
      const nextRefMeta = {
        ...refMeta,
        referralCount: (Number(refMeta.referralCount) || 0) + 1,
        referralBonusDaysTotal: (Number(refMeta.referralBonusDaysTotal) || 0) + bonusDays
      };
      const refDataRaw = await KV.get(`data:${referrerUid}`);
      let refApplied = false;
      if (refDataRaw) {
        try {
          const refMeters = JSON.parse(refDataRaw).meters || [];
          const syncedRef = syncMeterBilling(nextRefMeta, refMeters, globalCfg);
          nextRefMeta.meterBilling = syncedRef.meterBilling;
          const firstRefId = Object.keys(nextRefMeta.meterBilling).find(id => !nextRefMeta.meterBilling[id].removed);
          if (firstRefId) {
            const curExp = Number(nextRefMeta.meterBilling[firstRefId].expiresAt || now);
            nextRefMeta.meterBilling[firstRefId] = {
              ...nextRefMeta.meterBilling[firstRefId],
              expiresAt: Math.max(now, curExp) + addMs
            };
            refApplied = true;
          }
        } catch (e) {}
      }
      if (!refApplied) {
        nextRefMeta.pendingRefBonusDays = (Number(nextRefMeta.pendingRefBonusDays) || 0) + bonusDays;
      }
      await KV.put(`meta:${referrerUid}`, JSON.stringify(nextRefMeta));

      // 3) Log referral event
      const logArr = await getReferrals();
      logArr.unshift({
        id: 'ref_' + crypto.randomUUID().replace(/-/g, '').slice(0, 10),
        code,
        referrerUid,
        referrerLabel: String(refMeta.name || refMeta.phone || refMeta.email || referrerUid).slice(0, 60),
        newUid,
        newLabel: String(newLabel || newUid).slice(0, 60),
        bonusDays,
        createdAt: now
      });
      await KV.put('referrals:log', JSON.stringify(logArr.slice(0, 500)));
      return { ok: true, bonusDays, newMeta: nextNewMeta };
    };

    const getUserMeta = async (uid) => {
      try {
        const raw = await KV.get(`meta:${uid}`);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        return null;
      }
    };

    // Salted SHA-256 PIN hashing (backward-compatible with legacy plaintext PINs)
    const hashPin = async (pin, salt) => {
      const data = new TextEncoder().encode(`${salt}:${String(pin || '')}`);
      const buf = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    };

    const verifyPin = async (user, rawPin) => {
      if (user.pinHash && user.pinSalt) {
        const computed = await hashPin(rawPin, user.pinSalt);
        if (computed.length !== user.pinHash.length) return false;
        let diff = 0;
        for (let i = 0; i < computed.length; i++) diff |= computed.charCodeAt(i) ^ user.pinHash.charCodeAt(i);
        return diff === 0;
      }
      return String(user.pin || '') === String(rawPin || '');
    };

    const checkLoginRateLimit = async (phone) => {
      const key = `rl:auth:${phone}`;
      const raw = Number(await KV.get(key)) || 0;
      return raw >= 8;
    };

    const bumpLoginFail = async (phone) => {
      const key = `rl:auth:${phone}`;
      const raw = Number(await KV.get(key)) || 0;
      await KV.put(key, String(raw + 1), { expirationTtl: 900 });
    };

    const clearLoginFail = async (phone) => {
      try { await KV.delete(`rl:auth:${phone}`); } catch (e) {}
    };

    const syncMeterBilling = (meta, meters, globalCfg) => {
      const now = Date.now();
      const trialDays = Math.max(0, Number(globalCfg.trialDays) || 30);
      const mb = (meta && meta.meterBilling && typeof meta.meterBilling === 'object') ? { ...meta.meterBilling } : {};
      let changed = false;
      const list = Array.isArray(meters) ? meters : [];
      const activeIds = new Set();

      for (const m of list) {
        if (!m || !m.id) continue;
        activeIds.add(m.id);
        const title = (m.settings && m.settings.title) ? String(m.settings.title).slice(0, 60) : '';
        if (!mb[m.id]) {
          // Anti-abuse: only 1 free trial per account. Deleting & re-creating a meter NEVER resets the trial!
          const extraBonus = Math.max(0, Number(meta && meta.pendingRefBonusDays) || 0);
          const alreadyUsedTrial = !!(meta && meta.freeTrialGranted) || Object.keys(mb).length > 0;
          if (!alreadyUsedTrial) {
            mb[m.id] = {
              createdAt: now,
              expiresAt: now + (trialDays + extraBonus) * 86400000,
              paid: false,
              removed: false,
              title
            };
            if (meta) meta.freeTrialGranted = true;
          } else {
            // Check if replacing a recently removed meter that still had remaining days
            const donorId = Object.keys(mb).find(k => mb[k] && mb[k].removed && !mb[k].transferred && Number(mb[k].expiresAt || 0) > now);
            if (donorId) {
              mb[m.id] = {
                createdAt: now,
                expiresAt: Number(mb[donorId].expiresAt) + extraBonus * 86400000,
                paid: !!mb[donorId].paid,
                removed: false,
                title
              };
              mb[donorId] = { ...mb[donorId], transferred: true };
            } else {
              // No remaining trial/paid days to inherit -> requires $1/year upfront
              mb[m.id] = {
                createdAt: now,
                expiresAt: now + extraBonus * 86400000,
                paid: false,
                removed: false,
                title
              };
            }
            if (meta && !meta.freeTrialGranted) meta.freeTrialGranted = true;
          }
          if (extraBonus > 0 && meta) meta.pendingRefBonusDays = 0;
          changed = true;
        } else {
          const next = { ...mb[m.id] };
          let localChanged = false;
          if (title && next.title !== title) { next.title = title; localChanged = true; }
          if (next.removed) { next.removed = false; localChanged = true; }
          if (localChanged) { mb[m.id] = next; changed = true; }
        }
      }

      // Preserve deleted meters in billing history (marked removed) for audit safety
      for (const id of Object.keys(mb)) {
        if (!activeIds.has(id) && !mb[id].removed) {
          mb[id] = { ...mb[id], removed: true };
          changed = true;
        }
      }

      return { meterBilling: mb, changed };
    };

    const summarizeMeters = (meta, globalCfg) => {
      const defaultPrice = Number.isFinite(Number(globalCfg.pricePerMeterYear)) ? Number(globalCfg.pricePerMeterYear) : 1;
      const unitPrice = (meta && meta.customPrice !== null && meta.customPrice !== undefined && meta.customPrice !== '' && Number.isFinite(Number(meta.customPrice)))
        ? Math.max(0, Number(meta.customPrice))
        : defaultPrice;

      if (!meta || meta.isPro) return { meters: [], dueCount: 0, dueUsd: 0, trialMeters: [], unitPrice: 0 };
      const now = Date.now();
      const trialDays = Math.max(1, Number(globalCfg.trialDays) || 30);
      const mb = (meta.meterBilling && typeof meta.meterBilling === 'object') ? meta.meterBilling : {};
      const meters = [];
      const trialMeters = [];
      let dueCount = 0;

      for (const [id, info] of Object.entries(mb)) {
        if (info.removed) continue;
        const exp = Number(info.expiresAt || (now + trialDays * 86400000));
        const daysLeft = Math.ceil((exp - now) / 86400000);
        const expired = daysLeft <= 0 && unitPrice > 0;
        if (expired) dueCount++;
        const item = {
          id,
          title: info.title || id,
          paid: !!info.paid,
          createdAt: Number(info.createdAt || now),
          expiresAt: exp,
          daysLeft,
          expired,
          priceUsd: unitPrice
        };
        meters.push(item);
        if (!expired && !info.paid) trialMeters.push(item);
      }

      const dueUsd = Math.round(dueCount * unitPrice * 100) / 100;
      return { meters, dueCount, dueUsd, trialMeters, unitPrice };
    };

    const touchUserMeta = async (uid, extra = {}) => {
      const existing = (await getUserMeta(uid)) || {
        uid,
        status: 'active',
        expiresAt: null,
        isTrial: true,
        isPro: false,
        customPrice: null,
        meterBilling: {},
        showAdBanner: null,
        showSolarInsight: null,
        aiScanEnabled: true,
        dailyScanLimit: 10,
        note: '',
        createdAt: Date.now()
      };
      const updated = { ...existing, ...extra, lastSeen: Date.now() };
      await KV.put(`meta:${uid}`, JSON.stringify(updated));
      await addToIndex('users:index', uid);
      return updated;
    };

    const userCanShareFamily = (meta, globalCfg) => {
      if (!meta) return false;
      if (meta.isPro) return true;
      const defaultPrice = Number.isFinite(Number(globalCfg && globalCfg.pricePerMeterYear)) ? Number(globalCfg.pricePerMeterYear) : 1;
      const unitPrice = (meta.customPrice !== null && meta.customPrice !== undefined && meta.customPrice !== '' && Number.isFinite(Number(meta.customPrice)))
        ? Math.max(0, Number(meta.customPrice))
        : defaultPrice;
      if (unitPrice <= 0) return true;
      const now = Date.now();
      const mb = (meta.meterBilling && typeof meta.meterBilling === 'object') ? meta.meterBilling : {};
      return Object.values(mb).some(info => info && !info.removed && !!info.paid && Number(info.expiresAt || 0) > now);
    };

    const resolveEffectiveConfig = (globalCfg, meta) => {
      const mSum = summarizeMeters(meta, globalCfg);
      return {
        showAdBanner: meta && typeof meta.showAdBanner === 'boolean' ? meta.showAdBanner : !!globalCfg.showAdBanner,
        adText: globalCfg.adText || DEFAULT_CONFIG.adText,
        adWhatsapp: globalCfg.adWhatsapp || DEFAULT_CONFIG.adWhatsapp,
        showSolarInsight: meta && typeof meta.showSolarInsight === 'boolean' ? meta.showSolarInsight : globalCfg.showSolarInsight !== false,
        announcement: globalCfg.announcement || '',
        aiScanEnabled: meta ? meta.aiScanEnabled !== false : true,
        accountStatus: meta ? meta.status || 'active' : 'active',
        expiresAt: meta ? meta.expiresAt || null : null,
        isTrial: meta && !meta.isPro ? (mSum.trialMeters.length > 0) : false,
        isPro: meta ? !!meta.isPro : false,
        trialDays: globalCfg.trialDays,
        pricePerMeterYear: mSum.unitPrice !== undefined ? mSum.unitPrice : globalCfg.pricePerMeterYear,
        whishNumber: globalCfg.whishNumber,
        supportWhatsapp: globalCfg.supportWhatsapp,
        paymentNote: globalCfg.paymentNote || '',
        meterBilling: mSum.meters,
        dueMetersCount: mSum.dueCount,
        dueAmountUsd: mSum.dueUsd,
        userName: meta ? (meta.name || '') : '',
        userPhone: meta ? (meta.phone || '') : '',
        referralBonusDays: globalCfg.referralBonusDays,
        referralCode: meta ? (meta.referralCode || '') : '',
        referralCount: meta ? (Number(meta.referralCount) || 0) : 0,
        referralBonusDaysTotal: meta ? (Number(meta.referralBonusDaysTotal) || 0) : 0,
        canShareFamily: userCanShareFamily(meta, globalCfg)
      };
    };

    const isAccountBlocked = (meta, globalCfg) => {
      if (!meta || meta.isPro) return null;
      if (meta.status === 'suspended') return 'تم إيقاف هذا الحساب من الإدارة. تواصل معنا للتفعيل.';
      const mSum = summarizeMeters(meta, globalCfg);
      if (mSum.meters.length > 0 && mSum.dueCount >= mSum.meters.length) {
        return `انتهت مهلة التجربة المجانية (${globalCfg.trialDays} يوم). المستحق $${mSum.dueUsd} لسنة كاملة عبر Whish Money على الرقم ${globalCfg.whishNumber}.`;
      }
      return null;
    };

    const getAuthUid = async () => {
      const authHeader = request.headers.get('Authorization') || '';
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      if (!token) return null;
      return await KV.get(`token:${token}`);
    };

    const requireAdmin = () => {
      const expected = String(env.ADMIN_KEY || '').trim();
      if (!expected) return jsonRes({ ok: false, error: 'ADMIN_KEY غير مضاف في إعدادات Cloudflare Secrets' }, 503);
      const got = String(request.headers.get('X-Admin-Key') || '').trim();
      if (!got || got.length !== expected.length) return jsonRes({ ok: false, error: 'كلمة سر الإدارة غير صحيحة' }, 401);
      let diff = 0;
      for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
      if (diff !== 0) return jsonRes({ ok: false, error: 'كلمة سر الإدارة غير صحيحة' }, 401);
      return null;
    };

    const redeemInviteCode = async (rawCode, uid, globalCfg) => {
      const code = String(rawCode || '').trim().toUpperCase();
      if (!code) return { ok: false, error: 'أدخل كود التفعيل' };
      const key = `invite:${code}`;
      const invRaw = await KV.get(key);
      if (!invRaw) return { ok: false, error: 'كود التفعيل غير موجود' };
      const inv = JSON.parse(invRaw);
      if (inv.revoked) return { ok: false, error: 'تم إلغاء هذا الرابط من الإدارة' };
      if (inv.usedBy && inv.usedBy !== uid) return { ok: false, error: 'هذا الرابط أو الكود مستخدم مسبقاً من زبون آخر' };
      if (inv.expiresAt && Date.now() > Number(inv.expiresAt) && inv.usedBy !== uid) {
        return { ok: false, error: 'انتهت مدة صلاحية رابط التفعيل' };
      }
      if (!inv.usedBy) {
        inv.usedBy = uid;
        inv.usedAt = Date.now();
        await KV.put(key, JSON.stringify(inv));
      }
      const existing = await getUserMeta(uid);
      const planDays = inv.planDays !== undefined ? Number(inv.planDays) : globalCfg.trialDays;
      const keepPro = (existing && existing.isPro) || planDays === 0;
      const meta = await touchUserMeta(uid, {
        status: 'active',
        isPro: !!keepPro,
        expiresAt: null,
        isTrial: !keepPro && planDays <= globalCfg.trialDays,
        invitePlanDays: keepPro ? 0 : planDays,
        inviteCode: code,
        name: inv.name || (existing && existing.name) || '',
        phone: inv.phone || (existing && existing.phone) || '',
        note: inv.note || inv.name || (existing && existing.note) || ''
      });
      return { ok: true, invite: inv, meta };
    };

    // 0) Public Remote Config (hides ad banner by default)
    if (path === '/api/config' && request.method === 'GET') {
      const globalCfg = await getGlobalConfig();
      const uid = await getAuthUid();
      const meta = uid ? await getUserMeta(uid) : null;
      return jsonRes({ ok: true, config: resolveEffectiveConfig(globalCfg, meta) });
    }

    // 1) Verify Single-Use Invite Link
    if (path === '/api/invite/verify' && request.method === 'POST') {
      try {
        const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
        const rlKey = `rl:inv:${ip}`;
        const tries = Number(await KV.get(rlKey)) || 0;
        if (tries >= 25) return jsonRes({ ok: false, error: 'محاولات كثيرة. انتظر قليلاً ثم أعد المحاولة.' }, 429);
        await KV.put(rlKey, String(tries + 1), { expirationTtl: 600 });

        const { code } = await request.json();
        const clean = String(code || '').trim().toUpperCase();
        if (!clean) return jsonRes({ ok: false, error: 'كود مفقود' }, 400);
        const invRaw = await KV.get(`invite:${clean}`);
        if (!invRaw) return jsonRes({ ok: false, error: 'الرابط غير صالح' }, 404);
        const inv = JSON.parse(invRaw);
        if (inv.revoked) return jsonRes({ ok: false, error: 'تم إلغاء هذا الرابط' }, 403);
        if (inv.usedBy) return jsonRes({ ok: false, error: 'هذا الرابط تم استخدامه مسبقاً وهو الآن منتهي الصلاحية' }, 403);
        if (inv.expiresAt && Date.now() > Number(inv.expiresAt)) return jsonRes({ ok: false, error: 'انتهت مدة صلاحية الرابط' }, 403);
        return jsonRes({ ok: true, invite: { code: inv.code, planDays: inv.planDays, name: inv.name || '', phone: inv.phone || '', note: inv.note || '' } });
      } catch (e) {
        return jsonRes({ ok: false, error: 'فشل التحقق' }, 500);
      }
    }

    // 2) Redeem Invite Code for logged-in user
    if (path === '/api/invite/redeem' && request.method === 'POST') {
      const uid = await getAuthUid();
      if (!uid) return jsonRes({ ok: false, error: 'سجّل الدخول أولاً' }, 401);
      const globalCfg = await getGlobalConfig();
      const { code } = await request.json();
      const res = await redeemInviteCode(code, uid, globalCfg);
      if (!res.ok) return jsonRes(res, 400);
      return jsonRes({ ok: true, config: resolveEffectiveConfig(globalCfg, res.meta) });
    }

    // 3) Phone + PIN Auth (with SHA-256 PIN hashing & brute-force protection)
    if (path === '/api/auth' && request.method === 'POST') {
      try {
        const globalCfg = await getGlobalConfig();
        const { phone, pin, initialData, inviteCode, refCode } = await request.json();
        const cleanPhone = String(phone || '').replace(/\D/g, '');
        const cleanPin = String(pin || '').trim();
        if (cleanPhone.length < 7 || cleanPin.length < 4) {
          return jsonRes({ ok: false, error: 'أدخل رقم هاتف صحيح ورمز PIN (4 أرقام على الأقل)' }, 400);
        }

        if (await checkLoginRateLimit(cleanPhone)) {
          return jsonRes({ ok: false, error: 'محاولات دخول خاطئة كثيرة. انتظر 15 دقيقة ثم أعد المحاولة.' }, 429);
        }

        const existingRaw = await KV.get(`user:${cleanPhone}`);
        if (existingRaw) {
          const user = JSON.parse(existingRaw);
          const okPin = await verifyPin(user, cleanPin);
          if (!okPin) {
            await bumpLoginFail(cleanPhone);
            return jsonRes({ ok: false, error: 'رمز PIN غير صحيح لهذا الرقم' }, 401);
          }
          await clearLoginFail(cleanPhone);

          // Seamlessly upgrade legacy plaintext PIN to salted SHA-256
          if (!user.pinHash) {
            const salt = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
            user.pinSalt = salt;
            user.pinHash = await hashPin(cleanPin, salt);
            delete user.pin;
            await KV.put(`user:${cleanPhone}`, JSON.stringify(user));
          }

          if (inviteCode) {
            const red = await redeemInviteCode(inviteCode, user.uid, globalCfg);
            if (!red.ok) return jsonRes({ ok: false, error: red.error }, 400);
          }
          let meta = await touchUserMeta(user.uid, { phone: cleanPhone });
          const blocked = isAccountBlocked(meta, globalCfg);
          if (meta.status === 'suspended') return jsonRes({ ok: false, error: blocked }, 403);
          const dataRaw = await KV.get(`data:${user.uid}`);
          let dataObj = dataRaw ? JSON.parse(dataRaw) : null;
          if (dataObj && Array.isArray(dataObj.meters)) {
            const synced = syncMeterBilling(meta, dataObj.meters, globalCfg);
            if (synced.changed) {
              meta = { ...meta, meterBilling: synced.meterBilling };
              await KV.put(`meta:${user.uid}`, JSON.stringify(meta));
            }
          }
          return jsonRes({
            ok: true,
            isNew: false,
            token: user.token,
            shareId: user.shareId,
            phone: cleanPhone,
            config: resolveEffectiveConfig(globalCfg, meta),
            data: dataObj
          });
        }

        const uid = 'u_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
        if (inviteCode) {
          const invRaw = await KV.get(`invite:${String(inviteCode).trim().toUpperCase()}`);
          if (!invRaw) return jsonRes({ ok: false, error: 'رابط التفعيل غير صالح' }, 400);
          const inv = JSON.parse(invRaw);
          if (inv.revoked || inv.usedBy || (inv.expiresAt && Date.now() > Number(inv.expiresAt))) {
            return jsonRes({ ok: false, error: 'رابط التفعيل منتهي الصلاحية أو مستخدم' }, 400);
          }
        }

        const salt = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
        const pinHash = await hashPin(cleanPin, salt);
        const token = 'tk_' + crypto.randomUUID().replace(/-/g, '');
        const shareId = 'sh_' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
        const userObj = { uid, phone: cleanPhone, pinSalt: salt, pinHash, token, shareId, createdAt: Date.now() };
        await KV.put(`user:${cleanPhone}`, JSON.stringify(userObj));
        await KV.put(`token:${token}`, uid);
        await KV.put(`share:${shareId}`, uid);
        if (initialData) await KV.put(`data:${uid}`, JSON.stringify(initialData));

        let meta;
        if (inviteCode) {
          const red = await redeemInviteCode(inviteCode, uid, globalCfg);
          meta = red.ok ? red.meta : await touchUserMeta(uid, { phone: cleanPhone });
        } else {
          meta = await touchUserMeta(uid, { phone: cleanPhone });
        }
        if (refCode) {
          const refRes = await applyReferralBonus(uid, refCode, globalCfg, cleanPhone);
          if (refRes.ok && refRes.newMeta) meta = refRes.newMeta;
        }
        const myRefCode = await ensureReferralCode(uid, meta);
        meta = { ...meta, referralCode: myRefCode };
        return jsonRes({
          ok: true,
          isNew: true,
          token,
          shareId,
          phone: cleanPhone,
          config: resolveEffectiveConfig(globalCfg, meta),
          data: initialData || null
        });
      } catch (e) {
        return jsonRes({ ok: false, error: 'auth_failed' }, 500);
      }
    }

    // 4) Google Sign-In Auth (verifies Google ID token)
    if (path === '/api/auth/google' && request.method === 'POST') {
      try {
        const globalCfg = await getGlobalConfig();
        const { idToken, initialData, inviteCode, refCode } = await request.json();
        if (!idToken) return jsonRes({ ok: false, error: 'idToken مفقود' }, 400);

        const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
        if (!verifyRes.ok) return jsonRes({ ok: false, error: 'تعذّر التحقق من حساب Google' }, 401);
        const payload = await verifyRes.json();
        const EXPECTED_AUD = env.GOOGLE_CLIENT_ID || '841397740024-p4k1suk7p992u2j6ckj0plki9cvhq0eb.apps.googleusercontent.com';
        if (payload.aud !== EXPECTED_AUD || String(payload.email_verified) !== 'true') {
          return jsonRes({ ok: false, error: 'توكن Google غير مخصص لهذا التطبيق' }, 401);
        }
        const sub = payload.sub;
        const email = payload.email || '';
        const name = payload.name || email;
        if (!sub) return jsonRes({ ok: false, error: 'بيانات Google غير مكتملة' }, 401);

        const existingRaw = await KV.get(`guser:${sub}`);
        if (existingRaw) {
          const user = JSON.parse(existingRaw);
          if (inviteCode) {
            const red = await redeemInviteCode(inviteCode, user.uid, globalCfg);
            if (!red.ok) return jsonRes({ ok: false, error: red.error }, 400);
          }
          const meta = await touchUserMeta(user.uid, { email, name });
          if (meta.status === 'suspended') return jsonRes({ ok: false, error: isAccountBlocked(meta, globalCfg) }, 403);
          const dataRaw = await KV.get(`data:${user.uid}`);
          return jsonRes({
            ok: true,
            isNew: false,
            token: user.token,
            shareId: user.shareId,
            phone: email,
            name,
            config: resolveEffectiveConfig(globalCfg, meta),
            data: dataRaw ? JSON.parse(dataRaw) : null
          });
        }

        const uid = 'u_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
        const token = 'tk_' + crypto.randomUUID().replace(/-/g, '');
        const shareId = 'sh_' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
        const userObj = { uid, googleSub: sub, email, name, token, shareId, createdAt: Date.now() };
        await KV.put(`guser:${sub}`, JSON.stringify(userObj));
        await KV.put(`token:${token}`, uid);
        await KV.put(`share:${shareId}`, uid);
        if (initialData) await KV.put(`data:${uid}`, JSON.stringify(initialData));

        let meta;
        if (inviteCode) {
          const red = await redeemInviteCode(inviteCode, uid, globalCfg);
          meta = red.ok ? red.meta : await touchUserMeta(uid, { email, name });
        } else {
          meta = await touchUserMeta(uid, { email, name });
        }
        if (refCode) {
          const refRes = await applyReferralBonus(uid, refCode, globalCfg, email || name);
          if (refRes.ok && refRes.newMeta) meta = refRes.newMeta;
        }
        const myGRefCode = await ensureReferralCode(uid, meta);
        meta = { ...meta, referralCode: myGRefCode };
        return jsonRes({
          ok: true,
          isNew: true,
          token,
          shareId,
          phone: email,
          name,
          config: resolveEffectiveConfig(globalCfg, meta),
          data: initialData || null
        });
      } catch (e) {
        return jsonRes({ ok: false, error: 'google_auth_failed' }, 500);
      }
    }

        // 4b) Referral Info (authenticated)
    if (path === '/api/referral' && request.method === 'GET') {
      const uid = await getAuthUid();
      if (!uid) return jsonRes({ ok: false, error: 'unauthorized' }, 401);
      const globalCfg = await getGlobalConfig();
      const meta = (await getUserMeta(uid)) || {};
      const referralCode = await ensureReferralCode(uid, meta);
      return jsonRes({
        ok: true,
        referralCode,
        referralCount: Number(meta.referralCount) || 0,
        referralBonusDaysTotal: Number(meta.referralBonusDaysTotal) || 0,
        referralBonusDays: globalCfg.referralBonusDays,
        referredBy: !!meta.referredBy
      });
    }

    // 5) Sync User Data (GET / POST with Bearer token)
    if (path === '/api/data') {
      const uid = await getAuthUid();
      if (!uid) return jsonRes({ ok: false, error: 'غير مصرّح' }, 401);
      const globalCfg = await getGlobalConfig();
      let meta = await touchUserMeta(uid);
      if (meta && meta.status === 'suspended') {
        return jsonRes({ ok: false, error: isAccountBlocked(meta, globalCfg), config: resolveEffectiveConfig(globalCfg, meta) }, 403);
      }

      if (request.method === 'GET') {
        const dataRaw = await KV.get(`data:${uid}`);
        const dataObj = dataRaw ? JSON.parse(dataRaw) : null;
        if (dataObj && Array.isArray(dataObj.meters)) {
          const synced = syncMeterBilling(meta, dataObj.meters, globalCfg);
          if (synced.changed) {
            meta = { ...meta, meterBilling: synced.meterBilling };
            await KV.put(`meta:${uid}`, JSON.stringify(meta));
          }
        }
        return jsonRes({
          ok: true,
          config: resolveEffectiveConfig(globalCfg, meta),
          data: dataObj
        });
      }
      if (request.method === 'POST') {
        const rawBody = await request.text();
        if (rawBody.length > 260000) return jsonRes({ ok: false, error: 'حجم البيانات كبير جداً' }, 413);
        const { data } = JSON.parse(rawBody);
        let activeMeta = meta;
        if (activeMeta && data && Array.isArray(data.meters)) {
          const { meterBilling, changed } = syncMeterBilling(activeMeta, data.meters, globalCfg);
          if (changed) {
            if (activeMeta.invitePlanDays === 365) {
              const firstKey = Object.keys(meterBilling).find(k => !meterBilling[k].removed);
              if (firstKey && !meterBilling[firstKey].paid) {
                meterBilling[firstKey] = {
                  ...meterBilling[firstKey],
                  paid: true,
                  expiresAt: Date.now() + 365 * 86400000
                };
              }
              activeMeta = { ...activeMeta, meterBilling, invitePlanDays: globalCfg.trialDays };
            } else {
              activeMeta = { ...activeMeta, meterBilling };
            }
            await KV.put(`meta:${uid}`, JSON.stringify(activeMeta));
          }
        }
        const postBlocked = isAccountBlocked(activeMeta, globalCfg);
        if (postBlocked) return jsonRes({ ok: false, error: postBlocked, config: resolveEffectiveConfig(globalCfg, activeMeta) }, 403);
        await KV.put(`data:${uid}`, JSON.stringify(data));
        return jsonRes({ ok: true, config: resolveEffectiveConfig(globalCfg, activeMeta) });
      }
    }

    // 6) Public Family Live View (?id=shareId) — always permanent & passwordless
    if (path === '/api/live' && request.method === 'GET') {
      const shareId = url.searchParams.get('id') || '';
      if (!shareId) return jsonRes({ ok: false, error: 'معرف مفقود' }, 400);
      const uid = await KV.get(`share:${shareId}`);
      if (!uid) return jsonRes({ ok: false, error: 'الرابط غير موجود' }, 404);
      const globalCfg = await getGlobalConfig();
      const ownerMeta = await getUserMeta(uid);
      if (!userCanShareFamily(ownerMeta, globalCfg)) {
        return jsonRes({ ok: false, locked: true, error: 'رابط العيلة متاح فقط بعد تفعيل الاشتراك المدفوع.' }, 403);
      }
      const dataRaw = await KV.get(`data:${uid}`);
      if (!dataRaw) return jsonRes({ ok: false, error: 'لا توجد بيانات' }, 404);
      const data = JSON.parse(dataRaw);
      const meter = (data.meters || []).find(m => m.id === data.activeId) || (data.meters || [])[0] || null;
      return jsonRes({ ok: true, meter });
    }

    // 7) AI Meter & Receipt OCR (/api/scan) with strict daily limit (auth + IP fallback)
    if (path === '/api/scan' && request.method === 'POST') {
      try {
        const globalCfg = await getGlobalConfig();
        const uid = await getAuthUid();
        const day = new Date().toISOString().slice(0, 10);

        if (uid) {
          const meta = await getUserMeta(uid);
          if (meta) {
            const blocked = isAccountBlocked(meta, globalCfg);
            if (blocked) return jsonRes({ error: blocked }, 403);
            if (meta.aiScanEnabled === false) return jsonRes({ error: 'ميزة تصوير العداد متوقفة لحسابك.' }, 403);
            const limit = Number(meta.dailyScanLimit) >= 0 ? Number(meta.dailyScanLimit) : 10;
            const countKey = `scan:${uid}:${day}`;
            const curCount = Number(await KV.get(countKey)) || 0;
            if (curCount >= limit) return jsonRes({ error: `وصلت للحد اليومي (${limit} صور). حاول غداً.` }, 429);
            await KV.put(countKey, String(curCount + 1), { expirationTtl: 86400 * 2 });
          }
        } else {
          // Unauthenticated IP fallback cap (prevents Gemini quota abuse)
          const ip = request.headers.get('CF-Connecting-IP') || 'anon';
          const countKey = `scan:ip:${ip}:${day}`;
          const curCount = Number(await KV.get(countKey)) || 0;
          if (curCount >= 3) return jsonRes({ error: 'سجّل الدخول لتصوير المزيد من العدادات (حد الزوار 3 صور/يوم).' }, 429);
          await KV.put(countKey, String(curCount + 1), { expirationTtl: 86400 * 2 });
        }

        const { base64, mimeType, mode } = await request.json();
        if (!base64 || base64.length > 7000000) return jsonRes({ error: 'حجم الصورة غير مناسب' }, 400);

        const prompt = mode === 'receipt'
          ? 'Read this Lebanese private generator electricity receipt. Return ONLY valid JSON: {"title":"string","currentMeter":number,"fixedFee":number,"kwhPrice":number}. If kwhPrice is not printed, calculate (billBeforeDiscount - fixedFee) / consumptionKwh rounded to 3 decimals.'
          : 'Read the numeric kWh reading on this electricity meter display (even if rotated vertically like AFDM588-1; ignore the red tenth digit after the whole kWh digits). Return ONLY valid JSON: {"meter":number}. If unreadable return {"meter":null}.';

        const models = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'];
        let lastErr = 'scan_failed';

        for (const model of models) {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 8000);
          try {
            const res = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`,
              {
                method: 'POST',
                signal: ctrl.signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mimeType || 'image/jpeg', data: base64 } }] }],
                  generationConfig: {
                    responseMimeType: 'application/json',
                    thinkingConfig: { thinkingLevel: 'low' }
                  }
                })
              }
            );
            clearTimeout(timer);
            const data = await res.json();
            const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
            if (text) return new Response(text, { headers: { 'Content-Type': 'application/json', ...cors, ...secHeaders } });
            if (data?.error?.message) lastErr = data.error.message;
          } catch (err) {
            clearTimeout(timer);
            lastErr = err?.name === 'AbortError' ? 'timeout' : 'network_error';
          }
        }
        return jsonRes({ error: lastErr }, 502);
      } catch (e) {
        return jsonRes({ error: 'scan_failed' }, 500);
      }
    }

    // =========================================================================
    // 8) PRIVATE ADMIN ENDPOINTS (Protected by ADMIN_KEY Secret)
    // =========================================================================
    if (path.startsWith('/api/admin/')) {
      const authErr = requireAdmin();
      if (authErr) return authErr;

      const globalCfg = await getGlobalConfig();

      if (path === '/api/admin/overview' && request.method === 'GET') {
        const uids = await getIndex('users:index');
        const users = [];
        for (const uid of uids.slice(0, 200)) {
          const meta = await getUserMeta(uid);
          if (!meta) continue;
          const dRaw = await KV.get(`data:${uid}`);
          let meterCount = 0;
          let metersList = [];
          try {
            if (dRaw) {
              metersList = JSON.parse(dRaw).meters || [];
              meterCount = metersList.length;
            }
          } catch (e) {}
          const synced = syncMeterBilling(meta, metersList, globalCfg);
          const mMeta = synced.changed ? { ...meta, meterBilling: synced.meterBilling, freeTrialGranted: !!meta.freeTrialGranted || Object.keys(synced.meterBilling || {}).length > 0 } : meta;
          if (synced.changed) await KV.put(`meta:${uid}`, JSON.stringify(mMeta));
          const mSum = summarizeMeters(mMeta, globalCfg);
          users.push({
            ...mMeta,
            meterCount,
            meterList: mSum.meters,
            dueMetersCount: mSum.dueCount,
            dueAmountUsd: mSum.dueUsd,
            unitPrice: mSum.unitPrice
          });
        }
        const codes = await getIndex('invites:index');
        const invites = [];
        for (const code of codes.slice(0, 120)) {
          const raw = await KV.get(`invite:${code}`);
          if (raw) invites.push(JSON.parse(raw));
        }
        const payments = await getPayments();
        const referrals = await getReferrals();
        return jsonRes({ ok: true, config: globalCfg, users, invites, payments, referrals });
      }

      if (path === '/api/admin/config' && request.method === 'POST') {
        const body = await request.json();
        const next = {
          showAdBanner: typeof body.showAdBanner === 'boolean' ? body.showAdBanner : globalCfg.showAdBanner,
          adText: typeof body.adText === 'string' ? body.adText.slice(0, 140) : globalCfg.adText,
          adWhatsapp: typeof body.adWhatsapp === 'string' ? body.adWhatsapp.slice(0, 180) : globalCfg.adWhatsapp,
          showSolarInsight: typeof body.showSolarInsight === 'boolean' ? body.showSolarInsight : globalCfg.showSolarInsight,
          announcement: typeof body.announcement === 'string' ? body.announcement.slice(0, 240) : globalCfg.announcement,
          trialDays: body.trialDays !== undefined ? Math.max(0, Math.min(365, Number(body.trialDays) || 0)) : globalCfg.trialDays,
          pricePerMeterYear: body.pricePerMeterYear !== undefined ? Math.max(0, Number(body.pricePerMeterYear) || 0) : globalCfg.pricePerMeterYear,
          whishNumber: typeof body.whishNumber === 'string' ? body.whishNumber.trim().slice(0, 30) : globalCfg.whishNumber,
          supportWhatsapp: typeof body.supportWhatsapp === 'string' ? body.supportWhatsapp.replace(/\D/g, '').slice(0, 20) : globalCfg.supportWhatsapp,
          paymentNote: typeof body.paymentNote === 'string' ? body.paymentNote.slice(0, 220) : globalCfg.paymentNote,
          referralBonusDays: body.referralBonusDays !== undefined ? Math.max(0, Math.min(365, Number(body.referralBonusDays) || 0)) : globalCfg.referralBonusDays
        };
        await KV.put('config:global', JSON.stringify(next));
        return jsonRes({ ok: true, config: next });
      }

      if (path === '/api/admin/user' && request.method === 'POST') {
        const body = await request.json();
        const uid = String(body.uid || '').trim();
        if (!uid) return jsonRes({ ok: false, error: 'uid مفقود' }, 400);
        const cur = await getUserMeta(uid);
        if (!cur) return jsonRes({ ok: false, error: 'المستخدم غير موجود' }, 404);
        const patch = {};

        if (body.status === 'active' || body.status === 'suspended') patch.status = body.status;
        if (typeof body.isPro === 'boolean') {
          patch.isPro = body.isPro;
          if (body.isPro) { patch.expiresAt = null; patch.isTrial = false; patch.status = 'active'; }
        }
        if (body.showAdBanner === null || typeof body.showAdBanner === 'boolean') patch.showAdBanner = body.showAdBanner;
        if (body.showSolarInsight === null || typeof body.showSolarInsight === 'boolean') patch.showSolarInsight = body.showSolarInsight;
        if (typeof body.aiScanEnabled === 'boolean') patch.aiScanEnabled = body.aiScanEnabled;
        if (Number.isFinite(Number(body.dailyScanLimit)) && Number(body.dailyScanLimit) >= 0) patch.dailyScanLimit = Math.round(Number(body.dailyScanLimit));
        if (typeof body.name === 'string') patch.name = body.name.trim().slice(0, 80);
        if (typeof body.phone === 'string') patch.phone = body.phone.replace(/\D/g, '').slice(0, 20);
        if (typeof body.note === 'string') patch.note = body.note.slice(0, 160);
        if (body.customPrice === null || body.customPrice === '') patch.customPrice = null;
        else if (body.customPrice !== undefined && Number.isFinite(Number(body.customPrice)) && Number(body.customPrice) >= 0) {
          patch.customPrice = Number(body.customPrice);
        }

        const mb = (cur.meterBilling && typeof cur.meterBilling === 'object') ? { ...cur.meterBilling } : {};
        if (body.payMeterId) {
          const mCur = mb[body.payMeterId] || { createdAt: Date.now(), expiresAt: Date.now(), paid: false, title: body.payMeterId };
          if (body.resetMeterTrial) {
            mb[body.payMeterId] = { ...mCur, paid: false, expiresAt: Date.now() + globalCfg.trialDays * 86400000 };
          } else if (body.setMeterExpiry) {
            const ts = Date.parse(body.setMeterExpiry + 'T23:59:59Z');
            if (!isNaN(ts)) {
              mb[body.payMeterId] = {
                ...mCur,
                expiresAt: ts,
                paid: typeof body.markPaid === 'boolean' ? body.markPaid : true
              };
            }
          } else if (Number(body.addDays) > 0) {
            const base = mCur.expiresAt && Number(mCur.expiresAt) > Date.now() ? Number(mCur.expiresAt) : Date.now();
            const isPaidNow = typeof body.markPaid === 'boolean' ? body.markPaid : true;
            mb[body.payMeterId] = {
              ...mCur,
              paid: isPaidNow,
              expiresAt: base + Number(body.addDays) * 86400000
            };
            if (isPaidNow && body.recordPayment !== false) {
              const uPrice = (cur.customPrice !== null && cur.customPrice !== undefined && cur.customPrice !== '' && Number.isFinite(Number(cur.customPrice)))
                ? Math.max(0, Number(cur.customPrice))
                : globalCfg.pricePerMeterYear;
              const amt = body.amountUsd !== undefined ? Number(body.amountUsd) : uPrice;
              if (amt > 0) {
                await logPayment({
                  uid,
                  name: cur.name || '',
                  phone: cur.phone || '',
                  meterId: body.payMeterId,
                  meterTitle: mCur.title || body.payMeterId,
                  amountUsd: amt,
                  days: Number(body.addDays),
                  method: body.method || 'whish',
                  note: body.paymentNote || ''
                });
              }
            }
          } else if (typeof body.markPaid === 'boolean') {
            mb[body.payMeterId] = { ...mCur, paid: body.markPaid };
          }
          patch.meterBilling = mb;
          patch.isTrial = false;
        } else if (body.clearExpiry) {
          patch.expiresAt = null;
          patch.isTrial = false;
        } else if (Number(body.addDays) > 0) {
          for (const k of Object.keys(mb)) {
            if (mb[k].removed) continue;
            const mCur = mb[k];
            const base = mCur.expiresAt && Number(mCur.expiresAt) > Date.now() ? Number(mCur.expiresAt) : Date.now();
            mb[k] = { ...mCur, paid: true, expiresAt: base + Number(body.addDays) * 86400000 };
          }
          patch.meterBilling = mb;
          patch.isTrial = false;
        }

        const updated = { ...cur, ...patch };
        await KV.put(`meta:${uid}`, JSON.stringify(updated));
        return jsonRes({ ok: true, user: updated });
      }

      if (path === '/api/admin/invite' && request.method === 'POST') {
        const body = await request.json();
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let code = '';
        for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
        const validHours = Math.max(1, Math.min(720, Number(body.validHours) || 24));
        const planDays = body.planDays !== undefined ? Math.max(0, Math.min(3650, Number(body.planDays))) : globalCfg.trialDays;
        const rawPhone = String(body.phone || '').replace(/\D/g, '');
        const cleanName = String(body.name || body.note || '').trim().slice(0, 80);
        const inv = {
          code,
          name: cleanName,
          phone: rawPhone,
          note: String(body.note || cleanName || '').slice(0, 120),
          planDays,
          createdAt: Date.now(),
          expiresAt: Date.now() + validHours * 3600000,
          usedBy: null,
          usedAt: null,
          revoked: false
        };
        await KV.put(`invite:${code}`, JSON.stringify(inv));
        await addToIndex('invites:index', code);
        return jsonRes({ ok: true, invite: inv });
      }

      if (path === '/api/admin/payment' && request.method === 'POST') {
        const body = await request.json();
        const uid = String(body.uid || '').trim();
        const meta = uid ? await getUserMeta(uid) : null;
        const rec = await logPayment({
          uid,
          name: body.name || (meta && meta.name) || '',
          phone: body.phone || (meta && meta.phone) || '',
          meterId: body.meterId || '',
          meterTitle: body.meterTitle || 'دفعة يدوية',
          amountUsd: Number(body.amountUsd) || 0,
          days: Number(body.days) || 365,
          method: body.method || 'whish',
          note: body.note || ''
        });
        return jsonRes({ ok: true, payment: rec });
      }

      if (path === '/api/admin/payment/delete' && request.method === 'POST') {
        const { id } = await request.json();
        const arr = await getPayments();
        const next = arr.filter(p => p.id !== String(id || ''));
        await KV.put('payments:log', JSON.stringify(next));
        return jsonRes({ ok: true });
      }

      if (path === '/api/admin/invite/revoke' && request.method === 'POST') {
        const { code } = await request.json();
        const clean = String(code || '').trim().toUpperCase();
        const raw = await KV.get(`invite:${clean}`);
        if (!raw) return jsonRes({ ok: false, error: 'الكود غير موجود' }, 404);
        const inv = JSON.parse(raw);
        inv.revoked = true;
        await KV.put(`invite:${clean}`, JSON.stringify(inv));
        return jsonRes({ ok: true, invite: inv });
      }
    }

    return jsonRes({ ok: false, error: 'Not Found' }, 404);
  }
};
