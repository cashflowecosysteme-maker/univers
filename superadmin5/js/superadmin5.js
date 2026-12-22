
(function () {
  const AUTH = '/api';
  const TOKEN_KEY = 'nyxia_univers_token';
  let TOKEN = sessionStorage.getItem(TOKEN_KEY) || '';

  const fields = ["moment","edition","titre","partenaire","titrePro","cabinet","region","mentions","videoUrl","agendaUrl","resume"];
  const el = (id) => document.getElementById(id);

  function showLogin() {
    el('login').classList.remove('hidden');
    el('app').classList.add('hidden');
  }
  function showApp() {
    el('login').classList.add('hidden');
    el('app').classList.remove('hidden');
  }

  async function apiAuth(path, opts = {}) {
    const res = await fetch(AUTH + path, {
      ...opts,
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Univers-Token': TOKEN || '',
        ...(opts.headers || {})
      }
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) {
        TOKEN = '';
        sessionStorage.removeItem(TOKEN_KEY);
        showLogin();
      }
      throw new Error(d.error || 'Session expirée ou accès refusé');
    }
    return d;
  }

  async function checkAuth() {
    try {
      await apiAuth('/auth', { method: 'POST', body: '{}' });
      showApp();
      return true;
    } catch (_) {
      showLogin();
      return false;
    }
  }

  async function doLogin() {
    el('loginMsg').textContent = 'Connexion…';
    try {
      const res = await fetch(AUTH + '/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ password: el('loginPassword').value })
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Mot de passe invalide');
      TOKEN = d.token || TOKEN;
      if (TOKEN) sessionStorage.setItem(TOKEN_KEY, TOKEN);
      el('loginMsg').textContent = '';
      el('loginPassword').value = '';
      showApp();
    } catch (e) {
      el('loginMsg').textContent = e.message;
    }
  }

  async function doLogout() {
    try { await apiAuth('/logout', { method: 'POST', body: '{}' }); } catch (_) {}
    TOKEN = '';
    sessionStorage.removeItem(TOKEN_KEY);
    showLogin();
  }

  el('loginBtn').addEventListener('click', doLogin);
  el('loginPassword').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doLogin();
  });
  el('logoutBtn').addEventListener('click', doLogout);

  // --- Studio Éditorial ---
  function slugify(str) {
    return (str || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 72);
  }
  function escapeHtml(str) {
    return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function extractYouTubeId(url) {
    if (!url) return "";
    const match = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
    return match ? match[1] : "";
  }
  function getData() {
    const data = {};
    fields.forEach((f) => { data[f] = (el(f)?.value || "").trim(); });
    data.slug = slugify(data.titre || "chronique-partenaire");
    data.ytId = extractYouTubeId(data.videoUrl);
    return data;
  }
  function buildFullSeoHtml(d) {
    const canonical = `https://pontdigital.nyxia.top/chroniques/${d.slug}`;
    const embedBlock = d.ytId
      ? `<div style="position:relative;padding-bottom:56.25%;height:0;overflow:hidden;border-radius:10px;margin:20px 0;"><iframe src="https://www.youtube.com/embed/${d.ytId}" title="${escapeHtml(d.titre)}" style="position:absolute;top:0;left:0;width:100%;height:100%;border:0;" allowfullscreen loading="lazy"></iframe></div>`
      : `<p><em>[Vidéo à intégrer — URL YouTube]</em></p>`;
    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "VideoObject",
      name: d.titre,
      description: d.resume,
      uploadDate: "2027-01-22",
      embedUrl: d.ytId ? `https://www.youtube.com/embed/${d.ytId}` : undefined,
      author: { "@type": "Person", name: d.partenaire, jobTitle: d.titrePro }
    };
    const ctaHref = d.agendaUrl || "#contact";
    return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(d.titre)} | Par où commencer ?</title>
  <meta name="description" content="${escapeHtml(d.resume)}" />
  <link rel="canonical" href="${canonical}" />
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;max-width:780px;margin:0 auto;padding:24px;color:#0f172a;line-height:1.6;">
  <p style="font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#0369a1;font-weight:700;margin-bottom:6px;">
    Par où commencer ? • ${escapeHtml(d.moment)} • Chronique partenaire (contenu commandité)
  </p>
  <h1 style="margin:0 0 8px;font-size:28px;line-height:1.25;">${escapeHtml(d.titre)}</h1>
  <p style="margin:0 0 16px;color:#475569;font-size:15px;">
    Par <strong>${escapeHtml(d.partenaire)}</strong> — ${escapeHtml(d.titrePro)} (${escapeHtml(d.region)})
    ${d.cabinet ? `<br/>${escapeHtml(d.cabinet)}` : ""}
    ${d.mentions ? `<br/><small>${escapeHtml(d.mentions)}</small>` : ""}
  </p>
  ${embedBlock}
  <p style="font-size:17px;color:#1e293b;">${escapeHtml(d.resume)}</p>
  <p style="margin-top:24px;">
    <a href="${escapeHtml(ctaHref)}" rel="sponsored noopener" style="display:inline-block;background:#0f172a;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;">
      Prendre rendez-vous avec ${escapeHtml(d.partenaire)}
    </a>
  </p>
  <hr style="margin:32px 0;border:none;border-top:1px solid #e2e8f0;" />
  <p style="font-size:12px;color:#64748b;">
    Publié dans <em>Par où commencer ?</em> (${escapeHtml(d.edition)}) — Une publication de Publication-Web / Le Pont Digital.
  </p>
