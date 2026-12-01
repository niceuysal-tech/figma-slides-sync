// ═══════════════════════════════════════════════════════════════
//  Slides Sync — Cloudflare Worker
//  Relays images from the Figma plugin to a public URL that
//  Google Slides can fetch (bypasses corporate Drive restrictions).
//
//  Image storage is R2 (strongly consistent, read-after-write), so an
//  uploaded image is fetchable by Google immediately — no KV propagation
//  window, no intermittent "replaceImage: image not found".
//
//  `IMAGES` must be bound as an R2 bucket (not a KV namespace).
//  Set a bucket lifecycle rule to auto-delete objects after ~1 day.
//
//  Endpoints:
//    POST /upload         Upload image (auth: Bearer <UPLOAD_SECRET>)
//                         Body: raw image bytes
//                         Response: { url: "https://.../img/<id>.png" }
//
//    GET  /img/<id>.png   Serves the uploaded image publicly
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
        if (!authorized(request, env)) {
          return jsonResponse({ error: 'Unauthorized' }, 401);
        }

        const bytes = await request.arrayBuffer();
        if (bytes.byteLength > 25 * 1024 * 1024) {
          return jsonResponse({ error: 'Image too large (>25MB)' }, 400);
        }

        const id = crypto.randomUUID();
        // R2 put — strongly consistent, so the object is immediately
        // readable from every edge (no KV propagation delay).
        await env.IMAGES.put(id, bytes, {
          httpMetadata: { contentType: 'image/png' },
        });

        const publicUrl = `${url.origin}/img/${id}.png`;
        return jsonResponse({ url: publicUrl });
      }

      // ─── OAuth: exchange authorization code for tokens ───
      if (path === '/auth/exchange' && request.method === 'POST') {
        if (!authorized(request, env)) return jsonResponse({ error: 'Unauthorized' }, 401);
        const { code, redirect_uri } = await request.json();
        return googleToken(env, {
          grant_type: 'authorization_code',
          code,
          redirect_uri,
        });
      }

      // ─── OAuth: refresh an access token silently ───
      if (path === '/auth/refresh' && request.method === 'POST') {
        if (!authorized(request, env)) return jsonResponse({ error: 'Unauthorized' }, 401);
        const { refresh_token } = await request.json();
        return googleToken(env, {
          grant_type: 'refresh_token',
          refresh_token,
        });
      }

      // ─── Serve image ───
      if (path.startsWith('/img/') && request.method === 'GET') {
        const id = path.slice(5).replace(/\.png$/, '');
        const obj = await env.IMAGES.get(id);
        if (!obj) return new Response('Image not found or expired', { status: 404 });

        return new Response(obj.body, {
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

// Shared Bearer-secret check for all privileged endpoints.
function authorized(request, env) {
  const auth = request.headers.get('Authorization');
  return !!env.UPLOAD_SECRET && auth === `Bearer ${env.UPLOAD_SECRET}`;
}

// Call Google's token endpoint with the app's client credentials and return
// its JSON response (access_token, refresh_token, expires_in, …) to the plugin.
async function googleToken(env, params) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return jsonResponse({ error: 'Worker missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET' }, 500);
  }
  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    ...params,
  });
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await r.json();
  return jsonResponse(data, r.ok ? 200 : 400);
}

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
