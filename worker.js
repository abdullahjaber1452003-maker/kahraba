export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key'
    };
    const jsonRes = (obj, status = 200) =>
      new Response(JSON.stringify(obj), {
        status,
        headers: { 'Content-Type': 'application/json', ...cors }
      });

    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });

    const url = new URL(request.url);
    const path = url.pathname;
    const KV = env.KAHRABA_KV;

    const DEFAULT_CONFIG = {
      showAdBanner: false,
      adText: 'أعلن عن الطاقة الشمسية أو خدماتك هنا',
      adWhatsapp: 'https://wa.me/96171036413',
      showSolarInsight: true,
      announcement: ''
    };

    const getGlobalConfig = async () => {
      try {
        const raw = await KV.get('config:global');
        return raw ? { ...DEFAULT_CONFIG, ...JSON.parse(raw) } : { ...DEFAULT_CONFIG };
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

    const getUserMeta = async (uid) => {
      try {
        const raw = await KV.get(`meta:${uid}`);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        return null;
      }
    };

    const TRIAL_DAYS = 30;
    const YEARLY_USD_PER_METER = 1;
    const WHISH_NUMBER = '79117048';

    const syncMeterBilling = (meta, meters) => {
      const now = Date.now();
      const mb = (meta && meta.meterBilling && typeof meta.meterBilling === 'object') ? { ...meta.meterBilling } : {};
      let changed = false;
      const list = Array.isArray(meters) ? meters : [];
      for (const m of list) {
        if (!m || !m.id) continue;
        const title = (m.settings && m.settings.title) ? String(m.settings.title).slice(0, 60) : '';
        if (!mb[m.id]) {
          // Every meter (1st, 2nd, etc.) gets its own 30-day free trial
          mb[m.id] = {
            createdAt: now,
            expiresAt: now + TRIAL_DAYS * 86400000,
            paid: false,
            title
          };
          changed = true;
        } else if (title && mb[m.id].title !== title) {
          mb[m.id] = { ...mb[m.id], title };
          changed = true;
        }
      }
      return { meterBilling: mb, changed };
    };

    const summarizeMeters = (meta) => {
      if (!meta || meta.isPro) return { meters: [], dueCount: 0, dueUsd: 0, trialMeters: [] };
      const now = Date.now();
      const mb = (meta.meterBilling && typeof meta.meterBilling === 'object') ? meta.meterBilling : {};
      const meters = [];
      const trialMeters = [];
      let dueCount = 0;
      for (const [id, info] of Object.entries(mb)) {
        const exp = Number(info.expiresAt || (now + TRIAL_DAYS * 86400000));
        const daysLeft = Math.ceil((exp - now) / 86400000);
        const expired = daysLeft <= 0;
        if (expired) dueCount++;
        const item = {
          id,
          title: info.title || id,
          paid: !!info.paid,
          expiresAt: exp,
          daysLeft,
          expired
        };
        meters.push(item);
        if (!expired && !info.paid) trialMeters.push(item);
      }
      return { meters, dueCount, dueUsd: dueCount * YEARLY_USD_PER_METER, trialMeters };
    };

    const touchUserMeta = async (uid, extra = {}) => {
      const existing = (await getUserMeta(uid)) || {
        uid,
        status: 'active',
        expiresAt: null,
        isTrial: true,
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

    const resolveEffectiveConfig = (globalCfg, meta) => {
      const mSum = summarizeMeters(meta);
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
        trialDays: TRIAL_DAYS,
        pricePerMeterYear: YEARLY_USD_PER_METER,
        whishNumber: WHISH_NUMBER,
        meterBilling: mSum.meters,
        dueMetersCount: mSum.dueCount,
        dueAmountUsd: mSum.dueUsd
      };
    };

    const isAccountBlocked = (meta) => {
      if (!meta || meta.isPro) return null;
      if (meta.status === 'suspended') return 'تم إيقاف هذا الحساب من الإدارة. تواصل معنا للتفعيل.';
      const mSum = summarizeMeters(meta);
      if (mSum.meters.length > 0 && mSum.dueCount >= mSum.meters.length) {
        return `انتهت مهلة الشهر المجاني. اشتراك سنة كاملة ($${mSum.dueUsd} = $1 × ${mSum.dueCount} عداد) عبر Whish Money على الرقم ${WHISH_NUMBER}.`;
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

    const redeemInviteCode = async (rawCode, uid) => {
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
      const planDays = inv.planDays !== undefined ? Number(inv.planDays) : TRIAL_DAYS;
      const isProInvite = planDays === 0;
      const meta = await touchUserMeta(uid, {
        status: 'active',
        isPro: isProInvite ? true : false,
        expiresAt: null,
        isTrial: planDays === TRIAL_DAYS,
        invitePlanDays: planDays,
        inviteCode: code,
        name: inv.name || '',
        phone: inv.phone || '',
        note: inv.note || inv.name || ''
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

    // 1) Verify Invite Link/Code (public check before login)
    if (path === '/api/invite/verify' && request.method === 'POST') {
      try {
        const { code } = await request.json();
        const clean = String(code || '').trim().toUpperCase();
        if (!clean) return jsonRes({ ok: false, error: 'الكود مفقود' }, 400);
        const invRaw = await KV.get(`invite:${clean}`);
        if (!invRaw) return jsonRes({ ok: false, error: 'رابط التفعيل غير صالح' }, 404);
        const inv = JSON.parse(invRaw);
        if (inv.revoked) return jsonRes({ ok: false, error: 'تم إلغاء هذا الرابط' }, 403);
        if (inv.usedBy) return jsonRes({ ok: false, error: 'هذا الرابط استُخدم مسبقاً ولا يمكن فتحه عند شخص آخر' }, 403);
        if (inv.expiresAt && Date.now() > Number(inv.expiresAt)) return jsonRes({ ok: false, error: 'انتهت مدة صلاحية هذا الرابط' }, 403);
        return jsonRes({ ok: true, valid: true, planDays: inv.planDays || 0, expiresAt: inv.expiresAt, note: inv.note || '' });
      } catch (e) {
        return jsonRes({ ok: false, error: 'تعذّر التحقق من الكود' }, 500);
      }
    }

    // 2) Redeem Invite Code for Logged-in User
    if (path === '/api/invite/redeem' && request.method === 'POST') {
      const uid = await getAuthUid();
      if (!uid) return jsonRes({ ok: false, error: 'سجّل الدخول أولاً' }, 401);
      const { code } = await request.json();
      const res = await redeemInviteCode(code, uid);
      if (!res.ok) return jsonRes(res, 403);
      const globalCfg = await getGlobalConfig();
      return jsonRes({ ok: true, config: resolveEffectiveConfig(globalCfg, res.meta) });
    }

    // 3) Phone + PIN Auth
    if (path === '/api/auth' && request.method === 'POST') {
      try {
        const { phone, pin, initialData, inviteCode } = await request.json();
        const cleanPhone = String(phone || '').replace(/\D/g, '');
        const cleanPin = String(pin || '').trim();
        if (cleanPhone.length < 6 || cleanPin.length < 4) {
          return jsonRes({ ok: false, error: 'رقم الهاتف أو الرمز السري غير صالح' }, 400);
        }
        const userKey = `user:phone:${cleanPhone}`;
        const existingRaw = await KV.get(userKey);
        if (existingRaw) {
          const user = JSON.parse(existingRaw);
          if (user.pin !== cleanPin) {
            return jsonRes({ ok: false, error: 'الرمز السري غير صحيح' }, 401);
          }
          let meta = await touchUserMeta(user.uid, { phone: cleanPhone, shareId: user.shareId, provider: 'phone' });
          if (inviteCode) {
            const red = await redeemInviteCode(inviteCode, user.uid);
            if (!red.ok) return jsonRes(red, 403);
            meta = red.meta;
          }
          const blocked = isAccountBlocked(meta);
          const dataRaw = await KV.get(`data:${user.uid}`);
          const globalCfg = await getGlobalConfig();
          return jsonRes({
            ok: true,
            isNew: false,
            token: user.token,
            shareId: user.shareId,
            blocked: blocked || null,
            config: resolveEffectiveConfig(globalCfg, meta),
            data: dataRaw ? JSON.parse(dataRaw) : null
          });
        }

        const uid = 'u_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
        if (inviteCode) {
          const invRaw = await KV.get(`invite:${String(inviteCode).trim().toUpperCase()}`);
          if (!invRaw) return jsonRes({ ok: false, error: 'كود التفعيل غير صالح' }, 403);
          const inv = JSON.parse(invRaw);
          if (inv.revoked || inv.usedBy || (inv.expiresAt && Date.now() > Number(inv.expiresAt))) {
            return jsonRes({ ok: false, error: 'هذا الرابط غير متاح أو مستخدم مسبقاً' }, 403);
          }
        }
        const token = 'tk_' + crypto.randomUUID().replace(/-/g, '');
        const shareId = 'sh_' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
        const userObj = { uid, phone: cleanPhone, pin: cleanPin, token, shareId, createdAt: Date.now() };
        await KV.put(userKey, JSON.stringify(userObj));
        await KV.put(`token:${token}`, uid);
        await KV.put(`share:${shareId}`, uid);
        if (initialData) await KV.put(`data:${uid}`, JSON.stringify(initialData));
        let meta = await touchUserMeta(uid, { phone: cleanPhone, shareId, provider: 'phone', createdAt: Date.now() });
        if (inviteCode) {
          const red = await redeemInviteCode(inviteCode, uid);
          if (red.ok) meta = red.meta;
        }
        const globalCfg = await getGlobalConfig();

        return jsonRes({
          ok: true,
          isNew: true,
          token,
          shareId,
          config: resolveEffectiveConfig(globalCfg, meta),
          data: initialData || null
        });
      } catch (e) {
        return jsonRes({ ok: false, error: 'خطأ في الخادم' }, 500);
      }
    }

    // 4) Google Sign-In Auth (verifies Google ID token)
    if (path === '/api/auth/google' && request.method === 'POST') {
      try {
        const { idToken, initialData, inviteCode } = await request.json();
        if (!idToken) return jsonRes({ ok: false, error: 'رمز Google مفقود' }, 400);

        const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
        if (!verifyRes.ok) return jsonRes({ ok: false, error: 'فشل التحقق من حساب Google' }, 401);
        const profile = await verifyRes.json();
        if (env.GOOGLE_CLIENT_ID && profile.aud !== env.GOOGLE_CLIENT_ID) {
          return jsonRes({ ok: false, error: 'Client ID غير مطابق' }, 401);
        }
        const sub = profile.sub;
        const email = profile.email || '';
        const name = profile.name || '';
        if (!sub) return jsonRes({ ok: false, error: 'بيانات Google غير مكتملة' }, 401);

        const userKey = `user:google:${sub}`;
        const existingRaw = await KV.get(userKey);
        if (existingRaw) {
          const user = JSON.parse(existingRaw);
          let meta = await touchUserMeta(user.uid, { email: user.email || email, name: user.name || name, shareId: user.shareId, provider: 'google' });
          if (inviteCode) {
            const red = await redeemInviteCode(inviteCode, user.uid);
            if (!red.ok) return jsonRes(red, 403);
            meta = red.meta;
          }
          const dataRaw = await KV.get(`data:${user.uid}`);
          const globalCfg = await getGlobalConfig();
          return jsonRes({
            ok: true,
            isNew: false,
            token: user.token,
            shareId: user.shareId,
            email: user.email || email,
            name: user.name || name,
            blocked: isAccountBlocked(meta),
            config: resolveEffectiveConfig(globalCfg, meta),
            data: dataRaw ? JSON.parse(dataRaw) : null
          });
        }

        const uid = 'u_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
        const token = 'tk_' + crypto.randomUUID().replace(/-/g, '');
        const shareId = 'sh_' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
        const userObj = { uid, googleSub: sub, email, name, token, shareId, createdAt: Date.now() };
        await KV.put(userKey, JSON.stringify(userObj));
        await KV.put(`token:${token}`, uid);
        await KV.put(`share:${shareId}`, uid);
        if (initialData) await KV.put(`data:${uid}`, JSON.stringify(initialData));
        let meta = await touchUserMeta(uid, { email, name, shareId, provider: 'google', createdAt: Date.now() });
        if (inviteCode) {
          const red = await redeemInviteCode(inviteCode, uid);
          if (red.ok) meta = red.meta;
        }
        const globalCfg = await getGlobalConfig();

        return jsonRes({
          ok: true,
          isNew: true,
          token,
          shareId,
          email,
          name,
          config: resolveEffectiveConfig(globalCfg, meta),
          data: initialData || null
        });
      } catch (e) {
        return jsonRes({ ok: false, error: 'خطأ في تسجيل دخول Google' }, 500);
      }
    }

    // 5) Sync User Data (GET / POST with Bearer token)
    if (path === '/api/data') {
      const uid = await getAuthUid();
      if (!uid) return jsonRes({ ok: false, error: 'غير مصرح' }, 401);
      const meta = await touchUserMeta(uid);
      const globalCfg = await getGlobalConfig();
      const blocked = isAccountBlocked(meta);

      if (request.method === 'GET') {
        const dataRaw = await KV.get(`data:${uid}`);
        return jsonRes({
          ok: true,
          shareId: meta.shareId || null,
          blocked,
          config: resolveEffectiveConfig(globalCfg, meta),
          data: dataRaw ? JSON.parse(dataRaw) : null
        });
      }
      if (request.method === 'POST') {
        const { data } = await request.json();
        let activeMeta = meta;
        if (activeMeta && data && Array.isArray(data.meters)) {
          const { meterBilling, changed } = syncMeterBilling(activeMeta, data.meters);
          if (changed) {
            // If invite was pre-paid 365 days, apply it only to the FIRST meter
            if (activeMeta.invitePlanDays === 365) {
              const firstKey = Object.keys(meterBilling)[0];
              if (firstKey && !meterBilling[firstKey].paid) {
                meterBilling[firstKey] = {
                  ...meterBilling[firstKey],
                  paid: true,
                  expiresAt: Date.now() + 365 * 86400000
                };
              }
              activeMeta = { ...activeMeta, meterBilling, invitePlanDays: TRIAL_DAYS };
            } else {
              activeMeta = { ...activeMeta, meterBilling };
            }
            await KV.put(`meta:${uid}`, JSON.stringify(activeMeta));
          }
        }
        const postBlocked = isAccountBlocked(activeMeta);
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
      const dataRaw = await KV.get(`data:${uid}`);
      if (!dataRaw) return jsonRes({ ok: false, error: 'لا توجد بيانات' }, 404);
      const data = JSON.parse(dataRaw);
      const meter = (data.meters || []).find(m => m.id === data.activeId) || (data.meters || [])[0] || null;
      return jsonRes({ ok: true, meter });
    }

    // 7) AI Meter & Receipt OCR (/api/scan) with per-user daily limit
    if (path === '/api/scan' && request.method === 'POST') {
      try {
        const uid = await getAuthUid();
        if (uid) {
          const meta = await getUserMeta(uid);
          if (meta) {
            const blocked = isAccountBlocked(meta);
            if (blocked) return jsonRes({ error: blocked }, 403);
            if (meta.aiScanEnabled === false) return jsonRes({ error: 'ميزة تصوير العداد متوقفة لحسابك.' }, 403);
            const limit = Number(meta.dailyScanLimit) || 10;
            const day = new Date().toISOString().slice(0, 10);
            const countKey = `scan:${uid}:${day}`;
            const curCount = Number(await KV.get(countKey)) || 0;
            if (curCount >= limit) return jsonRes({ error: `وصلت للحد اليومي (${limit} صور). حاول غداً.` }, 429);
            await KV.put(countKey, String(curCount + 1), { expirationTtl: 86400 * 2 });
          }
        }

        const { base64, mimeType, mode } = await request.json();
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
            if (text) return new Response(text, { headers: { 'Content-Type': 'application/json', ...cors } });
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

      if (path === '/api/admin/overview' && request.method === 'GET') {
        const config = await getGlobalConfig();
        const uids = await getIndex('users:index');
        const users = [];
        for (const uid of uids.slice(0, 150)) {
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
          const synced = syncMeterBilling(meta, metersList);
          const mMeta = synced.changed ? { ...meta, meterBilling: synced.meterBilling } : meta;
          if (synced.changed) await KV.put(`meta:${uid}`, JSON.stringify(mMeta));
          const mSum = summarizeMeters(mMeta);
          users.push({
            ...mMeta,
            meterCount,
            meterList: mSum.meters,
            dueMetersCount: mSum.dueCount,
            dueAmountUsd: mSum.dueUsd
          });
        }
        const codes = await getIndex('invites:index');
        const invites = [];
        for (const code of codes.slice(0, 100)) {
          const raw = await KV.get(`invite:${code}`);
          if (raw) invites.push(JSON.parse(raw));
        }
        return jsonRes({ ok: true, config, users, invites });
      }

      if (path === '/api/admin/config' && request.method === 'POST') {
        const body = await request.json();
        const cur = await getGlobalConfig();
        const next = {
          showAdBanner: typeof body.showAdBanner === 'boolean' ? body.showAdBanner : cur.showAdBanner,
          adText: typeof body.adText === 'string' ? body.adText.slice(0, 120) : cur.adText,
          adWhatsapp: typeof body.adWhatsapp === 'string' ? body.adWhatsapp.slice(0, 180) : cur.adWhatsapp,
          showSolarInsight: typeof body.showSolarInsight === 'boolean' ? body.showSolarInsight : cur.showSolarInsight,
          announcement: typeof body.announcement === 'string' ? body.announcement.slice(0, 200) : cur.announcement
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
        if (typeof body.isPro === 'boolean') { patch.isPro = body.isPro; if (body.isPro) { patch.expiresAt = null; patch.isTrial = false; patch.status = 'active'; } }
        if (body.showAdBanner === null || typeof body.showAdBanner === 'boolean') patch.showAdBanner = body.showAdBanner;
        if (body.showSolarInsight === null || typeof body.showSolarInsight === 'boolean') patch.showSolarInsight = body.showSolarInsight;
        if (typeof body.aiScanEnabled === 'boolean') patch.aiScanEnabled = body.aiScanEnabled;
        if (Number.isFinite(Number(body.dailyScanLimit)) && Number(body.dailyScanLimit) >= 0) patch.dailyScanLimit = Math.round(Number(body.dailyScanLimit));
        if (typeof body.note === 'string') patch.note = body.note.slice(0, 120);
        if (body.payMeterId && Number(body.addDays) > 0) {
          const mb = (cur.meterBilling && typeof cur.meterBilling === 'object') ? { ...cur.meterBilling } : {};
          const mCur = mb[body.payMeterId] || { createdAt: Date.now(), expiresAt: Date.now(), paid: false, title: body.payMeterId };
          const base = mCur.expiresAt && Number(mCur.expiresAt) > Date.now() ? Number(mCur.expiresAt) : Date.now();
          mb[body.payMeterId] = { ...mCur, paid: true, expiresAt: base + Number(body.addDays) * 86400000 };
          patch.meterBilling = mb;
          patch.isTrial = false;
        } else if (body.clearExpiry) {
          patch.expiresAt = null;
          patch.isTrial = false;
        } else if (Number(body.addDays) > 0) {
          // Extend all meters by addDays
          const mb = (cur.meterBilling && typeof cur.meterBilling === 'object') ? { ...cur.meterBilling } : {};
          for (const k of Object.keys(mb)) {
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
        const planDays = body.planDays !== undefined ? Math.max(0, Math.min(3650, Number(body.planDays))) : TRIAL_DAYS;
        const rawPhone = String(body.phone || '').replace(/\D/g, '');
        const cleanName = String(body.name || body.note || '').trim().slice(0, 80);
        const inv = {
          code,
          name: cleanName,
          phone: rawPhone,
          note: cleanName,
          validHours,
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

    return new Response('Kahraba Worker OK', { headers: cors });
  }
};