</body>
</html>`;
  }
  function render() {
    const d = getData();
    el("slug").value = `/chroniques/${d.slug}`;
    el("preview-seo").innerHTML = `
      <div class="seo-kicker">Par où commencer ? • ${escapeHtml(d.moment)} • Chronique partenaire</div>
      <h3 class="seo-title">${escapeHtml(d.titre)}</h3>
      <div class="seo-meta"><strong>${escapeHtml(d.partenaire)}</strong> — ${escapeHtml(d.titrePro)} • ${escapeHtml(d.region)}${d.mentions ? `<br/>${escapeHtml(d.mentions)}` : ""}</div>
      <div class="seo-video-box">${d.ytId ? `▶️ Aperçu YouTube intégré (ID : ${d.ytId})` : "▶️ Votre capsule vidéo « Si j’avais su… » s’affichera ici"}</div>
      <p class="seo-resume">${escapeHtml(d.resume)}</p>
      <a class="seo-cta" href="#" onclick="return false;">Prendre rendez-vous</a>`;
    el("preview-card").innerHTML = `
      <div class="mini-card-tag">${escapeHtml(d.moment)} • ${escapeHtml(d.edition)}</div>
      <h4 class="mini-card-title">${escapeHtml(d.titre)}</h4>
      <p class="mini-card-author">${escapeHtml(d.partenaire)} — ${escapeHtml(d.titrePro)} (${escapeHtml(d.region)})</p>
      <small style="color:#38bdf8;">/chroniques/${escapeHtml(d.slug)}</small>`;
    el("export-code").value = buildFullSeoHtml(d);
  }
  document.querySelectorAll(".sa5-tab").forEach((btn) => {
    if (!btn.dataset.tab) return;
    btn.addEventListener("click", () => {
      document.querySelectorAll(".sa5-tab").forEach((b) => { if (b.dataset.tab) b.classList.remove("active"); });
      btn.classList.add("active");
      const target = btn.dataset.tab;
      el("tab-editeur").classList.toggle("hidden", target !== "editeur");
      el("tab-export").classList.toggle("hidden", target !== "export");
    });
  });
  fields.forEach((f) => el(f)?.addEventListener("input", render));
  el("btn-save-local").addEventListener("click", () => {
    localStorage.setItem("sa5_chronique_draft", JSON.stringify(getData()));
    el("status-msg").textContent = "Brouillon sauvegardé localement.";
  });
  el("btn-copy-seo").addEventListener("click", async () => {
    await navigator.clipboard.writeText(el("export-code").value);
    el("status-msg").textContent = "Code HTML SEO copié dans le presse-papiers !";
  });
  el("btn-download-html").addEventListener("click", () => {
    const d = getData();
    const blob = new Blob([el("export-code").value], { type: "text/html;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${d.slug}.html`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  const saved = localStorage.getItem("sa5_chronique_draft");
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      fields.forEach((f) => { if (parsed[f] !== undefined && el(f)) el(f).value = parsed[f]; });
    } catch (_) {}
  }

  render();
  checkAuth();
})();
