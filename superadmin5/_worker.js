// NyXia · Super Admin 5 — Revue Par où commencer ?
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

function getTokenFromRequest(request) {
  const h = request.headers.get('X-Univers-Token');
  if (h) return h;
  const c = request.headers.get('Cookie') || '';
  const m = c.match(/(?:^|;\s*)nyxia_univers=([^;]+)/);
  return m ? m[1] : null;
}

async function requireAdmin(request, env) {
  const token = getTokenFromRequest(request);
  if (!token || !env.CASHFLOW_KV) return false;
  return !!(await env.CASHFLOW_KV.get('univers:session:' + token));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // API protégée par la même session que Super Admin 1, 2 et 3
    if (url.pathname.startsWith('/api/superadmin5/')) {
      const ok = await requireAdmin(request, env);
      if (!ok) {
        return json({ error: 'Session expirée ou accès non autorisé' }, 401);
      }
      if (url.pathname === '/api/superadmin5/health') {
        return json({ ok: true, module: 'superadmin5', auth: 'verified' });
      }
      return json({ ok: true });
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Super Admin 5 prêt.', { status: 200 });
  }
};
