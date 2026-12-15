export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    };
    const jsonRes = (obj, status = 200) =>
      new Response(JSON.stringify(obj), {
        status,
        headers: { 'Content-Type': 'application/json', ...cors }
      });

    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });

    const url = new URL(request.url);
    const path = url.pathname;

    // 1) Phone + PIN Auth
    if (path === '/api/auth' && request.method === 'POST') {
      try {
        const { phone, pin, initialData } = await request.json();
        const cleanPhone = String(phone || '').replace(/\D/g, '');
        const cleanPin = String(pin || '').trim();
        if (cleanPhone.length < 6 || cleanPin.length < 4) {
          return jsonRes({ ok: false, error: 'رقم الهاتف أو الرمز السري غير صالح' }, 400);
        }
        const userKey = `user:phone:${cleanPhone}`;
        const existingRaw = await env.KAHRABA_KV.get(userKey);
        if (existingRaw) {
          const user = JSON.parse(existingRaw);
          if (user.pin !== cleanPin) {
            return jsonRes({ ok: false, error: 'الرمز السري غير صحيح' }, 401);
          }
          const dataRaw = await env.KAHRABA_KV.get(`data:${user.uid}`);
          return jsonRes({
            ok: true,
            isNew: false,
            token: user.token,
            shareId: user.shareId,
            data: dataRaw ? JSON.parse(dataRaw) : null
          });
        }

        const uid = 'u_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
        const token = 'tk_' + crypto.randomUUID().replace(/-/g, '');
        const shareId = 'sh_' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
        const userObj = { uid, phone: cleanPhone, pin: cleanPin, token, shareId, createdAt: Date.now() };
        await env.KAHRABA_KV.put(userKey, JSON.stringify(userObj));
        await env.KAHRABA_KV.put(`token:${token}`, uid);
        await env.KAHRABA_KV.put(`share:${shareId}`, uid);
        if (initialData) await env.KAHRABA_KV.put(`data:${uid}`, JSON.stringify(initialData));

        return jsonRes({ ok: true, isNew: true, token, shareId, data: initialData || null });
      } catch (e) {
        return jsonRes({ ok: false, error: 'خطأ في الخادم' }, 500);
      }
    }

    // 2) Google Sign-In Auth (verifies Google ID token)
    if (path === '/api/auth/google' && request.method === 'POST') {
      try {
        const { idToken, initialData } = await request.json();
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
        const existingRaw = await env.KAHRABA_KV.get(userKey);
        if (existingRaw) {
          const user = JSON.parse(existingRaw);
          const dataRaw = await env.KAHRABA_KV.get(`data:${user.uid}`);
          return jsonRes({
            ok: true,
            isNew: false,
            token: user.token,
            shareId: user.shareId,
            email: user.email || email,
            name: user.name || name,
            data: dataRaw ? JSON.parse(dataRaw) : null
          });
        }

        const uid = 'u_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
        const token = 'tk_' + crypto.randomUUID().replace(/-/g, '');
        const shareId = 'sh_' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
        const userObj = { uid, googleSub: sub, email, name, token, shareId, createdAt: Date.now() };
        await env.KAHRABA_KV.put(userKey, JSON.stringify(userObj));
        await env.KAHRABA_KV.put(`token:${token}`, uid);
        await env.KAHRABA_KV.put(`share:${shareId}`, uid);
        if (initialData) await env.KAHRABA_KV.put(`data:${uid}`, JSON.stringify(initialData));

        return jsonRes({ ok: true, isNew: true, token, shareId, email, name, data: initialData || null });
      } catch (e) {
        return jsonRes({ ok: false, error: 'خطأ في تسجيل دخول Google' }, 500);
      }
    }

    // 3) Sync User Data (GET / POST with Bearer token)
    if (path === '/api/data') {
      const authHeader = request.headers.get('Authorization') || '';
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      if (!token) return jsonRes({ ok: false, error: 'غير مصرح' }, 401);
      const uid = await env.KAHRABA_KV.get(`token:${token}`);
      if (!uid) return jsonRes({ ok: false, error: 'انتهت الجلسة' }, 401);

      if (request.method === 'GET') {
        const dataRaw = await env.KAHRABA_KV.get(`data:${uid}`);
        return jsonRes({ ok: true, data: dataRaw ? JSON.parse(dataRaw) : null });
      }
      if (request.method === 'POST') {
        const { data } = await request.json();
        await env.KAHRABA_KV.put(`data:${uid}`, JSON.stringify(data));
        return jsonRes({ ok: true });
      }
    }

    // 4) Public Family Live View (?id=shareId)
    if (path === '/api/live' && request.method === 'GET') {
      const shareId = url.searchParams.get('id') || '';
      if (!shareId) return jsonRes({ ok: false, error: 'معرف مفقود' }, 400);
      const uid = await env.KAHRABA_KV.get(`share:${shareId}`);
      if (!uid) return jsonRes({ ok: false, error: 'الرابط غير موجود' }, 404);
      const dataRaw = await env.KAHRABA_KV.get(`data:${uid}`);
      if (!dataRaw) return jsonRes({ ok: false, error: 'لا توجد بيانات' }, 404);
      const data = JSON.parse(dataRaw);
      const meter = (data.meters || []).find(m => m.id === data.activeId) || (data.meters || [])[0] || null;
      return jsonRes({ ok: true, meter });
    }

    // 5) AI Meter & Receipt OCR (/api/scan)
    if (path === '/api/scan' && request.method === 'POST') {
      try {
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

    return new Response('Kahraba Worker OK', { headers: cors });
  }
};
