export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'POST') return new Response('Kahraba OCR Worker OK', { headers: cors });

    try {
      const { base64, mimeType, mode } = await request.json();
      const prompt = mode === 'receipt'
        ? 'Read this Lebanese private generator electricity receipt. Return ONLY valid JSON: {"title":"string","currentMeter":number,"fixedFee":number,"kwhPrice":number}. If kwhPrice is not printed, calculate (billBeforeDiscount - fixedFee) / consumptionKwh rounded to 3 decimals.'
        : 'Read the numeric kWh reading on this electricity meter display. Return ONLY valid JSON: {"meter":number}. If unreadable return {"meter":null}.';

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${env.GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mimeType || 'image/jpeg', data: base64 } }] }],
            generationConfig: { responseMimeType: 'application/json' }
          })
        }
      );
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      return new Response(text, { headers: { 'Content-Type': 'application/json', ...cors } });
    } catch (e) {
      return new Response(JSON.stringify({ error: 'scan_failed' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json', ...cors }
      });
    }
  }
};
