// ═══════════════════════════════════════════════════════════════
//  Slides Sync — Cloudflare Worker
//  Relays images from the Figma plugin to a public URL that
//  Google Slides can fetch (bypasses corporate Drive restrictions).
//
//  Endpoints:
//    POST /upload         Upload image (auth: Bearer <UPLOAD_SECRET>)
//                         Body: raw image bytes
//                         Response: { url: "https://.../img/<id>.png" }
//
//    GET  /img/<id>.png   Serves the uploaded image publicly (10 min TTL)
//
//    GET  /                Health check
// ═══════════════════════════════════════════════════════════════

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders() });
    }

    try {
      // ─── Upload image ───
      if (path === '/upload' && request.method === 'POST') {
        const auth = request.headers.get('Authorization');
        if (!env.UPLOAD_SECRET || auth !== `Bearer ${env.UPLOAD_SECRET}`) {
          return jsonResponse({ error: 'Unauthorized' }, 401);
        }

        const bytes = await request.arrayBuffer();
        if (bytes.byteLength > 25 * 1024 * 1024) {
          return jsonResponse({ error: 'Image too large (>25MB)' }, 400);
        }

        const id = crypto.randomUUID();
        await env.IMAGES.put(id, bytes, { expirationTtl: 600 }); // 10 min

        const publicUrl = `${url.origin}/img/${id}.png`;
        return jsonResponse({ url: publicUrl });
      }

      // ─── Serve image ───
      if (path.startsWith('/img/') && request.method === 'GET') {
        const id = path.slice(5).replace(/\.png$/, '');
        const bytes = await env.IMAGES.get(id, 'arrayBuffer');
        if (!bytes) return new Response('Image not found or expired', { status: 404 });

        return new Response(bytes, {
          headers: {
            'Content-Type': 'image/png',
            'Cache-Control': 'public, max-age=300',
            ...corsHeaders(),
          },
        });
      }

      // ─── Health check ───
      if (path === '/' || path === '') {
        return new Response('Slides Sync Worker — OK', { status: 200 });
      }

      return new Response('Not found', { status: 404 });
    } catch (e) {
      return jsonResponse({ error: e.message }, 500);
    }
  },
};

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders() },
  });
}
