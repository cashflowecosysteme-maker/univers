
(function () {
  const AUTH = '/api';
  const API = '/api/superadmin5';
  const TOKEN_KEY = 'nyxia_univers_token';
  let TOKEN = sessionStorage.getItem(TOKEN_KEY) || '';
  let MOMENTS = [];
  const fields = ["moment","edition","titre","partenaire","titrePro","cabinet","region","mentions","videoUrl","agendaUrl","resume"];
  const el = (id) => document.getElementById(id);

  function showLogin(){ el('login').classList.remove('hidden'); el('app').classList.add('hidden'); }
  function showApp(){ el('login').classList.add('hidden'); el('app').classList.remove('hidden'); }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      ...opts,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Univers-Token': TOKEN || '', ...(opts.headers || {}) }
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) { TOKEN = ''; sessionStorage.removeItem(TOKEN_KEY); showLogin(); }
      throw new Error(d.error || 'Erreur serveur');
    }
    return d;
  }

  async function checkAuth() {
    try {
      await api(AUTH + '/auth', { method: 'POST', body: '{}' });
      showApp();
      await Promise.all([loadMoments(), loadList()]);
    } catch (_) {
      showLogin();
    }
  }

  async function doLogin() {
    el('loginMsg').textContent = 'Connexion…';
    try {
      const d = await api(AUTH + '/login', { method: 'POST', body: JSON.stringify({ password: el('loginPassword').value }) });
      TOKEN = d.token || TOKEN;
      if (TOKEN) sessionStorage.setItem(TOKEN_KEY, TOKEN);
      el('loginMsg').textContent = ''; el('loginPassword').value = '';
      showApp();
      await Promise.all([loadMoments(), loadList()]);
    } catch (e) { el('loginMsg').textContent = e.message; }
  }

  el('loginBtn').addEventListener('click', doLogin);
  el('loginPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
  el('logoutBtn').addEventListener('click', async () => {
    try { await api(AUTH + '/logout', { method: 'POST', body: '{}' }); } catch (_) {}
    TOKEN = ''; sessionStorage.removeItem(TOKEN_KEY); showLogin();
  });

  function slugify(s){ return (s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,72); }
  function esc(s){ return String(s||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
  function ytId(u){ const m=(u||"").match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/); return m?m[1]:""; }
  function getData(){ const d={}; fields.forEach(f=>{d[f]=(el(f)?.value||"").trim();}); d.slug=slugify(d.titre||"chronique"); d.ytId=ytId(d.videoUrl); return d; }

  function renderMoments() {
    el('count-moments').textContent = MOMENTS.length;
    const prev = el('moment').value;
    el('moment').innerHTML = MOMENTS.map(m =>
      `<option value="${esc(m.label)}">${esc(m.emoji)} ${esc(m.label)}</option>`
    ).join('');
    if (prev && MOMENTS.some(m => m.label === prev)) el('moment').value = prev;

    el('list-moments').innerHTML = MOMENTS.length ? MOMENTS.map(m => `
      <div class="sa5-item">
        <div><strong style="font-size:1.05rem">${esc(m.emoji)} ${esc(m.label)}</strong><br><small style="color:#9aa7c7">ID : ${esc(m.id)}</small></div>
        <div class="sa5-item-actions">
          <button type="button" class="sa5-btn secondary" onclick="window.__sa5EditMoment('${esc(m.id)}')">Modifier</button>
          <button type="button" class="sa5-btn danger" onclick="window.__sa5DeleteMoment('${esc(m.id)}')">Supprimer</button>
        </div>
      </div>`).join('') : '<p class="sa5-hint">Aucun Moment de vie enregistré.</p>';
    render();
  }

  async function loadMoments() {
    try {
      const d = await api(API + '/moments');
      MOMENTS = d.moments || [];
      renderMoments();
    } catch (_) {}
  }

  window.__sa5EditMoment = (id) => {
    const m = MOMENTS.find(x => x.id === id);
    if (!m) return;
    el('moment-edit-id').value = m.id;
    el('moment-emoji').value = m.emoji;
    el('moment-label').value = m.label;
    el('moment-form-title').textContent = 'Modifier un Moment de vie';
    el('btn-save-moment').textContent = 'Mettre à jour';
    el('btn-cancel-moment').classList.remove('hidden');
    el('moment-label').focus();
  };

  function resetMomentForm() {
    el('moment-edit-id').value = '';
    el('moment-emoji').value = '✨';
    el('moment-label').value = '';
    el('moment-form-title').textContent = 'Ajouter un Moment de vie';
    el('btn-save-moment').textContent = 'Enregistrer';
    el('btn-cancel-moment').classList.add('hidden');
  }

  el('btn-cancel-moment').addEventListener('click', resetMomentForm);

  el('moment-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    el('moment-status').textContent = 'Enregistrement…';
    try {
      const d = await api(API + '/moments', {
        method: 'POST',
        body: JSON.stringify({
          id: el('moment-edit-id').value || undefined,
          emoji: el('moment-emoji').value.trim(),
          label: el('moment-label').value.trim()
        })
      });
      MOMENTS = d.moments || [];
      renderMoments();
      resetMomentForm();
      el('moment-status').textContent = 'Moment de vie enregistré !';
    } catch (err) {
      el('moment-status').textContent = 'Erreur : ' + err.message;
    }
  });

  window.__sa5DeleteMoment = async (id) => {
    if (!confirm('Supprimer ce Moment de vie ?')) return;
    const d = await api(API + '/moments/' + id, { method: 'DELETE' });
    MOMENTS = d.moments || [];
    renderMoments();
  };

  function render() {
    const d = getData();
    el('slug').value = '/chroniques/' + d.slug;
    el('preview-seo').innerHTML = `
      <div class="seo-kicker">Par où commencer ? • ${esc(d.moment)} • Chronique partenaire</div>
      <h3 class="seo-title">${esc(d.titre)}</h3>
      <div class="seo-meta"><strong>${esc(d.partenaire)}</strong> — ${esc(d.titrePro)} • ${esc(d.region)}${d.mentions ? '<br>'+esc(d.mentions) : ''}</div>
      <div class="seo-video-box">${d.ytId ? '▶️ Aperçu YouTube intégré ('+d.ytId+')' : '▶️ Votre capsule vidéo « Si j’avais su… » s’affichera ici'}</div>
      <p class="seo-resume">${esc(d.resume)}</p>
      <a class="seo-cta" href="#" onclick="return false;">Prendre rendez-vous</a>`;
  }

  async function loadList() {
    try {
      const d = await api(API + '/chroniques');
      const items = d.chroniques || [];
      el('count-publiees').textContent = items.length;
      el('list-publiees').innerHTML = items.length ? items.map(i => `
        <div class="sa5-item">
          <div>
            <strong>${esc(i.titre)}</strong><br>
            <small style="color:#9aa7c7">${esc(i.partenaire)} • ${esc(i.moment)} • ${esc(i.edition)}</small><br>
            <a href="/chroniques/${esc(i.slug)}" target="_blank" rel="noopener">/chroniques/${esc(i.slug)} ↗</a>
          </div>
          <button class="sa5-btn danger" onclick="window.__sa5Delete('${esc(i.slug)}')">Supprimer</button>
        </div>`).join('') : '<p class="sa5-hint">Aucune chronique publiée pour le moment.</p>';
    } catch (_) {}
  }

  window.__sa5Delete = async (slug) => {
    if (!confirm('Supprimer cette chronique en ligne ?')) return;
    await api(API + '/chroniques/' + slug, { method: 'DELETE' });
    await loadList();
  };

  el('btn-publish').addEventListener('click', async () => {
    const d = getData();
    el('status-msg').textContent = 'Publication en cours…';
    try {
      const res = await api(API + '/chroniques', { method: 'POST', body: JSON.stringify(d) });
      el('status-msg').textContent = 'Publié en ligne : ' + res.url;
      const openBtn = el('btn-open-live');
      openBtn.classList.remove('hidden');
      openBtn.onclick = () => window.open(res.url, '_blank', 'noopener');
      await loadList();
    } catch (e) { el('status-msg').textContent = 'Erreur : ' + e.message; }
  });

  document.querySelectorAll('.sa5-tab').forEach(btn => {
    if (!btn.dataset.tab) return;
    btn.addEventListener('click', () => {
      document.querySelectorAll('.sa5-tab').forEach(b => { if (b.dataset.tab) b.classList.remove('active'); });
      btn.classList.add('active');
      el('tab-editeur').classList.toggle('hidden', btn.dataset.tab !== 'editeur');
      el('tab-moments').classList.toggle('hidden', btn.dataset.tab !== 'moments');
      el('tab-publiees').classList.toggle('hidden', btn.dataset.tab !== 'publiees');
    });
  });

  fields.forEach(f => el(f)?.addEventListener('input', render));
  checkAuth();
})();
