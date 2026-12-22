export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Health check isolé pour vérifier que Super Admin 5 répond
    if (url.pathname === "/api/superadmin5/health") {
      return new Response(
        JSON.stringify({ ok: true, module: "superadmin5", status: "isolated" }),
        { headers: { "Content-Type": "application/json; charset=utf-8" } }
      );
    }

    // Exemple de route protégée (si tu branches un stockage D1/R2 plus tard)
    if (url.pathname.startsWith("/api/superadmin5/")) {
      const auth = request.headers.get("Authorization") || "";
      if (!env.SUPERADMIN5_SECRET || auth !== `Bearer ${env.SUPERADMIN5_SECRET}`) {
        return new Response(JSON.stringify({ error: "Accès non autorisé" }), {
          status: 401,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    // Sinon, laisser Cloudflare Assets servir les fichiers statiques
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Super Admin 5 prêt.", { status: 200 });
  }
};
