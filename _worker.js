import closerTool from './closer/worker.js';
import superAdmin2 from './superadmin2/_worker.js';
import superAdmin3 from './superadmin3/_worker.js';
import superAdmin4 from './superadmin4/_worker.js';
// NyXia Univers — SuperAdmin central (système complet jumelé Cercles + Répertoire)
const SESSION_TTL = 60 * 60 * 12;
const COOKIE_NAME = 'nyxia_univers';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
function randomToken() { return crypto.randomUUID() + crypto.randomUUID(); }
function generateId() { return crypto.randomUUID(); }
function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function randomSalt() {
  return crypto.randomUUID();
}
async function hashPassword(password, salt) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' },
    keyMaterial, 256
  );
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function hashPasswordAffil(password) {
  const salt = crypto.randomUUID().replace(/-/g, '');
  const data = new TextEncoder().encode(salt + password);
  const buf = await crypto.subtle.digest('SHA-256', data);
  const hashHex = [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  return `$sha256$${salt}$${hashHex}`;
}
function buildSessionCookie(token, maxAge, requestUrl) {
  const parts = [COOKIE_NAME + '=' + token, 'Path=/', 'Max-Age=' + maxAge, 'HttpOnly', 'Secure', 'SameSite=Lax'];
  try {
    const host = new URL(requestUrl).hostname;
    if (host === 'nyxia.top' || host.endsWith('.nyxia.top')) parts.push('Domain=.nyxia.top');
  } catch (_) {}
  return parts.join('; ');
}
function clearSessionCookie(requestUrl) {
  let d = '';
  try {
    const host = new URL(requestUrl).hostname;
    if (host === 'nyxia.top' || host.endsWith('.nyxia.top')) d = '; Domain=.nyxia.top';
  } catch (_) {}
  return COOKIE_NAME + '=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax' + d;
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
  if (!token) return false;
  return !!(await env.CASHFLOW_KV.get('univers:session:' + token));
}

async function handleLogin(request, env) {
  const { password } = await request.json();
  if (!password) return json({ error: 'Mot de passe requis.' }, 400);
  const initial = env.ADMIN_INITIAL_PASSWORD;
  if (!initial || typeof initial !== 'string') {
    return json({ error: 'Configure le secret ADMIN_INITIAL_PASSWORD dans Cloudflare.' }, 503);
  }
  if (password !== initial) return json({ error: 'Mot de passe incorrect.' }, 401);
  const token = randomToken();
  await env.CASHFLOW_KV.put('univers:session:' + token, JSON.stringify({ role: 'superadmin', at: new Date().toISOString() }), { expirationTtl: SESSION_TTL });
  const res = json({ success: true, token });
  res.headers.append('Set-Cookie', buildSessionCookie(token, SESSION_TTL, request.url));
  return res;
}
async function handleLogout(request, env) {
  const token = getTokenFromRequest(request);
  if (token) await env.CASHFLOW_KV.delete('univers:session:' + token);
  const res = json({ success: true });
  res.headers.append('Set-Cookie', clearSessionCookie(request.url));
  return res;
}
async function handleCheckAuth(request, env) {
  const token = getTokenFromRequest(request);
  if (!token) return json({ valid: false });
  const raw = await env.CASHFLOW_KV.get('univers:session:' + token);
  return json({ valid: !!raw, role: 'superadmin' });
}

// ─── % des 3 cercles (table programs) ───
async function handleGetProgram(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  let prog = await env.DB.prepare(`SELECT * FROM programs WHERE is_active = 1 ORDER BY created_at ASC LIMIT 1`).first();
  if (!prog) {
    const id = generateId();
    await env.DB.prepare(
      `INSERT INTO programs (id, name, description, commission_l1, commission_l2, commission_l3, owner_id, is_active, created_at)
       VALUES (?, 'Programme principal', 'Cercles NyXia', 25, 10, 5, 'superadmin', 1, datetime('now'))`
    ).bind(id).run();
    prog = await env.DB.prepare(`SELECT * FROM programs WHERE id = ?`).bind(id).first();
  }
  return json({
    program: {
      id: prog.id,
      name: prog.name,
      cercle1: Number(prog.commission_l1),
      cercle2: Number(prog.commission_l2),
      cercle3: Number(prog.commission_l3)
    }
  });
}
async function handleSaveProgram(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json();
  const c1 = Number(body.cercle1);
  const c2 = Number(body.cercle2);
  const c3 = Number(body.cercle3);
  if ([c1, c2, c3].some(n => isNaN(n) || n < 0 || n > 100)) {
    return json({ error: 'Pourcentages invalides (0–100).' }, 400);
  }
  let prog = await env.DB.prepare(`SELECT id FROM programs WHERE is_active = 1 LIMIT 1`).first();
  if (!prog) {
    const id = generateId();
    await env.DB.prepare(
      `INSERT INTO programs (id, name, commission_l1, commission_l2, commission_l3, owner_id, is_active, created_at)
       VALUES (?, 'Programme principal', ?, ?, ?, 'superadmin', 1, datetime('now'))`
    ).bind(id, c1, c2, c3).run();
  } else {
    await env.DB.prepare(
      `UPDATE programs SET commission_l1 = ?, commission_l2 = ?, commission_l3 = ? WHERE id = ?`
    ).bind(c1, c2, c3, prog.id).run();
  }
  return json({ success: true, cercle1: c1, cercle2: c2, cercle3: c3 });
}

// ─── Membres (Admin + Promoteurs) ───

async function handleRegenerateCode(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  if (!env.DB) return json({ error: 'DB absente' }, 500);
  const body = await request.json().catch(() => ({}));
  const id = (body.id || '').trim();
  if (!id) return json({ error: 'Id membre requis.' }, 400);
  const user = await env.DB.prepare(`SELECT id, email, role, affiliate_code FROM users WHERE id = ?`).bind(id).first();
  if (!user) return json({ error: 'Membre introuvable.' }, 404);

  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let newCode = '';
  for (let attempt = 0; attempt < 40; attempt++) {
    newCode = '';
    const buf = crypto.getRandomValues(new Uint8Array(8));
    for (let i = 0; i < 8; i++) newCode += chars[buf[i] % chars.length];
    const exists = await env.DB.prepare(`SELECT id FROM users WHERE affiliate_code = ? AND id != ?`).bind(newCode, id).first();
    if (!exists) break;
  }
  if (!newCode) newCode = ('N' + crypto.randomUUID().replace(/-/g, '')).slice(0, 10).toUpperCase();

  await env.DB.prepare(
    `UPDATE users SET affiliate_code = ?, updated_at = datetime('now') WHERE id = ?`
  ).bind(newCode, id).run();

  return json({ success: true, id, email: user.email, role: user.role, old_code: user.affiliate_code, code: newCode });
}


async function ensureCommissionsTable(env) {
  await nyxEnsureCommissionSchema(env);
}

async function handleCommissionsToPay(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  if (!env.DB) return json({ error: 'DB absente' }, 500);
  await ensureCommissionsTable(env);

  // Commissions dues par Super Admin (ses produits)
  const rows = await env.DB.prepare(
    `SELECT c.*, u.full_name as benef_name, u.email as benef_email, u.paypal_email as benef_paypal
     FROM commissions c
     LEFT JOIN users u ON u.id = c.beneficiary_id
     WHERE (c.seller_id = 'superadmin' OR c.seller_id = 'SUPERADMIN' OR lower(c.seller_id) = 'superadmin')
     ORDER BY c.created_at DESC
     LIMIT 500`
  ).all();

  const list = rows.results || [];
  let pending = 0, paid = 0;
  for (const r of list) {
    if (r.status === 'paid') paid += Number(r.amount) || 0;
    else pending += Number(r.amount) || 0;
  }

  return json({
    success: true,
    pending: Math.round(pending * 100) / 100,
    paid: Math.round(paid * 100) / 100,
    commissions: list
  });
}

async function handleMarkCommissionPaid(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  if (!env.DB) return json({ error: 'DB absente' }, 500);
  const body = await request.json().catch(() => ({}));
  const id = (body.id || '').trim();
  if (!id) return json({ error: 'id requis' }, 400);
  await ensureCommissionsTable(env);
  await env.DB.prepare(
    `UPDATE commissions SET status = 'paid', paid_at = ? WHERE id = ? AND (seller_id = 'superadmin' OR seller_id = 'SUPERADMIN')`
  ).bind(new Date().toISOString(), id).run();
  return json({ success: true });
}

async function handleListMembers(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const url = new URL(request.url);
  const role = url.searchParams.get('role'); // admin | affiliate | all
  const closerTable = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='closer_accounts'").first();
  const where=[],binds=[];
  if(role==='admin'||role==='affiliate'){where.push('role = ?');binds.push(role)}
  const memberId=(url.searchParams.get('id')||'').trim().slice(0,100);
  const search=(url.searchParams.get('search')||'').trim().slice(0,200);
  if(memberId){where.push('id = ?');binds.push(memberId)}
  if(search){const pattern='%'+search.replace(/[\\%_]/g,'\\$&')+'%';where.push("(full_name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR affiliate_code LIKE ? ESCAPE '\\')");binds.push(pattern,pattern,pattern)}
  if(url.searchParams.get('closer')==='active')where.push(closerTable?"EXISTS(SELECT 1 FROM closer_accounts c WHERE c.user_id=users.id AND c.active=1)":'0');
  const paginated=url.searchParams.has('limit')||url.searchParams.has('search');
  const requested=Number(url.searchParams.get('limit')||50),limit=memberId?1:paginated?(Number.isFinite(requested)?Math.min(100,Math.max(1,Math.floor(requested))):50):300;
  const requestedOffset=Number(url.searchParams.get('offset')||0),offset=Number.isFinite(requestedOffset)?Math.max(0,Math.floor(requestedOffset)):0;
  const filter=where.length?' WHERE '+where.join(' AND '):'';
  const count=await env.DB.prepare('SELECT COUNT(*) AS total FROM users'+filter).bind(...binds).first();
  const rows=await env.DB.prepare('SELECT id,email,full_name,role,affiliate_code,parent_id,paypal_email,created_at FROM users'+filter+' ORDER BY created_at DESC,id LIMIT ? OFFSET ?').bind(...binds,limit,offset).all();
  const summary=url.searchParams.get('summary')==='1';
  const closerRows = closerTable ? await env.DB.prepare('SELECT user_id,active FROM closer_accounts').all() : {results:[]};
  const closerStates = new Map((closerRows.results || []).map(c => [c.user_id,Number(c.active)]));
  const productsForRates = summary?{results:[]}:await env.DB.prepare('SELECT id,title,commission_n1,commission_n2,commission_n3 FROM marketplace_products ORDER BY title').all();
  const overridesTable = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='commission_overrides'").first();
  const overridesForRates = !summary&&overridesTable ? await env.DB.prepare('SELECT product_id,beneficiary_id,commission_n1,commission_n2,commission_n3 FROM commission_overrides'+(memberId?' WHERE beneficiary_id=?':'')).bind(...(memberId?[memberId]:[])).all() : {results:[]};
  const overrideMap = new Map((overridesForRates.results || []).map(o => [JSON.stringify([o.beneficiary_id,o.product_id]),o]));
  const members = (rows.results || []).map(u => ({
    commission_rates: u.role === 'affiliate' ? (productsForRates.results || []).map(p => {
      const personal = overrideMap.get(JSON.stringify([u.id,p.id]));
      return {product_id:p.id,title:p.title,rates:[1,2,3].map(n => Number(personal?.['commission_n'+n] ?? p['commission_n'+n] ?? 0)),personal:!!personal};
    }) : [],

    closer: closerStates.has(u.id),
    closer_active: closerStates.get(u.id) === 1,
    id: u.id,
    email: u.email,
    full_name: u.full_name || '',
    prenom: (u.full_name || '').trim().split(/\s+/)[0] || '—',
    role: u.role,
    code: u.affiliate_code,
    paypal: u.paypal_email || '',
    parentId: u.parent_id,
    depuis: u.created_at
  }));
  return json({members,total:Number(count?.total||0),limit,offset});
}

async function handleCreateMember(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json();
  const prenom = (body.prenom || '').trim();
  const email = (body.email || '').toLowerCase().trim();
  const password = body.password || '';
  const role = body.role === 'admin' ? 'admin' : 'affiliate';
  const parentCode = (body.parentCode || '').trim().toUpperCase();
  const paypal = (body.paypal || '').trim();

  if (!prenom || !email || !password) return json({ error: 'Prénom, courriel et mot de passe requis.' }, 400);
  if (password.length < 6) return json({ error: 'Mot de passe : minimum 6 caractères.' }, 400);

  const existing = await env.DB.prepare(`SELECT id FROM users WHERE email = ?`).bind(email).first();
  if (existing) return json({ error: 'Ce courriel existe déjà.' }, 409);

  let parentId = null;
  if (parentCode) {
    const parent = await env.DB.prepare(`SELECT id FROM users WHERE affiliate_code = ?`).bind(parentCode).first();
    if (!parent) return json({ error: 'Code de rattachement introuvable.' }, 400);
    parentId = parent.id;
  }

  let code = generateCode();
  for (let i = 0; i < 6; i++) {
    const clash = await env.DB.prepare(`SELECT id FROM users WHERE affiliate_code = ?`).bind(code).first();
    if (!clash) break;
    code = generateCode();
  }

  const passwordHash = await hashPasswordAffil(password);
  const userId = generateId();
  const webhookSecret = role === 'admin'
    ? [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('')
    : null;

  await env.DB.prepare(
    `INSERT INTO users (id, email, password_hash, full_name, role, affiliate_code, parent_id, paypal_email, webhook_secret, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
  ).bind(userId, email, passwordHash, prenom, role, code, parentId, paypal || null, webhookSecret).run();

  try {
    const program = await env.DB.prepare(`SELECT id FROM programs WHERE is_active = 1 LIMIT 1`).first();
    if (program) {
      let parentAffId = null, grandparentAffId = null;
      if (parentId) {
        const pAff = await env.DB.prepare(`SELECT id, parent_affiliate_id FROM affiliates WHERE user_id = ? LIMIT 1`).bind(parentId).first();
        if (pAff) { parentAffId = pAff.id; grandparentAffId = pAff.parent_affiliate_id || null; }
      }
      const siteUrl = (env.SITE_URL || 'https://cercle.nyxia.top').replace('univers.', 'cercle.');
      await env.DB.prepare(
        `INSERT INTO affiliates (id, program_id, user_id, affiliate_link, parent_affiliate_id, grandparent_affiliate_id, status, total_earnings, total_referrals, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', 0, 0, datetime('now'))`
      ).bind(generateId(), program.id, userId, `${siteUrl}/r/${code}`, parentAffId, grandparentAffId).run();
    }
  } catch (e) { console.error('affiliate insert', e); }

  return json({ success: true, member: { id: userId, email, prenom, code, role } });
}

async function handleDeleteMember(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const { id } = await request.json();
  if (!id) return json({ error: 'Identifiant requis.' }, 400);
  try { await env.DB.prepare(`DELETE FROM affiliates WHERE user_id = ?`).bind(id).run(); } catch (_) {}
  await env.DB.prepare(`DELETE FROM users WHERE id = ?`).bind(id).run();
  return json({ success: true });
}

// ─── Produits SuperAdmin ───
async function ensureCategory(env) {
  let cat = await env.DB.prepare(`SELECT id FROM marketplace_categories WHERE active = 1 ORDER BY sort_order ASC LIMIT 1`).first();
  if (!cat) {
    await env.DB.prepare(
      `INSERT INTO marketplace_categories (name, slug, icon, sort_order, active, created_at) VALUES ('Général', 'general', '✨', 0, 1, datetime('now'))`
    ).run();
    cat = await env.DB.prepare(`SELECT id FROM marketplace_categories ORDER BY id DESC LIMIT 1`).first();
  }
  return cat.id;
}


async function handleStats(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  if (!env.DB) return json({ error: 'DB absente' }, 500);
  async function cnt(sql) {
    try {
      const r = await env.DB.prepare(sql).first();
      return Number((r && r.c) || 0);
    } catch (_) { return 0; }
  }
  const products_total = await cnt(`SELECT COUNT(*) as c FROM marketplace_products`);
  const products_active = await cnt(`SELECT COUNT(*) as c FROM marketplace_products WHERE status='active' OR status='published'`);
  const products_draft = await cnt(`SELECT COUNT(*) as c FROM marketplace_products WHERE status='draft'`);
  const users_total = await cnt(`SELECT COUNT(*) as c FROM users`);
  const affiliates_total = await cnt(`SELECT COUNT(*) as c FROM users WHERE role='affiliate'`);
  const admins_total = await cnt(`SELECT COUNT(*) as c FROM users WHERE role='admin'`);
  let portal_clients = 0;
  try {
    if (env.CASHFLOW_KV) {
      const list = await env.CASHFLOW_KV.list({ prefix: 'client:' });
      portal_clients = (list.keys || []).length;
    }
  } catch (_) {}
  return json({
    success: true,
    products_total, products_active, products_draft,
    users_total, affiliates_total, admins_total, portal_clients
  });
}


// Réunir les descriptions existantes sans perdre leurs textes d’origine.
async function ensureUnifiedProductDescriptions(env){
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS marketplace_description_archive (
      product_id TEXT PRIMARY KEY, description_short TEXT, description_long TEXT,
      archived_at TEXT DEFAULT (datetime('now')))`),
    env.DB.prepare(`INSERT OR IGNORE INTO marketplace_description_archive (product_id, description_short, description_long)
      SELECT id, description_short, description_long FROM marketplace_products
      WHERE trim(COALESCE(description_long, '')) <> ''`),
    env.DB.prepare(`UPDATE marketplace_products SET description_short = CASE
      WHEN trim(COALESCE(description_short, '')) = '' THEN description_long
      WHEN instr(description_long, description_short) > 0 THEN description_long
      ELSE description_short || char(10) || char(10) || description_long END,
      description_long = NULL, updated_at = datetime('now')
      WHERE trim(COALESCE(description_long, '')) <> ''`)
  ]);
}

async function handleListProducts(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  await ensureUnifiedProductDescriptions(env);
  const rows = await env.DB.prepare(
    `SELECT p.*, u.full_name as seller_name, u.role as seller_role
     FROM marketplace_products p
     LEFT JOIN users u ON p.seller_id = u.id
     ORDER BY p.created_at DESC LIMIT 200`
  ).all();
  return json({ products: rows.results || [] });
}

async function ensureMarketplaceBillingColumns(env) {
  if (!env.DB) return;
  try { await env.DB.prepare(`ALTER TABLE marketplace_products ADD COLUMN price_monthly REAL DEFAULT 0`).run(); } catch (_) {}
  try { await env.DB.prepare(`ALTER TABLE marketplace_products ADD COLUMN billing_type TEXT DEFAULT 'one_time'`).run(); } catch (_) {}
}

async function handleCreateProduct(request, env) {
  await ensureMarketplaceBillingColumns(env);
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json();
  const title = (body.title || '').trim();
  if (!title) return json({ error: 'Titre requis.' }, 400);
  const n1 = body.n1 != null ? Number(body.n1) : 25;
  const n2 = body.n2 != null ? Number(body.n2) : 10;
  const n3 = body.n3 != null ? Number(body.n3) : 5;
  if ([n1,n2,n3].some(n=>!Number.isFinite(n)||n<0||n>100)) return json({error:'Pourcentage invalide.'},400);
  const catId = await ensureCategory(env);
  const id = generateId();
  const status = (body.status === 'draft') ? 'draft' : 'active';
  const billing = ['one_time','subscription','both','appointment_free'].includes(String(body.billing_type || ''))
    ? String(body.billing_type) : 'one_time';
  const priceMonthly = Number(body.price_monthly || body.priceMonthly || 0) || 0;
  try { await env.DB.prepare(`ALTER TABLE marketplace_products ADD COLUMN price_monthly REAL DEFAULT 0`).run(); } catch (_) {}
  try { await env.DB.prepare(`ALTER TABLE marketplace_products ADD COLUMN billing_type TEXT DEFAULT 'one_time'`).run(); } catch (_) {}
  await env.DB.prepare(
    `INSERT INTO marketplace_products
     (id, seller_id, category_id, title, description_short, description_long, image_url, price, price_monthly, billing_type,
      commission_n1, commission_n2, commission_n3, affiliate_link, status, created_at, updated_at)
     VALUES (?, 'superadmin', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
  ).bind(
    id, catId, title,
    (body.description || '').trim(),
    (body.descriptionLong || '').trim() || null,
    (body.imageUrl || '').trim() || null,
    Number(body.price) || 0,
    priceMonthly,
    billing,
    n1, n2, n3,
    (body.affiliateLink || '').trim() || null,
    status
  ).run();
  try {
    await env.DB.prepare(`ALTER TABLE marketplace_products ADD COLUMN promo_guide TEXT`).run();
  } catch (_) {}
  try { await env.DB.prepare(`ALTER TABLE marketplace_products ADD COLUMN join_url TEXT`).run(); } catch (_) {}
  try { await env.DB.prepare(`ALTER TABLE marketplace_products ADD COLUMN join_type TEXT DEFAULT 'free'`).run(); } catch (_) {}
  try {
    let joinUrl = (body.join_url || '').trim();
    if (!joinUrl) {
      joinUrl = 'https://repertoire.nyxia.top/?product=' + encodeURIComponent(id) + '&ref=NYXIA';
    }
    await env.DB.prepare(`UPDATE marketplace_products SET promo_guide = ?, join_url = ?, join_type = ? WHERE id = ?`).bind(
      (body.promo_guide || '').trim() || null,
      joinUrl,
      body.join_type || 'free',
      id
    ).run();
  } catch (e) { console.error(e); }
  return json({ success: true, id });
}

async function handleUpdateProduct(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  await ensureUnifiedProductDescriptions(env);
  const body = await request.json();
  if (body.description !== undefined) body.descriptionLong = ''; // Compatibilité avec les anciens lecteurs : aucun texte obsolète.
  if (!body.id) return json({ error: 'Id requis.' }, 400);
  const fields = {
    title: 'title', description: 'description_short', descriptionLong: 'description_long',
    price: 'price', price_monthly: 'price_monthly', billing_type: 'billing_type',
    n1: 'commission_n1', n2: 'commission_n2', n3: 'commission_n3',
    affiliateLink: 'affiliate_link', imageUrl: 'image_url', promo_guide: 'promo_guide',
    join_url: 'join_url', join_type: 'join_type', status: 'status'
  };
  const aliases = {promoGuide:'promo_guide', joinUrl:'join_url', joinType:'join_type'};
  for (const [alias, key] of Object.entries(aliases)) {
    if (body[key] === undefined && body[alias] !== undefined) body[key] = body[alias];
  }
  const updates = [], values = [];
  for (const [key, column] of Object.entries(fields)) {
    if (body[key] === undefined) continue;
    let value = body[key];
    if (['price','price_monthly','n1','n2','n3'].includes(key)) {
      value = Number(value);
      if (!Number.isFinite(value) || value < 0 || (key.startsWith('n') && value > 100)) {
        return json({error:'Prix ou pourcentage invalide.'}, 400);
      }
    } else {
      value = String(value == null ? '' : value).trim();
      if (key === 'title' && !value) return json({error:'Titre requis.'}, 400);
      if (key === 'billing_type' && !['one_time','subscription','both','appointment_free'].includes(value)) return json({error:'Type de tarif invalide.'}, 400);
      if (key === 'join_type' && !['free','paid'].includes(value)) return json({error:'Type de cercle invalide.'}, 400);
      if (key === 'status' && !value) return json({error:'Statut requis.'}, 400);
      if (key === 'join_url' && !value) value = 'https://repertoire.nyxia.top/?product=' + encodeURIComponent(body.id) + '&ref=NYXIA';
    }
    updates.push(column + ' = ?');
    values.push(value);
  }
  if (!updates.length) return json({error:'Aucune modification fournie.'}, 400);
  const existing = await env.DB.prepare('SELECT id FROM marketplace_products WHERE id = ?').bind(body.id).first();
  if (!existing) return json({error:'Produit introuvable.'}, 404);
  await ensureMarketplaceBillingColumns(env);
  await env.DB.prepare(
    'UPDATE marketplace_products SET ' + updates.join(', ') + ", updated_at = datetime('now') WHERE id = ?"
  ).bind(...values, body.id).run();
  return json({ success: true });
}

async function handleDeleteProduct(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const { id } = await request.json();
  if (!id) return json({ error: 'Id requis.' }, 400);
  await env.DB.prepare(`DELETE FROM marketplace_products WHERE id = ?`).bind(id).run();
  return json({ success: true });
}

// ─── Boutique NyXia (catalogue central dans CASHFLOW_KV) ───
const BOUTIQUE_PRODUCT_PREFIX = 'boutique:product:';
const BOUTIQUE_INDEX_KEY = 'boutique:products:index';
const BOUTIQUE_SETTINGS_KEY = 'boutique:settings';
const BOUTIQUE_PORTALS = ['nyxia', 'diane', 'eric', 'lena', 'selena', 'kael', 'alex'];
const BOUTIQUE_CTA_TYPES = ['acheter', 'rendez-vous', 'appel', 'en-savoir-plus'];

const BOUTIQUE_DEFAULT_PORTALS = [
  { id: 'nyxia', name: 'NyXia', intro: 'Solutions techniques, accompagnement et services Done For You.', imageUrl: '/images/nyxia.png', order: 1, active: true },
  { id: 'diane', name: 'Diane', intro: 'Parcours, livres et créations de la fondatrice de l’écosystème.', imageUrl: '/images/diane.png', order: 2, active: true },
  { id: 'eric', name: 'Éric', intro: 'Marketing relationnel, communication et univers CashFlow™.', imageUrl: '/images/eric.png', order: 3, active: true },
  { id: 'lena', name: 'Léna', intro: 'Dons, outils spirituels et méthode DDM.', imageUrl: '/images/lena.png', order: 4, active: true },
  { id: 'selena', name: 'Séléna', intro: 'Libération émotionnelle, miroir et méthode A.M.I.E.™.', imageUrl: '/images/selena.png', order: 5, active: true },
  { id: 'kael', name: 'Kael', intro: 'Relations, activités et expériences à vivre à deux.', imageUrl: '/images/kael.png', order: 6, active: true },
  { id: 'alex', name: 'Alex', intro: 'Écriture, livres et parcours pour aller jusqu’au mot FIN.', imageUrl: '/images/alex.png', order: 7, active: true }
];

function boutiqueText(value, max = 5000) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function boutiqueBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return value === true || value === 1 || value === '1' || value === 'true' || value === 'on';
}

function boutiqueNumber(value, fallback = null) {
  if (value === '' || value === undefined || value === null) return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function boutiqueUrl(value) {
  const url = boutiqueText(value, 2000);
  if (!url) return '';
  if (url.startsWith('/')) return url;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') ? parsed.toString() : '';
  } catch (_) {
    return '';
  }
}

function boutiqueSlug(value) {
  return boutiqueText(value, 160)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 80) || 'produit';
}

function boutiqueTestimonials(body, old) {
  const source = Array.isArray(body.testimonials)
    ? body.testimonials
    : (old && Array.isArray(old.testimonials) ? old.testimonials : []);
  const items = [];
  let invalidImage = false;

  for (const raw of source.slice(0, 30)) {
    if (!raw || typeof raw !== 'object') continue;
    const type = raw.type === 'image' ? 'image' : 'text';
    const id = boutiqueText(raw.id, 100).replace(/[^a-zA-Z0-9_-]/g, '') || crypto.randomUUID();
    if (type === 'image') {
      const original = boutiqueText(raw.imageUrl, 2000);
      if (!original) continue;
      const imageUrl = boutiqueUrl(original);
      if (!imageUrl) { invalidImage = true; continue; }
      items.push({
        id,
        type: 'image',
        imageUrl,
        caption: boutiqueText(raw.caption, 240)
      });
    } else {
      const text = boutiqueText(raw.text, 3000);
      if (!text) continue;
      items.push({
        id,
        type: 'text',
        text,
        author: boutiqueText(raw.author, 180)
      });
    }
  }

  /* Compatibilité avec les anciens produits à un seul témoignage. */
  if (!items.length && !Array.isArray(body.testimonials)) {
    const legacyQuote = boutiqueText(
      body.testimonialQuote !== undefined ? body.testimonialQuote : (old && old.testimonialQuote),
      1200
    );
    const legacyAuthor = boutiqueText(
      body.testimonialAuthor !== undefined ? body.testimonialAuthor : (old && old.testimonialAuthor),
      120
    );
    if (legacyQuote) {
      items.push({ id: crypto.randomUUID(), type: 'text', text: legacyQuote, author: legacyAuthor });
    }
  }

  return { items, invalidImage };
}

function boutiqueCors(response) {
  response.headers.set('Access-Control-Allow-Origin', '*');
  response.headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
  response.headers.set('Access-Control-Allow-Headers', 'Content-Type');
  response.headers.set('Cache-Control', 'public, max-age=60, s-maxage=60');
  return response;
}

async function boutiqueIndex(env) {
  const raw = await env.CASHFLOW_KV.get(BOUTIQUE_INDEX_KEY);
  if (raw) {
    try {
      const ids = JSON.parse(raw);
      if (Array.isArray(ids)) return ids.filter(Boolean);
    } catch (_) {}
  }
  const listed = await env.CASHFLOW_KV.list({ prefix: BOUTIQUE_PRODUCT_PREFIX });
  const ids = (listed.keys || []).map((key) => key.name.slice(BOUTIQUE_PRODUCT_PREFIX.length)).filter(Boolean);
  await env.CASHFLOW_KV.put(BOUTIQUE_INDEX_KEY, JSON.stringify(ids));
  return ids;
}

async function boutiqueProducts(env) {
  const ids = await boutiqueIndex(env);
  const rows = await Promise.all(ids.map(async (id) => {
    const raw = await env.CASHFLOW_KV.get(BOUTIQUE_PRODUCT_PREFIX + id);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (_) { return null; }
  }));
  return rows.filter(Boolean).sort((a, b) =>
    (Number(a.order) || 0) - (Number(b.order) || 0) ||
    String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
  );
}

async function boutiqueSettings(env) {
  const defaults = {
    title: 'Boutique NyXia',
    heroTitle: 'Sept portes. Sept univers. Une seule boutique vivante.',
    heroText: 'Choisis l’univers qui t’appelle et découvre ses livres, formations, outils, services, activités et événements.',
    appointmentUrl: '',
    appointmentLabel: 'Prendre un rendez-vous',
    portals: BOUTIQUE_DEFAULT_PORTALS,
    updatedAt: null
  };
  const raw = await env.CASHFLOW_KV.get(BOUTIQUE_SETTINGS_KEY);
  if (!raw) return defaults;
  try {
    const saved = JSON.parse(raw);
    const savedPortals = Array.isArray(saved.portals) ? saved.portals : [];
    return {
      ...defaults,
      ...saved,
      portals: BOUTIQUE_DEFAULT_PORTALS.map((portal) => {
        const savedPortal = savedPortals.find((item) => item && item.id === portal.id) || {};
        return { ...portal, ...savedPortal, imageUrl: savedPortal.imageUrl || portal.imageUrl };
      })
    };
  } catch (_) {
    return defaults;
  }
}

function boutiquePublicProduct(product) {
  const expires = product.promoExpiresAt ? Date.parse(product.promoExpiresAt) : NaN;
  const promoActive = !!product.promoCode && (!Number.isFinite(expires) || expires >= Date.now());
  return {
    ...product,
    promoActive,
    promoCode: promoActive ? product.promoCode : '',
    promoText: promoActive ? product.promoText : ''
  };
}

async function handleBoutiqueProductsAdmin(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  return json({ products: await boutiqueProducts(env) });
}

function boutiqueVideoInfo(value){
 var raw=String(value||'').trim();if(!raw)return null;
 try{
  var url=new URL(raw,'https://boutique.nyxia.top');if(url.protocol!=='https:'&&url.protocol!=='http:')return null;
  var host=url.hostname.toLowerCase().replace(/^www\./,''),id='',match;
  if(host==='youtu.be')id=url.pathname.split('/')[1]||'';
  else if(host==='youtube.com'||host==='m.youtube.com'||host==='youtube-nocookie.com'){
   if(url.pathname==='/watch')id=url.searchParams.get('v')||'';
   else{match=url.pathname.match(/^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]+)/);if(match)id=match[1];}
  }
  if(id&&/^[A-Za-z0-9_-]{6,}$/.test(id))return{kind:'iframe',src:'https://www.youtube-nocookie.com/embed/'+encodeURIComponent(id)+'?rel=0',provider:'YouTube'};
  if(host==='vimeo.com'||host==='player.vimeo.com'){
   match=url.pathname.match(/(?:\/video)?\/(\d+)(?:\/([A-Za-z0-9]+))?/);
   if(match){var hash=url.searchParams.get('h')||match[2]||'';return{kind:'iframe',src:'https://player.vimeo.com/video/'+match[1]+(hash?'?h='+encodeURIComponent(hash):''),provider:'Vimeo'};}
  }
  if(/\.mp4$/i.test(url.pathname))return{kind:'video',src:url.href,provider:'MP4'};
 }catch(_){}
 return null;
}

async function boutiqueVideoThumbnail(videoUrl, images = []) {
  const video = boutiqueVideoInfo(videoUrl);
  if (video && video.provider === 'YouTube') {
    const id = new URL(video.src).pathname.split('/').pop();
    return 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg';
  }
  if (video && video.provider === 'Vimeo') {
    try {
      const response = await fetch('https://vimeo.com/api/oembed.json?url=' + encodeURIComponent(videoUrl), {
        signal: AbortSignal.timeout(4000)
      });
      if (response.ok) {
        const data = await response.json();
        const thumbnail = boutiqueUrl(data.thumbnail_url);
        if (thumbnail && !boutiqueVideoInfo(thumbnail)) return thumbnail;
      }
    } catch (_) {}
  }
  return images.map(boutiqueUrl).find(url => url && !boutiqueVideoInfo(url)) || '';
}

async function boutiqueProductWithThumbnail(product) {
  const legacyVideo = boutiqueVideoInfo(product.imageMain);
  if (product.imageMain && !legacyVideo) return product;
  const videoUrl = product.videoUrl || (legacyVideo ? product.imageMain : '');
  if (!videoUrl) return product;
  return { ...product, videoUrl, imageMain: await boutiqueVideoThumbnail(videoUrl, product.images || []) };
}

async function handleBoutiqueProductSave(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json().catch(() => ({}));
  const title = boutiqueText(body.title, 180);
  const portal = boutiqueText(body.portal, 30).toLowerCase();
  if (!title) return json({ error: 'Titre requis.' }, 400);
  if (!BOUTIQUE_PORTALS.includes(portal)) return json({ error: 'Portail invalide.' }, 400);

  let id = boutiqueText(body.id, 100).replace(/[^a-zA-Z0-9_-]/g, '');
  if (!id) id = crypto.randomUUID();
  const oldRaw = await env.CASHFLOW_KV.get(BOUTIQUE_PRODUCT_PREFIX + id);
  let old = null;
  try { old = oldRaw ? JSON.parse(oldRaw) : null; } catch (_) {}

  const imageValues = Array.isArray(body.images) ? body.images : [body.image1, body.image2, body.image3, body.image4];
  let imageMainRaw = boutiqueText(body.imageMain, 2000);
  const mainVideo = boutiqueVideoInfo(imageMainRaw);
  let videoUrlRaw = boutiqueText(body.videoUrl !== undefined ? body.videoUrl : old && old.videoUrl, 2000);
  if (mainVideo) { videoUrlRaw = boutiqueText(body.videoUrl,2000) || imageMainRaw; imageMainRaw = ''; }
  if (videoUrlRaw && !boutiqueVideoInfo(videoUrlRaw)) return json({error:'Le lien vidéo doit être un MP4, un lien YouTube ou un lien Vimeo.'},400);
  if (!imageMainRaw) imageMainRaw = await boutiqueVideoThumbnail(videoUrlRaw, imageValues);
  const ctaUrlRaw = boutiqueText(body.ctaUrl, 2000);
  const checkoutRaw = boutiqueText(body.systemeCheckoutUrl !== undefined ? body.systemeCheckoutUrl : old && old.systemeCheckoutUrl, 2000);
  if (checkoutRaw && !boutiqueUrl(checkoutRaw)) return json({ error: 'Le lien d’achat est invalide. Utilise une adresse https:// complète.' }, 400);
  const promoExpiresRaw = boutiqueText(body.promoExpiresAt, 40);
  const invalidImage = imageMainRaw && !boutiqueUrl(imageMainRaw);
  const invalidCta = ctaUrlRaw && !boutiqueUrl(ctaUrlRaw);
  if (invalidImage || invalidCta) return json({ error: 'Un lien est invalide. Utilise une adresse https:// complète.' }, 400);
  if (promoExpiresRaw && !Number.isFinite(Date.parse(promoExpiresRaw))) return json({ error: 'La date d’expiration de la promotion est invalide.' }, 400);
  const price = boutiqueNumber(body.price);
  const oldPrice = boutiqueNumber(body.oldPrice);
  if ((price != null && price < 0) || (oldPrice != null && oldPrice < 0)) return json({ error: 'Le prix ne peut pas être négatif.' }, 400);

  const testimonialData = boutiqueTestimonials(body, old);
  if (testimonialData.invalidImage) return json({ error: 'Une image de témoignage contient un lien invalide. Utilise une adresse https:// complète.' }, 400);
  const testimonials = testimonialData.items;
  const testimonialTitle = body.testimonialTitle !== undefined
    ? boutiqueText(body.testimonialTitle, 180)
    : boutiqueText(old && old.testimonialTitle, 180);
  const firstTextTestimonial = testimonials.find((item) => item.type === 'text') || null;

  const ctaType = BOUTIQUE_CTA_TYPES.includes(body.ctaType) ? body.ctaType : 'en-savoir-plus';
  const now = new Date().toISOString();
  const product = {
    ...(old || {}),
    schemaVersion: 2,
    id,
    slug: boutiqueSlug(body.slug || title),
    portal,
    type: boutiqueText(body.type, 80) || 'autre',
    category: boutiqueText(body.category, 100),
    title,
    shortDescription: boutiqueText(body.shortDescription, 500),
    description: boutiqueText(body.description, 12000),
    price,
    oldPrice,
    priceLabel: boutiqueText(body.priceLabel, 80),
    currency: ['CAD', 'EUR', 'USD'].includes(body.currency) ? body.currency : 'CAD',
    imageMain: boutiqueUrl(imageMainRaw),
    videoUrl: boutiqueUrl(videoUrlRaw),
    videoTitle: boutiqueText(body.videoTitle !== undefined ? body.videoTitle : old && old.videoTitle, 180),
    videoPosition: ['gallery','description','hidden'].includes(body.videoPosition) ? body.videoPosition : (old && old.videoPosition || 'gallery'),
    videoFirst: mainVideo ? true : (body.videoFirst !== undefined ? boutiqueBool(body.videoFirst,false) : !!(old && old.videoFirst)),
    images: imageValues.map(boutiqueUrl).filter(Boolean).slice(0, 4),
    testimonialTitle,
    testimonials,
    testimonialQuote: firstTextTestimonial ? boutiqueText(firstTextTestimonial.text, 1200) : '',
    testimonialAuthor: firstTextTestimonial ? boutiqueText(firstTextTestimonial.author, 120) : '',
    ctaType,
    ctaUrl: boutiqueUrl(ctaUrlRaw),
    systemeCheckoutUrl: boutiqueUrl(checkoutRaw),
    order: Math.max(0, Math.trunc(boutiqueNumber(body.order, 0))),
    active: boutiqueBool(body.active, false),
    featured: boutiqueBool(body.featured, false),
    promoCode: boutiqueText(body.promoCode, 80),
    promoText: boutiqueText(body.promoText, 500),
    promoExpiresAt: promoExpiresRaw ? new Date(promoExpiresRaw).toISOString() : '',
    createdAt: old && old.createdAt ? old.createdAt : now,
    updatedAt: now
  };

  await env.CASHFLOW_KV.put(BOUTIQUE_PRODUCT_PREFIX + id, JSON.stringify(product));
  const ids = await boutiqueIndex(env);
  if (!ids.includes(id)) {
    ids.push(id);
    await env.CASHFLOW_KV.put(BOUTIQUE_INDEX_KEY, JSON.stringify(ids));
  }
  return json({ success: true, product });
}

async function handleBoutiqueProductDelete(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json().catch(() => ({}));
  const id = boutiqueText(body.id, 100).replace(/[^a-zA-Z0-9_-]/g, '');
  if (!id) return json({ error: 'Identifiant requis.' }, 400);
  await env.CASHFLOW_KV.delete(BOUTIQUE_PRODUCT_PREFIX + id);
  const ids = (await boutiqueIndex(env)).filter((item) => item !== id);
  await env.CASHFLOW_KV.put(BOUTIQUE_INDEX_KEY, JSON.stringify(ids));
  return json({ success: true });
}

async function handleBoutiqueSettingsAdmin(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  if (request.method === 'GET') return json({ settings: await boutiqueSettings(env) });
  const body = await request.json().catch(() => ({}));
  const current = await boutiqueSettings(env);
  const incomingPortals = Array.isArray(body.portals) ? body.portals : [];
  const appointmentRaw = boutiqueText(body.appointmentUrl, 2000);
  if (appointmentRaw && !boutiqueUrl(appointmentRaw)) return json({ error: 'Le lien central du rendez-vous est invalide.' }, 400);
  const invalidPortalImage = incomingPortals.some((portal) => {
    const image = boutiqueText(portal && portal.imageUrl, 2000);
    return image && !boutiqueUrl(image);
  });
  if (invalidPortalImage) return json({ error: 'Une image de portail contient un lien invalide.' }, 400);
  const settings = {
    title: boutiqueText(body.title, 120) || current.title,
    heroTitle: boutiqueText(body.heroTitle, 240) || current.heroTitle,
    heroText: boutiqueText(body.heroText, 1200) || current.heroText,
    appointmentUrl: boutiqueUrl(appointmentRaw),
    appointmentLabel: boutiqueText(body.appointmentLabel, 80) || 'Prendre un rendez-vous',
    portals: BOUTIQUE_DEFAULT_PORTALS.map((fallback) => {
      const incoming = incomingPortals.find((item) => item && item.id === fallback.id) || {};
      const prior = current.portals.find((item) => item && item.id === fallback.id) || fallback;
      const imageRaw = boutiqueText(incoming.imageUrl, 2000);
      return {
        id: fallback.id,
        name: boutiqueText(incoming.name, 80) || prior.name || fallback.name,
        intro: boutiqueText(incoming.intro, 500) || prior.intro || fallback.intro,
        imageUrl: boutiqueUrl(imageRaw),
        order: Math.max(0, Math.trunc(boutiqueNumber(incoming.order, prior.order || fallback.order))),
        active: boutiqueBool(incoming.active, prior.active !== false)
      };
    }),
    updatedAt: new Date().toISOString()
  };
  await env.CASHFLOW_KV.put(BOUTIQUE_SETTINGS_KEY, JSON.stringify(settings));
  return json({ success: true, settings });
}

async function handleBoutiqueCatalog(request, env) {
  const url = new URL(request.url);
  const portal = boutiqueText(url.searchParams.get('portal'), 30).toLowerCase();
  const id = boutiqueText(url.searchParams.get('id'), 100);
  const q = boutiqueText(url.searchParams.get('q'), 200).toLowerCase();
  let products = (await boutiqueProducts(env)).filter((product) => product.active);
  if (portal && BOUTIQUE_PORTALS.includes(portal)) products = products.filter((product) => product.portal === portal);
  if (id) products = products.filter((product) => product.id === id || product.slug === id);
  if (q) products = products.filter((product) =>
    [product.title, product.shortDescription, product.description, product.category, product.type]
      .join(' ').toLowerCase().includes(q)
  );
  const publicProducts = await Promise.all(products.map(async product =>
    boutiquePublicProduct(await boutiqueProductWithThumbnail(product))
  ));
  return boutiqueCors(json({ products: publicProducts, count: products.length }));
}

async function handleBoutiqueConfig(request, env) {
  return boutiqueCors(json({ settings: await boutiqueSettings(env) }));
}


// Une seule page d'inscription Systeme.io, un seul champ et un seul tag.
// Le mot de passe est partagé; chaque portail vérifie ses propres droits.
function portalInvitationSettings(input,previous={}) {
 const out={...previous};
 if(Object.prototype.hasOwnProperty.call(input,'host')) {
  const host=String(input.host||'').trim().toLowerCase();
  if(host&&!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.nyxia\.top$/.test(host))throw Error('Sous-domaine du portail invalide : indique uniquement exemple.nyxia.top.');
  if(host)out.host=host;
 }
 return out;
}
async function dgReadJson(env,key,fallback){const raw=await env.CASHFLOW_KV.get(key);if(!raw)return fallback;try{return JSON.parse(raw)}catch(_){return fallback}}
function dgExistingPortalHost(portal,id){
 const byId={systemeprompt:'portail-prompts.nyxia.top',studio:'portail-prompts.nyxia.top','studio-prompt':'portail-prompts.nyxia.top',lena:'portaillena.nyxia.top',portaillena:'portaillena.nyxia.top','lena-decouvrir-dons':'portaillena.nyxia.top',selena:'portailselena.nyxia.top',portailselena:'portailselena.nyxia.top',alex:'portailalex.nyxia.top',portail_alex:'portailalex.nyxia.top','portail-alex':'portailalex.nyxia.top','alex-devenir-ecrivain':'portailalex.nyxia.top','portail-dylan-reiki':'portaildylanreiki.nyxia.top',portaildylanreiki:'portaildylanreiki.nyxia.top'};
 if(byId[String(id||'').toLowerCase()])return byId[String(id||'').toLowerCase()];
 const name=String(portal.name||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
 return ({'portail lena':'portaillena.nyxia.top','portail selena':'portailselena.nyxia.top','portail alex':'portailalex.nyxia.top','portail dylan':'portaildylanreiki.nyxia.top','portail dylan reiki':'portaildylanreiki.nyxia.top','portail dylan reiki chirurgie astral':'portaildylanreiki.nyxia.top'})[name]||'';
}
async function dgInvitationPortals(env,campaign,email) {
 const registry=await getPortalsList(env),out=[],now=Date.now();
 for(const id of campaign.portalIds||[]) {
  const grant=await dgReadJson(env,dgGrantKey(email,campaign.id,id),null);
  if(!grant)continue;
  const hardEnd=campaign.fixedEndAt?Date.parse(campaign.fixedEndAt):Infinity;
  const end=grant.pending?hardEnd:Math.min(Date.parse(grant.expiresAt||''),hardEnd);
  if(Number.isNaN(end)||end<=now)continue;
  const portal=registry.find(p=>p.id===id)||{};
  const host=portal.host||dgExistingPortalHost(portal,id);
  if(!portal.host&&host&&registry.some(p=>p.id===id)){const fresh=await getPortalsList(env),p=fresh.find(p=>p.id===id);if(p&&!p.host){p.host=host;await env.CASHFLOW_KV.put('univers:portals',JSON.stringify(fresh));portal.host=host}}
  if(!/^[a-z0-9.-]+\.nyxia\.top$/.test(host))throw Error('Sous-domaine à enregistrer pour '+(portal.name||id)+' : ouvre Outils → Raccorder les portails dans ton Super Admin.');
  out.push({id,name:portal.name||id,loginUrl:'https://'+host+'/login.html',startsAt:campaign.fixedStartAt||'',expiresAt:Number.isFinite(end)?new Date(end).toISOString():null});
 }
 return out;
}
async function dgReadInvitation(env,token) {
 if(!token)return{error:'Ce lien personnel est absent ou invalide.',status:400};
 const key='password-reset:univers:'+await dgInvitationHash(token),record=await dgReadJson(env,key,null);
 if(!record||!record.email||(!record.campaignId&&!Array.isArray(record.campaignIds)))return{error:'Ce lien est invalide ou expiré. Demande un nouveau lien.',status:410};
 const ids=Array.isArray(record.campaignIds)?record.campaignIds:[record.campaignId];
 const campaigns=(await dgReadCampaigns(env)).filter(c=>ids.includes(c.id)&&c.status==='active');
 const portals=await dgCombinedPortals(env,campaigns,record.email);
 if(!portals.length)return{error:'Cet Accès Gratuit au portail est terminé ou a été retiré.',status:403};
 return{key,record,campaign:campaigns[0],campaigns,portals};
}
async function handleDgInvitationInfo(request,env) {
 const body=await request.json().catch(()=>({})),invitation=await dgReadInvitation(env,String(body.token||'').trim());
 if(invitation.error)return dgCors(json({error:invitation.error},invitation.status));
 const client=await dgReadJson(env,'client:'+invitation.record.email,{});
 return dgCors(json({ok:true,existingAccount:!!(client.passwordHash||client.password),portals:invitation.portals}));
}
async function handleDgFirstPassword(request,env) {
 const b=await request.json().catch(()=>({})),password=String(b.password||''),confirm=String(b.confirm||'');
 if(password.length<8)return dgCors(json({error:'Le mot de passe doit contenir au moins 8 caractères.'},400));
 if(password!==confirm)return dgCors(json({error:'Les deux mots de passe ne correspondent pas.'},400));
 const invitation=await dgReadInvitation(env,String(b.token||'').trim());
 if(invitation.error)return dgCors(json({error:invitation.error},invitation.status));
 const email=dgEmail(invitation.record.email),client=await dgReadJson(env,'client:'+email,null)||{email,firstName:'',products:[],active:true,studioTrialOnly:true,portalTrialOnly:true,createdAt:dgNow()};
 if(client.active===false)return dgCors(json({error:'Ce compte n’est pas actif.'},403));
 if(client.passwordHash||client.password)return dgCors(json({error:'Ce compte possède déjà un mot de passe. Connecte-toi avec celui-ci.',portals:invitation.portals},409));
 client.email=email;client.salt=randomSalt();client.passwordHash=await hashPassword(password,client.salt);client.authVersion=randomToken();
 if(!(client.products||[]).some(id=>['systemeprompt','studio','studio-prompt'].includes(id)))client.studioTrialOnly=true;
 delete client.password;await env.CASHFLOW_KV.put('client:'+email,JSON.stringify(client));await env.CASHFLOW_KV.delete(invitation.key);
 return dgCors(json({ok:true,message:'Ton mot de passe est créé.',portals:invitation.portals}));
}

// Point d'entrée stable pour la page d'inscription Systeme.io existante.
const DG_REGISTRATION_CAMPAIGN='univers:access:registration-campaign';
const DG_REGISTRATION_KEY='univers:access:registration-key';
async function handleDgRegistration(request,env) {
 if(!(await requireAdmin(request,env)))return json({error:'Non autorisé.'},401);
 let page=new URL(request.url).searchParams.get('page')||'';
 if(request.method==='POST'){
  const b=await request.json().catch(()=>({}));
  page=b.registrationUrl||((await dgReadCampaigns(env)).find(c=>c.id===dgId(b.campaignId))||{}).registrationUrl||page;
 }
 if(page&&!dgRegistrationPage(page))return json({error:'URL d’inscription invalide.'},400);
 let key=await env.CASHFLOW_KV.get(DG_REGISTRATION_KEY);
 if(!key){key=crypto.randomUUID().replace(/-/g,'')+crypto.randomUUID().replace(/-/g,'');await env.CASHFLOW_KV.put(DG_REGISTRATION_KEY,key);}
 const webhookUrl='https://univers.nyxia.top/api/access/register?key='+encodeURIComponent(key)+(page?'&page='+encodeURIComponent(dgRegistrationPage(page)):'');
 return json({success:true,webhookUrl});
}
// Trace protégée : distingue une inscription Systeme.io du test manuel.
async function dgTraceWebhook(request,env,handler) {
 const u=new URL(request.url),supplied=u.searchParams.get('key');
 let expected;
 if(u.pathname==='/api/access/register')expected=await env.CASHFLOW_KV.get(DG_REGISTRATION_KEY);
 else {const campaign=(await dgReadCampaigns(env)).find(c=>c.id===dgId(u.searchParams.get('campaign')));expected=campaign&&campaign.webhookKey;}
 // Ne pas laisser des appels non autorisés remplacer le diagnostic.
 if(!expected||!supplied||supplied!==expected)return handler(request,env);
 const body=await request.clone().json().catch(()=>({}));
 const automatic=body.type==='contact.optin.completed'||body.type==='customer.sale.completed';
 const key='univers:access:webhook:last:'+ (automatic?'automatic':'manual');
 const receipt={receivedAt:new Date().toISOString(),source:automatic?'systeme.io':'test ou autre format',event:String(body.type||''),email:dgExtractEmail(body),state:'received'};
 async function save(){try{await env.CASHFLOW_KV.put(key,JSON.stringify(receipt),{expirationTtl:604800});}catch(e){console.error('Trace webhook NyXia indisponible');}}
 await save();
 try {
  const response=await handler(request,env),result=await response.clone().json().catch(()=>({}));
  receipt.finishedAt=new Date().toISOString();receipt.status=response.status;receipt.state=response.ok?'completed':'failed';
  receipt.message=result.error||(result.invitation&&result.invitation.invitationSent?'Lien enregistré et tag d’envoi accepté par Systeme.io. La livraison du courriel dépend de Systeme.io.':'Traitement terminé.');
  await save();return response;
 }catch(e){receipt.finishedAt=new Date().toISOString();receipt.status=500;receipt.state='failed';receipt.message='Erreur pendant le traitement du webhook.';await save();throw e;}
}
async function handleDgWebhookStatus(request,env) {
 if(!(await requireAdmin(request,env)))return json({error:'Non autorisé.'},401);
 const automatic=await dgReadJson(env,'univers:access:webhook:last:automatic',null);
 const manual=await dgReadJson(env,'univers:access:webhook:last:manual',null);
 const response=json({success:true,automatic,manual});response.headers.set('Cache-Control','private, no-store');return response;
}

async function handleDgRegister(request,env) {
 const url=new URL(request.url),expected=await env.CASHFLOW_KV.get(DG_REGISTRATION_KEY),supplied=url.searchParams.get('key');
 if(!expected||!supplied||supplied!==expected)return dgCors(json({error:'Webhook d’inscription invalide.'},403));
 const body=await request.json().catch(()=>({})),email=dgExtractEmail(body);
 if(!email)return dgCors(json({error:'Courriel introuvable dans le webhook.'},400));
 try {
  let page=url.searchParams.get('page')||'';
  if(!page){
   const pages=[...new Set((await dgReadCampaigns(env)).filter(dgCampaignObtainable).map(c=>dgRegistrationPage(c.registrationUrl)).filter(Boolean))];
   if(pages.length!==1)throw Error('Copie le webhook de la page concernée dans Dégustation : aucune sélection de campagne n’est nécessaire.');
   page=pages[0];
  }
  return dgCors(json(await dgRegisterCampaigns(env,await dgPageCampaigns(env,page),email)));
 }catch(e){console.error('Inscription NyXia',e);return dgCors(json({error:e.message},502));}
}

// Portails configurables (KV univers:portals)
async function getPortalsList(env) {
  const raw = await env.CASHFLOW_KV.get('univers:portals');
  if (raw) {
    try { return JSON.parse(raw); } catch (_) {}
  }
  // Défaut initial
  const defaults = [
    { id: 'systemeprompt', name: 'Studio Prompt', active: true },
    { id: 'cercles', name: 'Les Cercles', active: true },
    { id: 'repertoire', name: 'Le Répertoire', active: true },
    { id: 'affiliation', name: 'Affiliation', active: true },
    { id: 'marketplace', name: 'Marketplace', active: true }
  ];
  await env.CASHFLOW_KV.put('univers:portals', JSON.stringify(defaults));
  return defaults;
}

async function handleListPortals(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const portals = await getPortalsList(env);
  return json({ portals });
}

async function handleSavePortals(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json();
  let portals = body.portals;
  if (!Array.isArray(portals)) return json({ error: 'Liste invalide.' }, 400);
  const previousPortals=await getPortalsList(env);
  try { portals = portals.map(p => ({
    ...portalInvitationSettings(p,previousPortals.find(x=>x.id===p.id)||{}),
    id: String(p.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, ''),
    name: String(p.name || '').trim(),
    active: p.active !== false
  })).filter(p => p.id && p.name); } catch(e) { return json({error:e.message},400); }
  await env.CASHFLOW_KV.put('univers:portals', JSON.stringify(portals));
  return json({ success: true, portals });
}

async function handleAddPortal(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json();
  const id = String(body.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  const name = String(body.name || '').trim();
  if (!id || !name) return json({ error: 'Identifiant et nom requis.' }, 400);
  const portals = await getPortalsList(env);
  if (portals.some(p => p.id === id)) return json({ error: 'Ce portail existe déjà.' }, 409);
  try { portals.push({ ...portalInvitationSettings(body), id, name, active: true }); } catch(e) { return json({error:e.message},400); }
  await env.CASHFLOW_KV.put('univers:portals', JSON.stringify(portals));
  return json({ success: true, portals });
}

async function handleRemovePortal(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json();
  const id = String(body.id || '').trim();
  let portals = await getPortalsList(env);
  portals = portals.filter(p => p.id !== id);
  await env.CASHFLOW_KV.put('univers:portals', JSON.stringify(portals));
  return json({ success: true, portals });
}

// Nettoyage ciblé et protégé des entrées Léna du registre de portails.
// Ne touche ni aux fiches clients, ni aux campagnes, ni aux grants.
async function handleCleanupLenaPortals(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error:'Non autorisé.' },401);
  const raw=await env.CASHFLOW_KV.get('univers:portals');
  if(!raw)return json({error:'Registre des portails absent.'},404);
  let portals;try{portals=JSON.parse(raw);}catch(_){return json({error:'Registre illisible.'},400);}
  if(!Array.isArray(portals))return json({error:'Format de registre invalide.'},400);
  const lenaName=p=>/^(portail[\s_-]*)?l[ée]na([\s_-]*portail)?$/i.test(String(p.name||'').trim());
  const candidates=portals.filter(p=>lenaName(p)&&p.id!=='lena');
  if(!portals.some(p=>p.id==='lena'))return json({error:'L’identifiant officiel lena est absent. Aucune suppression effectuée.'},409);
  const campaigns=await dgReadCampaigns(env);
  const inCampaign=new Set(campaigns.flatMap(c=>c.portalIds||[]));
  // Si la pagination KV est incomplète, on ne fait aucune suppression.
  let grantKeys=[],cursor;do{const page=await env.CASHFLOW_KV.list({prefix:DG_GRANT_PREFIX,cursor});grantKeys.push(...(page.keys||[]));cursor=page.list_complete?null:page.cursor;if(!page.list_complete&&!cursor)return json({error:'Impossible de vérifier tous les accès temporaires.'},409);}while(cursor);
  const inGrants=new Set();for(const k of grantKeys){try{const g=JSON.parse(await env.CASHFLOW_KV.get(k.name)||'{}');if(g.portalId)inGrants.add(g.portalId);}catch(_){return json({error:'Accès temporaire illisible : nettoyage annulé.'},409);}}
  let clientKeys=[];cursor=undefined;do{const page=await env.CASHFLOW_KV.list({prefix:'client:',cursor});clientKeys.push(...(page.keys||[]));cursor=page.list_complete?null:page.cursor;if(!page.list_complete&&!cursor)return json({error:'Impossible de vérifier tous les clients.'},409);}while(cursor);
  const inClients=new Set();for(const k of clientKeys){try{const c=JSON.parse(await env.CASHFLOW_KV.get(k.name)||'{}');for(const id of c.products||[])inClients.add(String(id));}catch(_){return json({error:'Fiche client illisible : nettoyage annulé.'},409);}}
  const permanent=await dgReadPermanent(env),inPermanent=new Set(permanent.flatMap(p=>p.portalIds||[]));
  const protectedIds=candidates.filter(p=>inCampaign.has(p.id)||inGrants.has(p.id)||inClients.has(p.id)||inPermanent.has(p.id)).map(p=>p.id);
  const removable=candidates.filter(p=>!protectedIds.includes(p.id)).map(p=>p.id);
  if(removable.length){portals=portals.filter(p=>!removable.includes(p.id));await env.CASHFLOW_KV.put('univers:portals',JSON.stringify(portals));}
  return json({success:true,removed:removable,protected:protectedIds,remaining:portals.filter(lenaName).map(p=>({id:p.id,name:p.name}))});
}

// Clients portails (même format KV que Studio : client:email)
async function handleListPortalClients(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const list = await env.CASHFLOW_KV.list({ prefix: 'client:' });
  const clients = [];
  for (const key of list.keys || []) {
    const raw = await env.CASHFLOW_KV.get(key.name);
    if (!raw) continue;
    try {
      const c = JSON.parse(raw);
      clients.push({
        email: c.email || key.name.replace('client:', ''),
        firstName: c.firstName || '',
        lastName: c.lastName || '',
        name: c.name || '',
        products: c.products || [],
        active: c.active !== false,
        createdAt: c.createdAt || ''
      });
    } catch (_) {}
  }
  clients.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return json({ clients });
}

async function handleCreatePortalClient(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json();
  const email = (body.email || '').toLowerCase().trim();
  const password = body.password || '';
  const firstName = (body.firstName || body.prenom || '').trim();
  const lastName = (body.lastName || '').trim();
  const products = Array.isArray(body.products) ? body.products : [];

  if (!email || !password) return json({ error: 'Courriel et mot de passe requis.' }, 400);
  if (password.length < 6) return json({ error: 'Mot de passe : minimum 6 caractères.' }, 400);
  if (!products.length) return json({ error: 'Sélectionne au moins un portail.' }, 400);

  const existingRaw = await env.CASHFLOW_KV.get('client:' + email);

  // 1 courriel = 1 client : on AJOUTE des portails/produits, on ne refuse pas
  if (existingRaw) {
    const client = JSON.parse(existingRaw);
    const current = Array.isArray(client.products) ? client.products.slice() : [];
    const added = [];
    for (const p of products) {
      if (!current.map(String).includes(String(p))) {
        current.push(p);
        added.push(p);
      }
    }
    client.products = current;
    if (firstName) client.firstName = firstName;
    if (lastName) client.lastName = lastName;
    if (firstName || lastName) client.name = (firstName + ' ' + lastName).trim() || firstName;
    if (password && password.length >= 6) {
      const salt = randomSalt();
      client.salt = salt;
      client.passwordHash = await hashPassword(password, salt);
      client.password = password;
    }
    client.active = true;
    client.updatedAt = new Date().toISOString();
    await env.CASHFLOW_KV.put('client:' + email, JSON.stringify(client));

    if (current.includes('cercles') || current.includes('affiliation')) {
      try {
        const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
        if (!exists) {
          const userId = generateId();
          let code = generateCode();
          const passwordHashAffil = await hashPasswordAffil(password || crypto.randomUUID().slice(0, 10));
          await env.DB.prepare(
            `INSERT INTO users (id, email, password_hash, full_name, role, affiliate_code, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'affiliate', ?, datetime('now'), datetime('now'))`
          ).bind(userId, email, passwordHashAffil, firstName || email.split('@')[0], code).run();
        }
      } catch (e) { console.error('D1 client', e); }
    }

    return json({
      success: true,
      email,
      products: client.products,
      added,
      merged: true,
      message: added.length ? 'Client existant : portail(s) ajouté(s).' : 'Déjà inscrit à ces portails.'
    });
  }

  // Nouveau client
  const salt = randomSalt();
  const passwordHash = await hashPassword(password, salt);

  const client = {
    firstName,
    lastName,
    name: (firstName + ' ' + lastName).trim() || firstName,
    email,
    password,
    passwordHash,
    salt,
    role: 'client',
    products,
    active: true,
    createdAt: new Date().toISOString()
  };
  await env.CASHFLOW_KV.put('client:' + email, JSON.stringify(client));

  if (products.includes('cercles') || products.includes('affiliation')) {
    try {
      const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
      if (!exists) {
        const userId = generateId();
        let code = generateCode();
        const passwordHashAffil = await hashPasswordAffil(password);
        await env.DB.prepare(
          `INSERT INTO users (id, email, password_hash, full_name, role, affiliate_code, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'affiliate', ?, datetime('now'), datetime('now'))`
        ).bind(userId, email, passwordHashAffil, firstName || email.split('@')[0], code).run();
      }
    } catch (e) { console.error('D1 client', e); }
  }

  return json({ success: true, email, products, merged: false });
}

// Modification sécurisée d'un client existant, sans suppression et sans changement de courriel.
async function handleUpdatePortalClient(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json().catch(() => ({}));
  const email = String(body.email || '').toLowerCase().trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Courriel invalide.' }, 400);
  const key = 'client:' + email, raw = await env.CASHFLOW_KV.get(key);
  if (!raw) return json({ error: 'Client introuvable.' }, 404);
  let client;
  try { client = JSON.parse(raw); } catch (_) { return json({ error: 'Fiche client illisible.' }, 500); }
  if (String(client.email || email).toLowerCase() !== email) return json({ error: 'Identifiant de compte incohérent.' }, 409);
  if (!Array.isArray(body.products) || body.products.length > 200 ||
      body.products.some((id) => typeof id !== 'string' || !/^[a-z0-9_-]{1,100}$/i.test(id)))
    return json({ error: 'Liste des portails invalide.' }, 400);
  const products = [...new Set(body.products)];
  const available = await getPortalsList(env);
  const known = new Set(available.map((p) => String(p.id)));
  const previous = new Set(Array.isArray(client.products) ? client.products.map(String) : []);
  if (products.some((id) => !known.has(id) && !previous.has(id)))
    return json({ error: 'Un portail sélectionné est inconnu.' }, 400);
  const firstName = String(body.firstName == null ? '' : body.firstName).trim().slice(0, 100);
  const lastName = String(body.lastName == null ? '' : body.lastName).trim().slice(0, 100);
  if (!firstName) return json({ error: 'Prénom requis.' }, 400);
  if (body.password != null && typeof body.password !== 'string')
    return json({ error: 'Mot de passe invalide.' }, 400);
  const password = body.password || '';
  if (password && password.length < 8) return json({ error: 'Mot de passe : minimum 8 caractères.' }, 400);
  if (password && password.length > 256) return json({ error: 'Mot de passe trop long.' }, 400);

  // Synchronisation du compte D1 (Cercles / affiliation) lorsqu'il existe.
  if (env.DB) {
    try {
      const existingD1 = await env.DB.prepare('SELECT id FROM users WHERE email = ? LIMIT 1').bind(email).first();
      if (existingD1) {
        const d1Password = password ? await hashPasswordAffil(password) : null;
        await env.DB.prepare(
          "UPDATE users SET full_name = ?, password_hash = COALESCE(?, password_hash), updated_at = datetime('now') WHERE id = ?"
        ).bind((firstName + ' ' + lastName).trim(), d1Password, existingD1.id).run();
      }
    } catch (e) {
      console.error('Synchronisation du client lié D1', e);
      return json({ error: 'Synchronisation du compte lié impossible. Le compte portail n’a pas été modifié.' }, 500);
    }
  }
  client.firstName = firstName;
  client.lastName = lastName;
  client.name = (firstName + ' ' + lastName).trim();
  client.products = products;
  if (password) {
    client.salt = randomSalt();
    client.passwordHash = await hashPassword(password, client.salt);
    client.authVersion = randomToken();
    delete client.password; // Aucun nouveau mot de passe en clair.
  }
  client.updatedAt = new Date().toISOString();
  await env.CASHFLOW_KV.put(key, JSON.stringify(client));
  if (password) {
    try { await nyxResetRevoke(env, email); }
    catch (e) { console.error('Révocation des sessions', e); }
  }
  return json({ success: true, email, products: client.products });
}

async function handleDeletePortalClient(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json();
  const email = (body.email || '').toLowerCase().trim();
  if (!email) return json({ error: 'Email requis.' }, 400);
  await env.CASHFLOW_KV.delete('client:' + email);
  return json({ success: true });
}


// ───────────── DÉGUSTATIONS & ACCÈS TEMPORAIRES NYXIA ─────────────
// Administration centralisée. Les portails disponibles proviennent TOUJOURS de univers:portals.
const DG_CAMPAIGNS_KEY = 'univers:degustations';
const DG_PERMANENT_KEY = 'univers:access:permanent';
const DG_GRANT_PREFIX = 'univers:access:grant:';
const DG_ACTIVATION_PREFIX = 'univers:access:activation:';
const DG_OWNER_EMAIL = 'magiquebusiness@gmail.com';

function dgEmail(v) { return String(v || '').trim().toLowerCase(); }
function dgId(v) { return String(v || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 100); }
function dgText(v, max = 2000) { return String(v == null ? '' : v).trim().slice(0, max); }
function dgUrl(v) {
  const s = dgText(v, 2000); if (!s) return '';
  try { const u = new URL(s); return ['http:','https:'].includes(u.protocol) ? u.toString() : ''; } catch (_) { return ''; }
}
function dgNumber(v, fallback = null) { if (v === '' || v == null) return fallback; const n = Number(v); return Number.isFinite(n) ? n : fallback; }
function dgNow() { return new Date().toISOString(); }
function dgGrantKey(email, campaignId, portalId) { return DG_GRANT_PREFIX + encodeURIComponent(dgEmail(email)) + ':' + dgId(campaignId) + ':' + dgId(portalId); }
function dgActivationKey(email, campaignId) { return DG_ACTIVATION_PREFIX + encodeURIComponent(dgEmail(email)) + ':' + dgId(campaignId); }

async function dgReadCampaigns(env) {
  const raw = await env.CASHFLOW_KV.get(DG_CAMPAIGNS_KEY);
  if (!raw) return [];
  try { const list = JSON.parse(raw); return Array.isArray(list) ? list : []; } catch (_) { return []; }
}
async function dgWriteCampaigns(env, list) { await env.CASHFLOW_KV.put(DG_CAMPAIGNS_KEY, JSON.stringify(list)); }

async function dgReadPermanent(env) {
  let list = [];
  const raw = await env.CASHFLOW_KV.get(DG_PERMANENT_KEY);
  if (raw) { try { const p = JSON.parse(raw); if (Array.isArray(p)) list = p; } catch (_) {} }
  const owner = list.find((x) => dgEmail(x && x.email) === DG_OWNER_EMAIL);
  if (owner) {
    owner.email = DG_OWNER_EMAIL; owner.role = 'owner'; owner.allPortals = true; owner.portalIds = []; owner.protected = true;
    if (!owner.createdAt) owner.createdAt = dgNow();
  } else {
    list.unshift({ email: DG_OWNER_EMAIL, role: 'owner', allPortals: true, portalIds: [], note: 'OWNER NyXia — accès permanent protégé', protected: true, createdAt: dgNow(), updatedAt: dgNow() });
  }
  await env.CASHFLOW_KV.put(DG_PERMANENT_KEY, JSON.stringify(list));
  return list;
}
async function dgWritePermanent(env, list) {
  // L'OWNER ne peut jamais disparaître ni perdre l'accès aux futurs portails.
  list = (Array.isArray(list) ? list : []).filter((x) => dgEmail(x && x.email) !== DG_OWNER_EMAIL);
  list.unshift({ email: DG_OWNER_EMAIL, role: 'owner', allPortals: true, portalIds: [], note: 'OWNER NyXia — accès permanent protégé', protected: true, createdAt: dgNow(), updatedAt: dgNow() });
  await env.CASHFLOW_KV.put(DG_PERMANENT_KEY, JSON.stringify(list));
  return list;
}

async function dgNormalizeCampaign(env, body, existing) {
  const portals = await getPortalsList(env);
  const validIds = new Set((portals || []).map((p) => p.id));
  const portalIds = Array.isArray(body.portalIds) ? body.portalIds.map(dgId).filter((id) => validIds.has(id)) : [];
  const name = dgText(body.name, 180);
  const durationHours = Math.max(1, Math.round(dgNumber(body.durationHours, 72) || 72));
  const fixedStartRaw = dgText(body.fixedStartAt, 60);
  const fixedStartAt = fixedStartRaw && Number.isFinite(Date.parse(fixedStartRaw)) ? new Date(fixedStartRaw).toISOString() : '';
  if (fixedStartRaw && !fixedStartAt) throw new Error('La date de début des accès est invalide.');
  const fixedEndRaw = dgText(body.fixedEndAt, 60);
  const fixedEndAt = fixedEndRaw && Number.isFinite(Date.parse(fixedEndRaw)) ? new Date(fixedEndRaw).toISOString() : '';
  if (fixedEndRaw && !fixedEndAt) throw new Error('La date de fin des accès est invalide.');
  if (fixedStartAt && !fixedEndAt) throw new Error('Indique également la fin des accès.');
  if (fixedStartAt && fixedEndAt && Date.parse(fixedStartAt) >= Date.parse(fixedEndAt)) throw new Error('La fin des accès doit être après le début.');
  // Fin commune : l’accès commence à l’activation, et non à la première connexion.
  const startMode = fixedEndAt ? 'activation' : (body.startMode === 'activation' ? 'activation' : 'first_login');
  const status = ['draft','active','ended'].includes(body.status) ? body.status : 'draft';
  // Anciennes campagnes : conserver leurs limites sans les exposer comme doublons.
  // Campagnes à dates fixes : seules les dates de début/fin des accès font foi.
  const legacyFrom = existing && existing.availableFrom || '';
  const legacyUntil = existing && existing.availableUntil || '';
  const availableFrom = fixedEndAt ? '' : legacyFrom;
  const availableUntil = fixedEndAt ? '' : legacyUntil;
  const registrationRaw = dgText(body.registrationUrl, 2000); const registrationUrl = registrationRaw ? dgUrl(registrationRaw) : '';
  if (registrationRaw && !registrationUrl) throw new Error('Le lien d’inscription Systeme.io est invalide.');
  const checkoutRaw = dgText(body.checkoutUrl, 2000); const checkoutUrl = checkoutRaw ? dgUrl(checkoutRaw) : '';
  if (checkoutRaw && !checkoutUrl) throw new Error('Le lien de paiement est invalide.');
  const afterIn = body.afterExpiry || {};
  const afterType = ['offer','checkout','boutique','appointment','custom'].includes(afterIn.type) ? afterIn.type : 'offer';
  const afterRaw = dgText(afterIn.url, 2000); let afterUrl = afterRaw ? dgUrl(afterRaw) : '';
  if (afterRaw && !afterUrl) throw new Error('Le lien après expiration est invalide.');
  if (afterType === 'boutique' && !afterUrl) afterUrl = 'https://boutique.nyxia.top';
  const continuation = (Array.isArray(body.continuation) ? body.continuation : []).slice(0, 5).map((x) => {
    const raw = dgText(x && x.url, 2000); const url = raw ? dgUrl(raw) : '';
    if (raw && !url) throw new Error('Un lien de continuité est invalide.');
    return { label: dgText(x && x.label, 120), price: dgNumber(x && x.price, null), url };
  }).filter((x) => x.label || x.price != null || x.url);
  return {
    id: dgId(body.id) || (existing && existing.id) || crypto.randomUUID(),
    name, status, portalIds, durationHours, startMode, fixedStartAt, fixedEndAt,
    availableFrom, availableUntil,
    price: dgNumber(body.price, null), currency: ['CAD','EUR','USD'].includes(body.currency) ? body.currency : 'CAD',
    registrationUrl, checkoutUrl, afterExpiry: { type: afterType, url: afterUrl }, continuation,
    webhookKey: (existing && existing.webhookKey) || crypto.randomUUID().replace(/-/g, ''),
    createdAt: (existing && existing.createdAt) || dgNow(), updatedAt: dgNow()
  };
}
function dgCampaignObtainable(c) {
  if (!c || c.status !== 'active') return false;
  const now = Date.now();
  if (c.availableFrom && Date.parse(c.availableFrom) > now) return false;
  if (c.availableUntil && Date.parse(c.availableUntil) < now) return false;
  if (c.fixedEndAt && Date.parse(c.fixedEndAt) <= now) return false;
  // L'inscription peut précéder le début des accès ; le contrôle d'accès fixe l'ouverture. 
  return true;
}

async function dgCreateOrReuseActivation(env, campaign, email, source, forceAdmin) {
  email = dgEmail(email);
  if (!email) throw new Error('Courriel requis.');
  if (!forceAdmin && !dgCampaignObtainable(campaign)) throw new Error('Cette dégustation n’est pas disponible actuellement.');
  if (campaign.fixedEndAt && Date.parse(campaign.fixedEndAt) <= Date.now()) throw new Error('La dégustation est terminée.');
  const aKey = dgActivationKey(email, campaign.id);
  const oldRaw = await env.CASHFLOW_KV.get(aKey);
  if (oldRaw) {
    try {
      const old = JSON.parse(oldRaw);
      if (old && old.campaignId) {
        // Nouvelle inscription : ajouter les portails manquants avec le compteur original.
        // Une nouvelle inscription recrée les accès supprimés, sans réinitialiser les dates.
        const known = Array.isArray(old.portalIds) ? old.portalIds : [];
        for (const portalId of campaign.portalIds || []) {
          const grantKey = dgGrantKey(email, campaign.id, portalId);
          if (await env.CASHFLOW_KV.get(grantKey)) continue;
          await env.CASHFLOW_KV.put(grantKey, JSON.stringify({
            key: grantKey, email, campaignId: campaign.id, campaignName: campaign.name,
            portalId, pending: !!old.pending, startedAt: old.startedAt || '',
            expiresAt: old.expiresAt || '', createdAt: dgNow(), source: source || 'manual'
          }));
        }
        old.portalIds = [...new Set(known.concat(campaign.portalIds || []))];
        await env.CASHFLOW_KV.put(aKey, JSON.stringify(old));
        return old;
      }
    } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
  }
  const pending = !campaign.fixedEndAt && campaign.startMode === 'first_login';
  const startedAt = pending ? '' : dgNow();
  const expiresAt = pending ? '' : (campaign.fixedEndAt || new Date(Date.parse(startedAt) + Number(campaign.durationHours) * 3600000).toISOString());
  const activation = { email, campaignId: campaign.id, campaignName: campaign.name, portalIds: [...(campaign.portalIds || [])], source: source || 'manual', pending, startedAt, expiresAt, createdAt: dgNow() };
  await env.CASHFLOW_KV.put(aKey, JSON.stringify(activation));
  for (const portalId of campaign.portalIds || []) {
    const key = dgGrantKey(email, campaign.id, portalId);
    const existingRaw = await env.CASHFLOW_KV.get(key);
    if (existingRaw) continue; // jamais remettre le compteur à zéro
    const grant = { key, email, campaignId: campaign.id, campaignName: campaign.name, portalId, pending, startedAt, expiresAt, createdAt: dgNow(), source: source || 'manual' };
    await env.CASHFLOW_KV.put(key, JSON.stringify(grant));
  }
  return activation;
}

async function dgStartPendingCampaign(env, email, campaignId) {
  email = dgEmail(email); campaignId = dgId(campaignId);
  const campaigns = await dgReadCampaigns(env);
  const campaign = campaigns.find((c) => c.id === campaignId);
  if (!campaign) return null;
  const aKey = dgActivationKey(email, campaignId);
  let activation = null;
  const raw = await env.CASHFLOW_KV.get(aKey);
  if (raw) { try { activation = JSON.parse(raw); } catch (_) {} }
  if (!activation) return null;
  if (!activation.pending && activation.startedAt) return activation;
  const startedAt = dgNow();
  const expiresAt = campaign.fixedEndAt || new Date(Date.parse(startedAt) + Number(campaign.durationHours || 72) * 3600000).toISOString();
  activation.pending = false; activation.startedAt = startedAt; activation.expiresAt = expiresAt; activation.updatedAt = dgNow();
  await env.CASHFLOW_KV.put(aKey, JSON.stringify(activation));
  // Même compteur pour TOUS les portails de cette campagne.
  for (const portalId of campaign.portalIds || []) {
    const key = dgGrantKey(email, campaignId, portalId);
    const gRaw = await env.CASHFLOW_KV.get(key); if (!gRaw) continue;
    try {
      const g = JSON.parse(gRaw); g.pending = false; g.startedAt = startedAt; g.expiresAt = expiresAt; g.updatedAt = dgNow();
      await env.CASHFLOW_KV.put(key, JSON.stringify(g));
    } catch (_) {}
  }
  return activation;
}

async function dgListGrants(env) {
  const list = await env.CASHFLOW_KV.list({ prefix: DG_GRANT_PREFIX });
  const out = [];
  for (const k of list.keys || []) {
    const raw = await env.CASHFLOW_KV.get(k.name); if (!raw) continue;
    try { const g = JSON.parse(raw); g.key = k.name; out.push(g); } catch (_) {}
  }
  out.sort((a,b) => String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
  return out;
}
async function dgGrantsFor(env, email, portalId) {
  const prefix = DG_GRANT_PREFIX + encodeURIComponent(dgEmail(email)) + ':';
  const list = await env.CASHFLOW_KV.list({ prefix }); const out=[];
  for (const k of list.keys || []) {
    const raw=await env.CASHFLOW_KV.get(k.name); if(!raw)continue;
    try { const g=JSON.parse(raw); if(g.portalId===portalId){g.key=k.name;out.push(g);} } catch(_){}
  }
  return out.sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
}

async function dgCheckAccess(env, email, portalId) {
  email = dgEmail(email); portalId = dgId(portalId);
  if (!email || !portalId) return { allowed:false, reason:'missing' };
  // 1) OWNER / STAFF / TEST permanent.
  const permanent = await dgReadPermanent(env);
  const p = permanent.find((x) => dgEmail(x.email) === email);
  if (p && (p.allPortals || (p.portalIds || []).includes(portalId))) return { allowed:true, accessType:'permanent', role:p.role || 'staff', expiresAt:null };
  // 2) Accès déjà acheté / permanent existant dans le système client. Ne jamais le casser.
  const clientRaw = await env.CASHFLOW_KV.get('client:' + email);
  if (clientRaw) {
    try {
      const client = JSON.parse(clientRaw); const products = Array.isArray(client.products) ? client.products.map((x)=>String(x).toLowerCase()) : [];
      if (client.active !== false && products.includes(portalId)) return { allowed:true, accessType:'purchased', role:client.role || 'client', expiresAt:null };
    } catch (_) {}
  }
  // 3) Dégustation temporaire.
  let grants = await dgGrantsFor(env, email, portalId);
  const pending = grants.find((g) => g.pending);
  if (pending) {
    await dgStartPendingCampaign(env, email, pending.campaignId);
    grants = await dgGrantsFor(env, email, portalId);
  }
  const campaignsForExpiry = await dgReadCampaigns(env);
  const grantEffectiveExpiry = (g) => { const c = campaignsForExpiry.find(x => x.id === g.campaignId); return c && c.fixedEndAt ? Math.min(Date.parse(g.expiresAt || c.fixedEndAt), Date.parse(c.fixedEndAt)) : Date.parse(g.expiresAt || ''); };
  const grantStarted = (g) => { const c = campaignsForExpiry.find(x => x.id === g.campaignId); return !c || !c.fixedStartAt || Date.parse(c.fixedStartAt) <= Date.now(); };
  const active = grants.find((g) => g.expiresAt && grantStarted(g) && grantEffectiveExpiry(g) > Date.now());
  if (active) return { allowed:true, accessType:'temporary', campaignId:active.campaignId, campaignName:active.campaignName, startedAt:active.startedAt, expiresAt:active.expiresAt };
  const awaiting = grants.find((g) => g.expiresAt && !grantStarted(g) && grantEffectiveExpiry(g) > Date.now());
  if (awaiting) return { allowed:false, reason:'not_started', campaignId:awaiting.campaignId, startsAt:(campaignsForExpiry.find(x=>x.id===awaiting.campaignId)||{}).fixedStartAt };
  const expired = grants.find((g) => g.expiresAt && grantEffectiveExpiry(g) <= Date.now());
  if (expired) {
    const campaigns = await dgReadCampaigns(env); const c = campaigns.find((x)=>x.id===expired.campaignId) || {};
    return { allowed:false, reason:'expired', campaignId:expired.campaignId, campaignName:expired.campaignName, expiresAt:expired.expiresAt, afterExpiry:c.afterExpiry || null, continuation:c.continuation || [] };
  }
  return { allowed:false, reason:'no_access' };
}

function dgExtractEmail(body) {
  return dgEmail(body && ((body.data && body.data.contact && body.data.contact.email) || (body.data && body.data.customer && body.data.customer.email) || body.email || body.contact_email || body.contactEmail || (body.contact && body.contact.email) || (body.customer && body.customer.email) || (body.data && body.data.email) || (body.fields && body.fields.email)));
}
async function dgAccessCallerAllowed(request, env) {
  if (await requireAdmin(request, env)) return true;
  const expected = String(env.NYXIA_ACCESS_KEY || '').trim();
  const got = String(request.headers.get('X-NyXia-Access-Key') || '').trim();
  return !!expected && got === expected;
}
function dgCors(res) {
  res.headers.set('Access-Control-Allow-Origin', '*');
  res.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.headers.set('Access-Control-Allow-Headers', 'Content-Type, X-Univers-Token, X-NyXia-Access-Key');
  return res;
}

async function handleDgMeta(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error:'Non autorisé.' },401);
  return json({ success:true, ownerEmail:DG_OWNER_EMAIL, portals:await getPortalsList(env), campaigns:await dgReadCampaigns(env), permanent:await dgReadPermanent(env) });
}
async function handleDgCampaigns(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error:'Non autorisé.' },401);
  if (request.method === 'GET') return json({ campaigns:await dgReadCampaigns(env) });
  const body=await request.json().catch(()=>({})); const campaigns=await dgReadCampaigns(env);
  const existing=body.id?campaigns.find((c)=>c.id===dgId(body.id)):null;
  let c; try{c=await dgNormalizeCampaign(env,body,existing);}catch(e){return json({error:e.message},400);}
  if(!c.name)return json({error:'Nom requis.'},400); if(!c.portalIds.length)return json({error:'Choisis au moins un portail actif.'},400);
  const idx=campaigns.findIndex((x)=>x.id===c.id); if(idx>=0)campaigns[idx]=c;else campaigns.push(c);
  await dgWriteCampaigns(env,campaigns); return json({success:true,campaign:c,campaigns});
}
async function handleDgDeleteCampaign(request, env) {
  if (!(await requireAdmin(request, env))) return json({error:'Non autorisé.'},401);
  const b=await request.json().catch(()=>({})); const id=dgId(b.id); let list=await dgReadCampaigns(env); list=list.filter((c)=>c.id!==id); await dgWriteCampaigns(env,list); return json({success:true,campaigns:list});
}
async function handleDgPermanent(request, env) {
  if (!(await requireAdmin(request, env))) return json({error:'Non autorisé.'},401);
  if(request.method==='GET')return json({permanent:await dgReadPermanent(env)});
  const b=await request.json().catch(()=>({})); const email=dgEmail(b.email); if(!email)return json({error:'Courriel requis.'},400);
  if(email===DG_OWNER_EMAIL)return json({error:'Le compte OWNER est protégé et possède déjà tous les accès.'},400);
  const portals=await getPortalsList(env);const valid=new Set(portals.map((p)=>p.id));const portalIds=Array.isArray(b.portalIds)?b.portalIds.map(dgId).filter((id)=>valid.has(id)):[];
  const allPortals=!!b.allPortals;if(!allPortals&&!portalIds.length)return json({error:'Choisis au moins un portail ou tous les portails.'},400);
  let list=await dgReadPermanent(env);const old=list.find((x)=>dgEmail(x.email)===email);const row={email,role:['staff','test'].includes(b.role)?b.role:'staff',allPortals,portalIds:allPortals?[]:portalIds,note:dgText(b.note,300),protected:false,createdAt:(old&&old.createdAt)||dgNow(),updatedAt:dgNow()};
  const i=list.findIndex((x)=>dgEmail(x.email)===email);if(i>=0)list[i]=row;else list.push(row);list=await dgWritePermanent(env,list);return json({success:true,permanent:list});
}
async function handleDgDeletePermanent(request, env) {
  if (!(await requireAdmin(request, env))) return json({error:'Non autorisé.'},401);
  const b=await request.json().catch(()=>({}));const email=dgEmail(b.email);if(email===DG_OWNER_EMAIL)return json({error:'Impossible de retirer le compte OWNER.'},403);
  let list=await dgReadPermanent(env);list=list.filter((x)=>dgEmail(x.email)!==email);list=await dgWritePermanent(env,list);return json({success:true,permanent:list});
}
async function handleDgGrants(request, env) {
  if (!(await requireAdmin(request, env))) return json({error:'Non autorisé.'},401);return json({grants:await dgListGrants(env)});
}
async function handleDgGrantManual(request, env) {
  if (!(await requireAdmin(request, env))) return json({error:'Non autorisé.'},401);
  const b=await request.json().catch(()=>({}));const email=dgEmail(b.email),campaignId=dgId(b.campaignId);const campaigns=await dgReadCampaigns(env);const c=campaigns.find((x)=>x.id===campaignId);if(!c)return json({error:'Campagne introuvable.'},404);
  try{const activation=await dgCreateOrReuseActivation(env,c,email,'superadmin',true);return json({success:true,activation,grants:await dgListGrants(env)});}catch(e){return json({error:e.message},400);}
}
async function handleDgDeleteGrant(request, env) {
  if (!(await requireAdmin(request, env))) return json({error:'Non autorisé.'},401);
  const b=await request.json().catch(()=>({}));const key=String(b.key||'');if(!key.startsWith(DG_GRANT_PREFIX))return json({error:'Clé invalide.'},400);await env.CASHFLOW_KV.delete(key);return json({success:true});
}
// Invitation unique Systeme.io : générée par le webhook, jamais par un formulaire courriel supplémentaire.
async function dgInvitationHash(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
function dgRegistrationPage(value) {
 try { const u=new URL(String(value||'').trim());if(!['https:','http:'].includes(u.protocol))return '';u.hash='';u.pathname=u.pathname.replace(/\/+$/,'')||'/';u.searchParams.sort();return u.href; } catch(_){return '';}
}
async function dgPageCampaigns(env,page) {
 const normalized=dgRegistrationPage(page);
 if(!normalized)throw Error('Renseigne l’URL de la page d’inscription Systeme.io dans la campagne.');
 return (await dgReadCampaigns(env)).filter(c=>dgCampaignObtainable(c)&&dgRegistrationPage(c.registrationUrl)===normalized);
}
async function dgCombinedPortals(env,campaigns,email) {
 const out=[],byId=new Map();
 for(const campaign of campaigns)for(const portal of await dgInvitationPortals(env,campaign,email)){
  let p=byId.get(portal.id);
  if(!p){p={...portal,accessWindows:[]};byId.set(portal.id,p);out.push(p);}
  p.accessWindows.push({campaignId:campaign.id,campaignName:campaign.name,startsAt:portal.startsAt,expiresAt:portal.expiresAt});
 }
 return out;
}
async function dgRegisterCampaigns(env,campaigns,email) {
 if(!campaigns.length)throw Error('Aucune campagne active disponible pour cette page d’inscription.');
 const activations=[];
 for(const campaign of campaigns)activations.push(await dgCreateOrReuseActivation(env,campaign,email,'systeme.io',false));
 const invitation=await dgSendPasswordInvitation(env,email,campaigns);
 return {success:true,activation:activations[0],activations,invitation};
}

async function dgSendPasswordInvitation(env, email, campaign) {
  const invitationCampaigns=Array.isArray(campaign)?campaign:[campaign];
  if (!env.SYSTEME_API_KEY || !env.SYSTEME_ACTIVATION_FIELD || !env.SYSTEME_ACTIVATION_TAG_ID) {
    throw new Error('Variables Systeme.io manquantes dans le Worker Super Admin 1.');
  }
  const field=String(env.SYSTEME_ACTIVATION_FIELD).trim(), tagId=Number(env.SYSTEME_ACTIVATION_TAG_ID);
  if (!/^[\w-]+$/.test(field) || !Number.isSafeInteger(tagId) || tagId<=0) throw new Error('Configuration Systeme.io invalide.');
  const headers={'X-API-Key':String(env.SYSTEME_API_KEY),'Accept':'application/json'};
  const root='https://api.systeme.io/api';
  const lookup=await fetch(root+'/contacts?email='+encodeURIComponent(email),{headers});
  if(!lookup.ok) throw new Error('Recherche contact Systeme.io : HTTP '+lookup.status);
  const data=await lookup.json();
  const contacts=Array.isArray(data)?data:(data['hydra:member']||data.items||data.contacts||[]);
  const contact=contacts.find(c=>String(c.email||'').trim().toLowerCase()===email);
  if(!contact?.id) throw new Error('Contact introuvable dans Systeme.io.');
  let existingAccount=false;
  const existing=await env.CASHFLOW_KV.get('client:'+email);
  if(existing) {
    // Un compte avec un vrai mot de passe reste intact ; ne pas le réinitialiser.
    let account={};try{account=JSON.parse(existing)}catch(_){}
    if(account.passwordHash||account.password) existingAccount=true;
    // Une fiche incomplète ne doit pas bloquer la première création du mot de passe.
  }
  const tokenBytes=new Uint8Array(32);crypto.getRandomValues(tokenBytes);
  const token=[...tokenBytes].map(x=>x.toString(16).padStart(2,'0')).join('');
  const key='password-reset:univers:'+await dgInvitationHash(token);
  const portals=await dgCombinedPortals(env,invitationCampaigns,email);
  if(!portals.length)throw Error('Aucun Accès Gratuit au portail actif pour ce courriel.');
  const destination='https://univers.nyxia.top/premiere-connexion.html?token='+encodeURIComponent(token);
  await env.CASHFLOW_KV.put(key,JSON.stringify({email,campaignId:invitationCampaigns[0].id,campaignIds:invitationCampaigns.map(c=>c.id),existingAccount,createdAt:new Date().toISOString()}),{expirationTtl:172800});
  try {
    const cId=encodeURIComponent(String(contact.id));
    const saved=await fetch(root+'/contacts/'+cId,{method:'PATCH',headers:{...headers,'Content-Type':'application/merge-patch+json'},body:JSON.stringify({fields:[{slug:field,value:destination.replace(/^https:\/\//, '')}]})});
    if(!saved.ok) throw new Error('Champ activation Systeme.io : HTTP '+saved.status);
    // Réarmement ciblé : un tag déjà présent ne déclenche pas de nouvel e-mail.
    // Il s'agit uniquement du tag dédié à la première activation NyXia.
    const alreadyTagged=Array.isArray(contact.tags)&&contact.tags.some(t=>Number(t?.id||t)===tagId);
    if(alreadyTagged){
      const removed=await fetch(root+'/contacts/'+cId+'/tags/'+tagId,{method:'DELETE',headers});
      if(!removed.ok && removed.status!==404) throw new Error('Réarmement du tag Systeme.io : HTTP '+removed.status);
    }
    const tagged=await fetch(root+'/contacts/'+cId+'/tags',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({tagId})});
    if(!tagged.ok) throw new Error('Tag activation Systeme.io : HTTP '+tagged.status);
    return {existingAccount,invitationSent:true};
  }catch(error) {
    await env.CASHFLOW_KV.delete(key);
    throw error;
  }
}
async function handleDgActivate(request,env) {
 const url=new URL(request.url),campaignId=dgId(url.searchParams.get('campaign')),key=String(url.searchParams.get('key')||'');
 const c=(await dgReadCampaigns(env)).find(x=>x.id===campaignId);
 if(!c||!key||key!==c.webhookKey)return dgCors(json({error:'Webhook invalide.'},403));
 const b=await request.json().catch(()=>({})),email=dgExtractEmail(b);
 if(!email)return dgCors(json({error:'Courriel introuvable dans le webhook.'},400));
 try {
  // Compatibilité : le webhook existant inscrit aussi aux campagnes de la même page.
  const campaigns=dgRegistrationPage(c.registrationUrl)?await dgPageCampaigns(env,c.registrationUrl):(dgCampaignObtainable(c)?[c]:[]);
  return dgCors(json(await dgRegisterCampaigns(env,campaigns,email)));
 }catch(e){console.error('Inscription NyXia',e);return dgCors(json({error:e.message},502));}
}
async function handleDgAccessCheck(request, env) {
  if (!(await dgAccessCallerAllowed(request,env))) return dgCors(json({error:'Non autorisé.'},401));
  let b={};if(request.method==='GET'){const u=new URL(request.url);b={email:u.searchParams.get('email'),portalId:u.searchParams.get('portal')||u.searchParams.get('portalId')};}else b=await request.json().catch(()=>({}));
  return dgCors(json(await dgCheckAccess(env,b.email,b.portalId||b.portal)));
}

// ───────────── FORMATIONS (KV partagé avec le Portail Alex) ─────────────
// Les formations sont stockées dans le MÊME KV que le Portail Alex, à la clé
// formation:{agent}:{id}. Le worker d'Alex les lit directement. Aucun contenu inventé ici :
// le Super Admin ne fait qu'écrire ce que Diane saisit.
const FORMATION_AGENTS = ['diane', 'nyxia', 'eric', 'alex', 'lena', 'selena', 'kael'];

function slugPortail(s) {
  return String(s || '').trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}
const PORTAILS_FORMATION = ['lena','selena','kael','alex','diane','nyxia','eric','studio'];
function formationKey(portail, agent, id) {
  const p = slugPortail(portail) || 'lena';
  return 'formation:' + p + ':' + agent + ':' + id;
}
function formationKeyLegacy(agent, id) { return 'formation:' + agent + ':' + id; }

function slugifyFormationId(s) {
  return String(s || '').trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

const FORMATION_BLOC_TYPES = ['texte', 'image', 'audio', 'video', 'exercice', 'intervention', 'lien'];

// Nettoie/valide un bloc selon son type, sans rien inventer.
function sanitizeFormationBloc(raw) {
  const type = FORMATION_BLOC_TYPES.includes(String(raw && raw.type)) ? raw.type : 'texte';
  const b = { type };
  const str = (v) => (v == null ? '' : String(v));
  if (type === 'texte' || type === 'intervention') { b.contenu = str(raw.contenu); }
  else if (type === 'image') { b.url = str(raw.url).trim(); b.legende = str(raw.legende); }
  else if (type === 'audio' || type === 'video') { b.url = str(raw.url).trim(); b.titre = str(raw.titre); b.intro = str(raw.intro); }
  else if (type === 'exercice') { b.objectif = str(raw.objectif); b.consigne = str(raw.consigne); }
  else if (type === 'lien') { b.url = str(raw.url).trim(); b.titre = str(raw.titre || raw.legende); b.intro = str(raw.intro || raw.contenu); }
  return b;
}

function sanitizeFormationDoc(input) {
  const id = slugifyFormationId(input && (input.id || input.titre));
  const modulesIn = Array.isArray(input && input.modules) ? input.modules : [];
  const modules = modulesIn.map((m, i) => ({
    id: String((m && m.id) || ('m' + (i + 1))).trim() || ('m' + (i + 1)),
    numero: Number.isFinite(m && m.numero) ? m.numero : (i + 1),
    titre: String((m && m.titre) ?? ''),
    prefixMode: ['auto','custom','none'].includes(m && m.prefixMode)?m.prefixMode:'none',
    prefixText: String((m && m.prefixText)||'').slice(0,300),
    blocs: Array.isArray(m && m.blocs) ? m.blocs.map(sanitizeFormationBloc) : []
  }));
  return {
    id,
    titre: String((input && input.titre) || '').trim(),
    description: String((input && input.description) || '').trim(),
    ordre: Number.isFinite(input && input.ordre) ? input.ordre : 0,
    modules
  };
}

async function handleListFormations(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const url = new URL(request.url);
  const asked = String(url.searchParams.get('agent') || 'alex').toLowerCase();
  const catalog = await lirePersonnages(env);
  const allowed = catalog.map(p => p.code).concat(FORMATION_AGENTS);
  const agent = allowed.includes(asked) ? asked : 'alex';
  const portail = slugPortail(url.searchParams.get('portail') || url.searchParams.get('portal') || 'lena');
  const out = [];
  try {
    const list = await env.CASHFLOW_KV.list({ prefix: 'formation:' + portail + ':' + agent + ':' });
    for (const k of list.keys || []) {
      const raw = await env.CASHFLOW_KV.get(k.name);
      if (!raw) continue;
      let doc; try { doc = JSON.parse(raw); } catch (_) { continue; }
      if (doc && doc.id) { doc.portail = portail; out.push(doc); }
    }
  } catch (e) { return json({ error: 'Lecture impossible : ' + e.message }, 500); }
  out.sort((a, b) => (a.ordre || 0) - (b.ordre || 0) || String(a.titre || '').localeCompare(String(b.titre || '')));
  return json({ formations: out });
}

async function handleSaveFormation(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json().catch(() => ({}));
  const asked = String(body.agent || 'alex').toLowerCase();
  const catalog = await lirePersonnages(env);
  const allowed = catalog.map(p => p.code).concat(FORMATION_AGENTS);
  const agent = allowed.includes(asked) ? asked : 'alex';
  const portail = slugPortail(body.portail || body.portal || 'lena');
  const doc = sanitizeFormationDoc(body.formation || body);
  doc.portail = portail;
  doc.agent = agent;
  if (!doc.id) return json({ error: 'Donne au moins un titre à la formation.' }, 400);
  if (!doc.titre) return json({ error: 'Le titre est requis.' }, 400);
  try {
    await env.CASHFLOW_KV.put(formationKey(portail, agent, doc.id), JSON.stringify(doc));
  } catch (e) { return json({ error: 'Enregistrement impossible : ' + e.message }, 500); }
  return json({ success: true, formation: doc });
}

async function handleDeleteFormation(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json().catch(() => ({}));
  const asked = String(body.agent || 'alex').toLowerCase();
  const catalog = await lirePersonnages(env);
  const allowed = catalog.map(p => p.code).concat(FORMATION_AGENTS);
  const agent = allowed.includes(asked) ? asked : 'alex';
  const portail = slugPortail(body.portail || body.portal || 'lena');
  const id = slugifyFormationId(body.id);
  if (!id) return json({ error: 'Identifiant requis.' }, 400);
  try {
    await env.CASHFLOW_KV.delete(formationKey(portail, agent, id));
    await env.CASHFLOW_KV.delete(formationKeyLegacy(agent, id));
  } catch (e) { return json({ error: 'Suppression impossible : ' + e.message }, 500); }
  return json({ success: true });
}

function yearFromDate(d) {
  const m = String(d || '').match(/^(\d{4})/);
  return m ? Number(m[1]) : null;
}
const OVILUS_MODEL_KEY = 'config:ovilus_model';
const OVILUS_MODEL_DEFAULT = 'aion-labs/aion-3.5-mini';
async function handleOvilusModelGet(request, env){
  if(!(await requireAdmin(request,env))) return json({error:'Non autorisé.'},401);
  if(!env.SPIRITUEL_KV) return json({error:'SPIRITUEL_KV absent.'},500);
  const model=(await env.SPIRITUEL_KV.get(OVILUS_MODEL_KEY)) || OVILUS_MODEL_DEFAULT;
  return json({model,storage:'SPIRITUEL_KV'});
}
async function handleOvilusModelSet(request, env){
  if(!(await requireAdmin(request,env))) return json({error:'Non autorisé.'},401);
  if(!env.SPIRITUEL_KV) return json({error:'SPIRITUEL_KV absent.'},500);
  const body=await request.json().catch(()=>({}));
  const model=String(body.model||'').trim();
  if(!model || model.length>180 || !/^[a-zA-Z0-9._:-]+\/[a-zA-Z0-9._:-]+$/.test(model)) return json({error:'Slug OpenRouter invalide.'},400);
  await env.SPIRITUEL_KV.put(OVILUS_MODEL_KEY,model);
  return json({success:true,model,storage:'SPIRITUEL_KV'});
}

const OVILUS_SPIRITUAL_LIST_KEY = 'ovilus:defunts';
const OVILUS_SPIRITUAL_INDEX_KEY = 'ovilus:characters:index';
const OVILUS_SPIRITUAL_CHARACTER_PREFIX = 'ovilus:character:';
function rowToDefunt(row) {
  if (!row) return null;
  const stories = [row.circumstance,row.message,row.incomplete,row.unsaid].filter(Boolean);
  return {id:row.id,prenom:row.prenom,nom:row.nom||'',birth:row.birth||'',death:row.death||'',born:yearFromDate(row.birth),died:yearFromDate(row.death),lieu:row.lieu||'',metier:row.metier||'',circumstance:row.circumstance||'',message:row.message||'',incomplete:row.incomplete||'',unsaid:row.unsaid||'',chronology:row.chronology||'',relationships:row.relationships||'',personality:row.personality||'',voice_style:row.voice_style||'',immutable_facts:row.immutable_facts||'',secrets:row.secrets||'',refusals:row.refusals||'',can_do:row.can_do||'',never_do:row.never_do||'',departure_conditions:row.departure_conditions||'',master_prompt:row.master_prompt||'',notes_admin:row.notes_admin||'',tone:['story','reserved','talkative','grouch','emotional','calm'].includes(row.tone)?row.tone:'story',active:Number(row.active)===1,soiree:row.soiree||'',sort_order:row.sort_order||0,stories};
}
async function ensureDefuntsTable(env){
  if(!env.DB)return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS defunts (id TEXT PRIMARY KEY, prenom TEXT NOT NULL, nom TEXT DEFAULT '', birth TEXT DEFAULT '', death TEXT DEFAULT '', circumstance TEXT DEFAULT '', message TEXT DEFAULT '', incomplete TEXT DEFAULT '', unsaid TEXT DEFAULT '', tone TEXT DEFAULT 'story', active INTEGER DEFAULT 1, soiree TEXT DEFAULT '', sort_order INTEGER DEFAULT 0, created_at TEXT, updated_at TEXT)`).run();
  const extra=[['lieu',"TEXT DEFAULT ''"],['metier',"TEXT DEFAULT ''"],['chronology',"TEXT DEFAULT ''"],['relationships',"TEXT DEFAULT ''"],['personality',"TEXT DEFAULT ''"],['voice_style',"TEXT DEFAULT ''"],['immutable_facts',"TEXT DEFAULT ''"],['secrets',"TEXT DEFAULT ''"],['refusals',"TEXT DEFAULT ''"],['can_do',"TEXT DEFAULT ''"],['never_do',"TEXT DEFAULT ''"],['departure_conditions',"TEXT DEFAULT ''"],['master_prompt',"TEXT DEFAULT ''"],['notes_admin',"TEXT DEFAULT ''"]];
  for(const [n,t] of extra){try{await env.DB.prepare(`ALTER TABLE defunts ADD COLUMN ${n} ${t}`).run();}catch(_){}}
}
async function readDefunts(env){if(!env.DB)return[];await ensureDefuntsTable(env);const r=await env.DB.prepare(`SELECT * FROM defunts ORDER BY sort_order ASC, created_at ASC`).all();return(r.results||[]).map(rowToDefunt);}
async function syncOvilusToSpirituel(env,all){if(!env.SPIRITUEL_KV)throw new Error('SPIRITUEL_KV absent sur le Super Admin.');const list=Array.isArray(all)?all:await readDefunts(env);await env.SPIRITUEL_KV.put(OVILUS_SPIRITUAL_LIST_KEY,JSON.stringify(list));await env.SPIRITUEL_KV.put(OVILUS_SPIRITUAL_INDEX_KEY,JSON.stringify(list.map(x=>x.id)));for(const item of list)await env.SPIRITUEL_KV.put(OVILUS_SPIRITUAL_CHARACTER_PREFIX+item.id,JSON.stringify(item));return list;}
async function handleListDefunts(request,env){if(!(await requireAdmin(request,env)))return json({error:'Non autorisé.'},401);if(!env.DB)return json({error:'DB absente'},500);if(!env.SPIRITUEL_KV)return json({error:'SPIRITUEL_KV absent.'},500);const all=await readDefunts(env);await syncOvilusToSpirituel(env,all);return json({defunts:all,storage:'SPIRITUEL_KV'});}
async function handleSaveDefunt(request,env){
  if(!(await requireAdmin(request,env)))return json({error:'Non autorisé.'},401);if(!env.DB)return json({error:'DB absente'},500);if(!env.SPIRITUEL_KV)return json({error:'SPIRITUEL_KV absent.'},500);await ensureDefuntsTable(env);const body=await request.json().catch(()=>({}));const prenom=String(body.prenom||'').trim();if(!prenom)return json({error:'Le prénom est requis.'},400);const now=new Date().toISOString();const id=String(body.id||crypto.randomUUID());const existing=await env.DB.prepare(`SELECT id, sort_order, created_at FROM defunts WHERE id = ?`).bind(id).first();const f={nom:String(body.nom||'').trim(),birth:String(body.birth||'').trim(),death:String(body.death||'').trim(),lieu:String(body.lieu||'').trim(),metier:String(body.metier||'').trim(),circumstance:String(body.circumstance||'').trim(),message:String(body.message||'').trim(),incomplete:String(body.incomplete||'').trim(),unsaid:String(body.unsaid||'').trim(),chronology:String(body.chronology||'').trim(),relationships:String(body.relationships||'').trim(),personality:String(body.personality||'').trim(),voice_style:String(body.voice_style||'').trim(),immutable_facts:String(body.immutable_facts||'').trim(),secrets:String(body.secrets||'').trim(),refusals:String(body.refusals||'').trim(),can_do:String(body.can_do||'').trim(),never_do:String(body.never_do||'').trim(),departure_conditions:String(body.departure_conditions||'').trim(),master_prompt:String(body.master_prompt||'').slice(0,24000).trim(),notes_admin:String(body.notes_admin||'').trim(),tone:['story','reserved','talkative','grouch','emotional','calm'].includes(body.tone)?body.tone:'story',active:(body.active===false||body.active===0||body.active==='0')?0:1,soiree:String(body.soiree||'').trim()};
  if(existing){await env.DB.prepare(`UPDATE defunts SET prenom=?,nom=?,birth=?,death=?,lieu=?,metier=?,circumstance=?,message=?,incomplete=?,unsaid=?,chronology=?,relationships=?,personality=?,voice_style=?,immutable_facts=?,secrets=?,refusals=?,can_do=?,never_do=?,departure_conditions=?,master_prompt=?,notes_admin=?,tone=?,active=?,soiree=?,updated_at=? WHERE id=?`).bind(prenom,f.nom,f.birth,f.death,f.lieu,f.metier,f.circumstance,f.message,f.incomplete,f.unsaid,f.chronology,f.relationships,f.personality,f.voice_style,f.immutable_facts,f.secrets,f.refusals,f.can_do,f.never_do,f.departure_conditions,f.master_prompt,f.notes_admin,f.tone,f.active,f.soiree,now,id).run();}
  else{const mr=await env.DB.prepare(`SELECT MAX(sort_order) as m FROM defunts`).first();const sort=(mr&&mr.m!=null)?Number(mr.m)+1:0;await env.DB.prepare(`INSERT INTO defunts (id,prenom,nom,birth,death,lieu,metier,circumstance,message,incomplete,unsaid,chronology,relationships,personality,voice_style,immutable_facts,secrets,refusals,can_do,never_do,departure_conditions,master_prompt,notes_admin,tone,active,soiree,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,prenom,f.nom,f.birth,f.death,f.lieu,f.metier,f.circumstance,f.message,f.incomplete,f.unsaid,f.chronology,f.relationships,f.personality,f.voice_style,f.immutable_facts,f.secrets,f.refusals,f.can_do,f.never_do,f.departure_conditions,f.master_prompt,f.notes_admin,f.tone,f.active,f.soiree,sort,now,now).run();}
  const row=await env.DB.prepare(`SELECT * FROM defunts WHERE id = ?`).bind(id).first();const all=await readDefunts(env);await syncOvilusToSpirituel(env,all);return json({success:true,defunt:rowToDefunt(row),storage:'SPIRITUEL_KV'});
}
async function handleDeleteDefunt(request,env){if(!(await requireAdmin(request,env)))return json({error:'Non autorisé.'},401);if(!env.DB)return json({error:'DB absente'},500);if(!env.SPIRITUEL_KV)return json({error:'SPIRITUEL_KV absent.'},500);await ensureDefuntsTable(env);const body=await request.json().catch(()=>({}));const id=String(body.id||'');if(!id)return json({error:'Identifiant requis.'},400);await env.DB.prepare(`DELETE FROM defunts WHERE id = ?`).bind(id).run();try{await env.SPIRITUEL_KV.delete(OVILUS_SPIRITUAL_CHARACTER_PREFIX+id);}catch(_){}const all=await readDefunts(env);await syncOvilusToSpirituel(env,all);return json({success:true});}
async function handleReorderDefunt(request,env){if(!(await requireAdmin(request,env)))return json({error:'Non autorisé.'},401);if(!env.DB)return json({error:'DB absente'},500);if(!env.SPIRITUEL_KV)return json({error:'SPIRITUEL_KV absent.'},500);await ensureDefuntsTable(env);const body=await request.json().catch(()=>({}));const list=await readDefunts(env);const i=list.findIndex(d=>d.id===body.id);if(i<0)return json({error:'Introuvable.'},404);const j=i+Number(body.dir||0);if(j<0||j>=list.length)return json({success:true,defunts:list});const a=list[i],b=list[j];await env.DB.prepare(`UPDATE defunts SET sort_order = ? WHERE id = ?`).bind(b.sort_order,a.id).run();await env.DB.prepare(`UPDATE defunts SET sort_order = ? WHERE id = ?`).bind(a.sort_order,b.id).run();const all=await readDefunts(env);await syncOvilusToSpirituel(env,all);return json({success:true,defunts:all});}
function corsCast(res) {
  res.headers.set('Access-Control-Allow-Origin', '*');
  res.headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.headers.set('Access-Control-Allow-Headers', 'Content-Type');
  return res;
}

async function handleOvilusCast(request, env) {
  const all = await readDefunts(env);
  const defunts = all.filter((d) => d.active).map((d) => ({
    id: d.id,
    name: [d.prenom, d.nom].filter(Boolean).join(' '),
    prenom: d.prenom,
    nom: d.nom,
    born: d.born,
    died: d.died,
    birth: d.birth,
    death: d.death,
    era: (d.born || '') + '-' + (d.died || ''),
    tone: d.tone || 'story',
    circumstance: d.circumstance,
    message: d.message,
    incomplete: d.incomplete,
    unsaid: d.unsaid,
    stories: d.stories,
    soiree: d.soiree || ''
  }));
  return corsCast(json({ defunts }));
}


// ───────────── MESSAGERIE NYXIA — SUPER ADMIN 1 ─────────────
// Compatible avec la messagerie Studio Prompt : mêmes clés CASHFLOW_KV "message:".
async function nyxMsgListAll(env, prefix) {
  const keys = [];
  let cursor;
  do {
    const page = await env.CASHFLOW_KV.list({ prefix, cursor });
    keys.push(...(page.keys || []));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return keys;
}

const NYX_MSG_PORTAL_ALIASES = {
  systemeprompt: 'Studio Prompt',
  studio: 'Studio Prompt',
  studioprompt: 'Studio Prompt',
  lena: 'Portail Léna',
  portaillena: 'Portail Léna',
  selena: 'Portail Séléna',
  portailselena: 'Portail Séléna',
  alex: 'Portail Alex',
  portailalex: 'Portail Alex',
  portail_alex: 'Portail Alex',
  cashflow: 'Portail Éric CashFlow',
  portail_cashflow: 'Portail Éric CashFlow',
  eric: 'Portail Éric CashFlow',
  cercles: 'Les Cercles',
  'les-cercles': 'Les Cercles',
  promoteurs: 'Les Promoteurs',
  'eric-promoteurs': 'Éric Promoteurs',
  eric_promoteurs: 'Éric Promoteurs',
  repertoire: 'Le Répertoire',
  affiliation: 'Affiliation',
  marketplace: 'Marketplace'
};

function nyxMsgNormalizePortalId(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

async function nyxMsgPortalCatalog(env) {
  const map = { ...NYX_MSG_PORTAL_ALIASES };
  try {
    const portals = await getPortalsList(env);
    for (const p of Array.isArray(portals) ? portals : []) {
      const id = nyxMsgNormalizePortalId(p && p.id);
      if (id && p && p.name) map[id] = String(p.name).trim();
    }
  } catch (_) {}
  return map;
}

async function nyxMsgInferClientPortal(env, email, catalog, cache) {
  const normalizedEmail = String(email || '').toLowerCase().trim();
  if (!normalizedEmail) return 'Portail non identifié';
  if (cache.has(normalizedEmail)) return cache.get(normalizedEmail);

  let label = 'Portail non identifié';
  try {
    const raw = await env.CASHFLOW_KV.get('client:' + normalizedEmail);
    if (raw) {
      const client = JSON.parse(raw);
      const products = Array.isArray(client.products) ? client.products : [];
      const labels = [];
      for (const product of products) {
        const id = nyxMsgNormalizePortalId(product);
        const portalLabel = catalog[id] || NYX_MSG_PORTAL_ALIASES[id];
        if (portalLabel && !labels.includes(portalLabel)) labels.push(portalLabel);
      }
      if (labels.length === 1) label = labels[0];
      else if (labels.length > 1) label = 'Plusieurs portails — origine non identifiée';
    }
  } catch (_) {}

  cache.set(normalizedEmail, label);
  return label;
}

async function handleMessagerieInbox(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  if (!env.CASHFLOW_KV) return json({ error: 'CASHFLOW_KV absent.' }, 500);
  const keys = await nyxMsgListAll(env, 'message:');
  const messages = [];
  const portalCatalog = await nyxMsgPortalCatalog(env);
  const portalCache = new Map();

  for (const key of keys) {
    const raw = await env.CASHFLOW_KV.get(key.name);
    if (!raw) continue;
    try {
      const m = JSON.parse(raw);
      if (!m || typeof m !== 'object') continue;
      const isToAdmin = m.to === '__admin__' || m.kind === 'to_admin';
      const isFromAdmin = m.from === 'admin' || m.kind === 'admin' || m.kind === 'broadcast';
      if (!isToAdmin && !isFromAdmin) continue;
      m.key = key.name;

      // Les portails historiques n'enregistraient pas toujours leur nom dans le message.
      // On n'invente surtout plus "Studio Prompt" :
      // - 1 seul portail au dossier client => on peut l'identifier de façon fiable ;
      // - plusieurs portails => on l'indique honnêtement ;
      // - aucun renseignement => "Portail non identifié".
      if (!m.portal && isToAdmin) {
        m.portal = await nyxMsgInferClientPortal(env, m.from, portalCatalog, portalCache);
      }
      if (!m.portal && isFromAdmin) {
        m.portal = await nyxMsgInferClientPortal(env, m.to, portalCatalog, portalCache);
      }

      messages.push(m);
    } catch (_) {}
  }
  messages.sort((a, b) => String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || '')));
  return json({ success: true, messages });
}

async function handleMessagerieRead(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json().catch(() => ({}));
  const keys = Array.isArray(body.keys) ? body.keys.slice(0, 100) : [];
  let updated = 0;
  for (const key of keys) {
    const k = String(key || '');
    if (!k.startsWith('message:__admin__:')) continue;
    const raw = await env.CASHFLOW_KV.get(k);
    if (!raw) continue;
    try {
      const m = JSON.parse(raw);
      m.read = true;
      await env.CASHFLOW_KV.put(k, JSON.stringify(m));
      updated++;
    } catch (_) {}
  }
  return json({ success: true, updated });
}

async function handleMessagerieReply(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json().catch(() => ({}));
  const to = String(body.toEmail || '').toLowerCase().trim();
  const text = String(body.body || '').trim();
  const fromName = String(body.fromName || 'Diane Boyer').trim() || 'Diane Boyer';
  if (!to || !text) return json({ error: 'Destinataire et message requis.' }, 400);
  const recipientRaw = await env.CASHFLOW_KV.get('client:' + to);
  if (!recipientRaw) return json({ error: 'Client introuvable.' }, 404);
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const message = {
    id,
    from: 'admin',
    fromName,
    to,
    subject: String(body.subject || 'Message NyXia'),
    body: text,
    createdAt,
    read: false,
    kind: 'admin',
    portal: String(body.portal || 'NyXia')
  };
  await env.CASHFLOW_KV.put(`message:${to}:${createdAt}_${id}`, JSON.stringify(message));
  return json({ success: true, message });
}


async function handleMessagerieDeleteConversation(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  if (!env.CASHFLOW_KV) return json({ error: 'CASHFLOW_KV absent.' }, 500);
  const body = await request.json().catch(() => ({}));
  const email = String(body.email || '').toLowerCase().trim();
  if (!email || !email.includes('@')) return json({ error: 'Client invalide.' }, 400);

  const keys = await nyxMsgListAll(env, 'message:');
  let deleted = 0;
  for (const key of keys) {
    const raw = await env.CASHFLOW_KV.get(key.name);
    if (!raw) continue;
    try {
      const m = JSON.parse(raw);
      const from = String(m.from || '').toLowerCase().trim();
      const to = String(m.to || '').toLowerCase().trim();
      const isToAdmin = to === '__admin__' || m.kind === 'to_admin';
      const isFromAdmin = from === 'admin' || m.kind === 'admin' || m.kind === 'broadcast';
      const belongs = (isToAdmin && from === email) || (isFromAdmin && to === email);
      if (!belongs) continue;
      await env.CASHFLOW_KV.delete(key.name);
      deleted++;
    } catch (_) {}
  }
  return json({ success: true, deleted });
}

async function handleMessagerieCleanup(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  if (!env.CASHFLOW_KV) return json({ error: 'CASHFLOW_KV absent.' }, 500);
  const body = await request.json().catch(() => ({}));
  const days = Math.max(365, Math.min(3650, Number(body.days || 365)));
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const keys = await nyxMsgListAll(env, 'message:');
  let deleted = 0;
  let kept = 0;

  for (const key of keys) {
    const raw = await env.CASHFLOW_KV.get(key.name);
    if (!raw) continue;
    try {
      const m = JSON.parse(raw);
      const from = String(m.from || '').toLowerCase().trim();
      const to = String(m.to || '').toLowerCase().trim();
      const isToAdmin = to === '__admin__' || m.kind === 'to_admin';
      const isFromAdmin = from === 'admin' || m.kind === 'admin' || m.kind === 'broadcast';
      if (!isToAdmin && !isFromAdmin) continue; // ne touche jamais aux autres messageries
      const stamp = Date.parse(m.createdAt || m.date || '');
      if (!Number.isFinite(stamp) || stamp >= cutoff) { kept++; continue; }
      await env.CASHFLOW_KV.delete(key.name);
      deleted++;
    } catch (_) {}
  }
  return json({ success: true, deleted, kept, days });
}

// Récupération universelle des comptes clients NyXia — sans modification des accès.
const NYX_RESET_PREFIX='password-reset:nyxia-universal:';
function nyxResetResponse(data,status=200){return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type'}})}
async function nyxResetRead(env,key){try{return JSON.parse(await env.CASHFLOW_KV.get(key)||'null')}catch(_){return null}}
async function nyxResetDigest(value){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(x=>x.toString(16).padStart(2,'0')).join('')}
async function nyxResetHash(password,salt){const e=new TextEncoder(),key=await crypto.subtle.importKey('raw',e.encode(password),'PBKDF2',false,['deriveBits']);return [...new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt:e.encode(salt),iterations:100000,hash:'SHA-256'},key,256))].map(x=>x.toString(16).padStart(2,'0')).join('')}
async function nyxResetHost(env,value){
 const host=String(value||'').toLowerCase();if(!/^[a-z0-9-]+\.nyxia\.top$/.test(host))return '';
 const registry=await nyxResetRead(env,'univers:portals')||[];
 const known=['portaillena.nyxia.top','portailselena.nyxia.top','portailalex.nyxia.top','portail-prompts.nyxia.top','portaildylanreiki.nyxia.top'];
 return known.includes(host)||registry.some(p=>String(p.host||'').toLowerCase()===host)?host:'';
}
function nyxResetConfiguration(env){
 const field=String(env.SYSTEME_RESET_FIELD||'').trim(),tag=Number(env.SYSTEME_RESET_TAG_ID);
 if(!env.SYSTEME_API_KEY||!/^[\w-]+$/.test(field)||!Number.isSafeInteger(tag)||tag<=0)throw Error('Le courriel universel de récupération doit être configuré.');
 if(field===String(env.SYSTEME_ACTIVATION_FIELD||'').trim()||tag===Number(env.SYSTEME_ACTIVATION_TAG_ID))throw Error('La récupération doit utiliser un champ et un tag distincts de la Dégustation.');
 return{field,tag};
}
async function nyxResetSend(env,email,url){
 const {field,tag}=nyxResetConfiguration(env),root='https://api.systeme.io/api',headers={'X-API-Key':String(env.SYSTEME_API_KEY),'Accept':'application/json'};
 const lookup=await fetch(root+'/contacts?email='+encodeURIComponent(email),{headers});if(!lookup.ok)throw Error('Recherche contact : HTTP '+lookup.status);
 const payload=await lookup.json(),list=Array.isArray(payload)?payload:(payload['hydra:member']||payload.items||payload.contacts||[]),contact=list.find(c=>String(c.email||'').trim().toLowerCase()===email);
 if(!contact?.id)throw Error('Contact introuvable dans Systeme.io.');const id=encodeURIComponent(String(contact.id));
 const saved=await fetch(root+'/contacts/'+id,{method:'PATCH',headers:{...headers,'Content-Type':'application/merge-patch+json'},body:JSON.stringify({fields:[{slug:field,value:url.replace(/^https:\/\//,'')}]})});if(!saved.ok)throw Error('Enregistrement lien : HTTP '+saved.status);
 // Réarmer uniquement le tag de récupération, pour permettre une nouvelle demande.
 const removed=await fetch(root+'/contacts/'+id+'/tags/'+tag,{method:'DELETE',headers});if(!removed.ok&&removed.status!==404)throw Error('Réarmement tag : HTTP '+removed.status);
 const assigned=await fetch(root+'/contacts/'+id+'/tags',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({tagId:tag})});if(!assigned.ok)throw Error('Déclenchement courriel : HTTP '+assigned.status);
}
async function nyxResetRevoke(env,email){
 for(const prefix of ['session:','portal:session:']){let cursor;do{const page=await env.CASHFLOW_KV.list({prefix,cursor});for(const k of page.keys||[]){const s=await nyxResetRead(env,k.name);if(String(s?.email||'').toLowerCase()===email)await env.CASHFLOW_KV.delete(k.name);}cursor=page.list_complete?null:page.cursor;}while(cursor);}
}
async function nyxResetForgot(request,env){
 const b=await request.json().catch(()=>({})),email=String(b.email||'').trim().toLowerCase(),host=await nyxResetHost(env,b.portalHost);
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!host)return nyxResetResponse({error:'Courriel ou portail invalide.'},400);
 try{nyxResetConfiguration(env);}catch(e){return nyxResetResponse({error:e.message},503);}
 const rate=NYX_RESET_PREFIX+'rate:'+await nyxResetDigest(email);if(await env.CASHFLOW_KV.get(rate))return nyxResetResponse({ok:true,message:'Si un compte existe, tu recevras un lien de récupération.'});
 await env.CASHFLOW_KV.put(rate,'1',{expirationTtl:60});const client=await nyxResetRead(env,'client:'+email);
 if(client&&client.active!==false&&(client.passwordHash||client.password)){
  const token=[...crypto.getRandomValues(new Uint8Array(32))].map(x=>x.toString(16).padStart(2,'0')).join(''),key=NYX_RESET_PREFIX+await nyxResetDigest(token);
  const record={email,host,purpose:'nyxia-universal-reset',authVersion:client.authVersion||'',credentialVersion:client.passwordHash||client.password,expiresAt:Date.now()+1200000};
  await env.CASHFLOW_KV.put(key,JSON.stringify(record),{expirationTtl:1200});
  try{await nyxResetSend(env,email,'https://univers.nyxia.top/reinitialiser-mot-de-passe.html?token='+encodeURIComponent(token));}
  catch(e){await env.CASHFLOW_KV.delete(key);await env.CASHFLOW_KV.delete(rate);console.error('Récupération NyXia',e);return nyxResetResponse({error:'Le courriel ne peut pas être envoyé pour le moment.'},502);}
 }
 return nyxResetResponse({ok:true,message:'Si un compte existe, tu recevras un lien de récupération.'});
}
async function nyxResetFinish(request,env){
 const b=await request.json().catch(()=>({})),token=String(b.token||''),password=String(b.password||'');
 if(!token||password.length<8||password!==b.confirm)return nyxResetResponse({error:'Lien invalide ou mots de passe non conformes (8 caractères minimum).'},400);
 const key=NYX_RESET_PREFIX+await nyxResetDigest(token),record=await nyxResetRead(env,key);
 if(!record||record.purpose!=='nyxia-universal-reset'||record.expiresAt<=Date.now())return nyxResetResponse({error:'Ce lien est invalide ou expiré. Demande un nouveau lien.'},410);
 const client=await nyxResetRead(env,'client:'+record.email);
 if(!client||client.active===false||(client.authVersion||'')!==record.authVersion||(client.passwordHash||client.password)!==record.credentialVersion)return nyxResetResponse({error:'Ce lien est invalide ou expiré.'},410);
 client.salt=crypto.randomUUID();client.passwordHash=await nyxResetHash(password,client.salt);client.authVersion=crypto.randomUUID();delete client.password;
 await env.CASHFLOW_KV.put('client:'+record.email,JSON.stringify(client));await env.CASHFLOW_KV.delete(key);await nyxResetRevoke(env,record.email);
 const host=await nyxResetHost(env,record.host);return nyxResetResponse({ok:true,message:'Ton mot de passe est modifié. Reconnecte-toi à ton portail.',loginUrl:host?'https://'+host+'/login.html':'https://nyxia.top/'});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // === SUPER ADMIN 5 : Revue "Par où commencer ?" (API protégée + Pages SEO automatiques) ===
    if (path.startsWith('/api/superadmin5/')) {
      const okSa5 = await requireAdmin(request, env);
      if (!okSa5) {
        return new Response(JSON.stringify({ error: 'Session expirée ou accès non autorisé' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
        });
      }
      if (!env.CASHFLOW_KV) {
        return new Response(JSON.stringify({ error: 'Stockage CASHFLOW_KV non configuré' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
        });
      }
      const SA5_INDEX_KEY = 'univers:sa5:chroniques:index';
      const jsonSa5 = (d, s = 200) => new Response(JSON.stringify(d), {
        status: s,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
      });

      const SA5_MOMENTS_KEY = 'univers:sa5:moments';
      const DEFAULT_MOMENTS = [
        { id: 'devenir-parent', emoji: '👶', label: 'Je vais devenir parent' },
        { id: 'premiere-maison', emoji: '🏡', label: "J'achète ma première maison" },
        { id: 'lancer-affaires', emoji: '💼', label: 'Je me lance en affaires' },
        { id: 'mariage', emoji: '💍', label: 'Je me marie' },
        { id: 'separation', emoji: '🌱', label: 'Je traverse une séparation' },
        { id: 'retraite', emoji: '🌅', label: 'Je prépare ma retraite' },
        { id: 'parents-vieillissants', emoji: '🤍', label: 'Parents vieillissants' }
      ];
      if (path === '/api/superadmin5/moments' && request.method === 'GET') {
        const raw = await env.CASHFLOW_KV.get(SA5_MOMENTS_KEY);
        const moments = raw ? JSON.parse(raw) : DEFAULT_MOMENTS;
        return jsonSa5({ ok: true, moments });
      }
      if (path === '/api/superadmin5/moments' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const label = String(body.label || '').trim().slice(0, 80);
        if (!label) return jsonSa5({ error: 'Le nom du Moment de vie est requis' }, 400);
        const emoji = String(body.emoji || '✨').trim().slice(0, 8);
        const id = String(body.id || label)
          .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
        const raw = await env.CASHFLOW_KV.get(SA5_MOMENTS_KEY);
        const moments = raw ? JSON.parse(raw) : [...DEFAULT_MOMENTS];
        const idx = moments.findIndex((m) => m.id === id);
        if (idx >= 0) {
          moments[idx] = { id, emoji, label };
        } else {
          moments.push({ id, emoji, label });
        }
        await env.CASHFLOW_KV.put(SA5_MOMENTS_KEY, JSON.stringify(moments));
        return jsonSa5({ ok: true, moments });
      }
      if (path.startsWith('/api/superadmin5/moments/') && request.method === 'DELETE') {
        const id = path.replace('/api/superadmin5/moments/', '').replace(/[^a-z0-9-]/g, '');
        const raw = await env.CASHFLOW_KV.get(SA5_MOMENTS_KEY);
        const moments = raw ? JSON.parse(raw) : [...DEFAULT_MOMENTS];
        const updated = moments.filter((m) => m.id !== id);
        await env.CASHFLOW_KV.put(SA5_MOMENTS_KEY, JSON.stringify(updated));
        return jsonSa5({ ok: true, moments: updated });
      }
      if (path === '/api/superadmin5/health') {
        return jsonSa5({ ok: true, module: 'superadmin5', connected: true });
      }
      if (path === '/api/superadmin5/chroniques' && request.method === 'GET') {
        const list = JSON.parse((await env.CASHFLOW_KV.get(SA5_INDEX_KEY)) || '[]');
        return jsonSa5({ ok: true, chroniques: list });
      }
      if (path === '/api/superadmin5/chroniques' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const slug = String(body.slug || '').replace(/[^a-z0-9-]/g, '').slice(0, 72);
        if (!slug || !body.titre) return jsonSa5({ error: 'Titre et slug requis' }, 400);
        const now = new Date().toISOString();
        const record = {
          slug,
          moment: String(body.moment || ''),
          edition: String(body.edition || ''),
          titre: String(body.titre || ''),
          partenaire: String(body.partenaire || ''),
          titrePro: String(body.titrePro || ''),
          cabinet: String(body.cabinet || ''),
          region: String(body.region || ''),
          mentions: String(body.mentions || ''),
          videoUrl: String(body.videoUrl || ''),
          ytId: String(body.ytId || ''),
          agendaUrl: String(body.agendaUrl || ''),
          resume: String(body.resume || ''),
          updatedAt: now
        };
        await env.CASHFLOW_KV.put('univers:sa5:chronique:' + slug, JSON.stringify(record));
        const list = JSON.parse((await env.CASHFLOW_KV.get(SA5_INDEX_KEY)) || '[]');
        const filtered = list.filter((i) => i.slug !== slug);
        filtered.unshift({
          slug,
          titre: record.titre,
          moment: record.moment,
          partenaire: record.partenaire,
          edition: record.edition,
          updatedAt: now
        });
        await env.CASHFLOW_KV.put(SA5_INDEX_KEY, JSON.stringify(filtered.slice(0, 200)));
        return jsonSa5({ ok: true, url: '/chroniques/' + slug, chronique: record });
      }
      if (path.startsWith('/api/superadmin5/chroniques/') && request.method === 'DELETE') {
        const slug = path.replace('/api/superadmin5/chroniques/', '').replace(/[^a-z0-9-]/g, '');
        await env.CASHFLOW_KV.delete('univers:sa5:chronique:' + slug);
        const list = JSON.parse((await env.CASHFLOW_KV.get(SA5_INDEX_KEY)) || '[]');
        await env.CASHFLOW_KV.put(SA5_INDEX_KEY, JSON.stringify(list.filter((i) => i.slug !== slug)));
        return jsonSa5({ ok: true, deleted: slug });
      }
      return jsonSa5({ error: 'Route inconnue' }, 404);
    }

    // Pages publiques SEO générées automatiquement depuis CASHFLOW_KV : /chroniques/<slug>
    if (path.startsWith('/chroniques/') && env.CASHFLOW_KV) {
      const slug = path.replace('/chroniques/', '').replace(/\/+$/, '').replace(/[^a-z0-9-]/g, '');
      if (slug) {
        const raw = await env.CASHFLOW_KV.get('univers:sa5:chronique:' + slug);
        if (raw) {
          const d = JSON.parse(raw);
          const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
          const embed = d.ytId
            ? `<div style="position:relative;padding-bottom:56.25%;height:0;overflow:hidden;border-radius:10px;margin:20px 0;"><iframe src="https://www.youtube.com/embed/${esc(d.ytId)}" title="${esc(d.titre)}" style="position:absolute;top:0;left:0;width:100%;height:100%;border:0;" allowfullscreen loading="lazy"></iframe></div>`
            : '';
          const jsonLd = {
            '@context': 'https://schema.org',
            '@type': 'VideoObject',
            name: d.titre,
            description: d.resume,
            uploadDate: (d.updatedAt || '2027-01-22').slice(0, 10),
            embedUrl: d.ytId ? 'https://www.youtube.com/embed/' + d.ytId : undefined,
            author: { '@type': 'Person', name: d.partenaire, jobTitle: d.titrePro }
          };
          const htmlPage = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.titre)} | Par où commencer ?</title><meta name="description" content="${esc(d.resume)}"><script type="application/ld+json">${JSON.stringify(jsonLd)}</script></head><body style="font-family:system-ui,-apple-system,sans-serif;max-width:780px;margin:0 auto;padding:24px;color:#0f172a;line-height:1.6;"><p style="font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#0369a1;font-weight:700;margin-bottom:6px;">Par où commencer ? • ${esc(d.moment)} • Chronique partenaire (contenu commandité)</p><h1 style="margin:0 0 8px;font-size:28px;line-height:1.25;">${esc(d.titre)}</h1><p style="margin:0 0 16px;color:#475569;font-size:15px;">Par <strong>${esc(d.partenaire)}</strong> — ${esc(d.titrePro)} (${esc(d.region)})${d.cabinet ? '<br>' + esc(d.cabinet) : ''}${d.mentions ? '<br><small>' + esc(d.mentions) + '</small>' : ''}</p>${embed}<p style="font-size:17px;color:#1e293b;">${esc(d.resume)}</p>${d.agendaUrl ? `<p style="margin-top:24px;"><a href="${esc(d.agendaUrl)}" rel="sponsored noopener" style="display:inline-block;background:#0f172a;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;">Prendre rendez-vous avec ${esc(d.partenaire)}</a></p>` : ''}<hr style="margin:32px 0;border:none;border-top:1px solid #e2e8f0;"><p style="font-size:12px;color:#64748b;">Publié dans <em>Par où commencer ?</em> (${esc(d.edition)}) — Une publication de Publication-Web / Le Pont Digital.</p></body></html>`;
          return new Response(htmlPage, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
        }
      }
    }
    // === FIN SUPER ADMIN 5 ===

    // Outils Super Admin : protéger le fichier HTML et son URL sans extension.
    let toolPath='';
    try{toolPath=decodeURIComponent(path).replace(/\/+$/,'').toLowerCase()}catch(_){}
    if(['/closer-rendez-vous','/closer-rendez-vous.html'].includes(toolPath))return new Response('Parcours retiré. Utilise la page du portail.',{status:410,headers:{'Cache-Control':'no-store'}});
    const adminTool=['/outil-closer','/outil-closer.html'].includes(toolPath)?'outil-closer':toolPath==='/raccorder-portails'||toolPath==='/raccorder-portails.html'?'raccorder-portails':toolPath==='/diagnostic-webhook'||toolPath==='/diagnostic-webhook.html'?'diagnostic-webhook':'';
    if(adminTool){
      const privateHeaders={'Cache-Control':'private, no-store, max-age=0','Vary':'Cookie, X-Univers-Token'};
      let authorized=false;
      try{authorized=await requireAdmin(request,env)}catch(_){return new Response('Vérification de la session indisponible.',{status:503,headers:privateHeaders})}
      if(!authorized)return new Response(null,{status:302,headers:{...privateHeaders,'Location':'/'}});
      if(request.method!=='GET'&&request.method!=='HEAD')return new Response('Méthode non autorisée.',{status:405,headers:{...privateHeaders,'Allow':'GET, HEAD'}});
      if(!env.ASSETS)return new Response('Outil indisponible.',{status:503,headers:privateHeaders});
      const target=new URL('/'+adminTool,request.url);target.search=url.search;
      const asset=await env.ASSETS.fetch(new Request(target,request));
      const response=new Response(asset.body,{status:asset.status,statusText:asset.statusText,headers:asset.headers});
      for(const [name,value] of Object.entries(privateHeaders))response.headers.set(name,value);
      return response;
    }


    if(path.startsWith('/api/closer/') || /^\/closer\/payer\/[a-f0-9]{64}$/.test(path)) return closerTool.fetch(request,env,{requireAdmin,ensureCommissionsTable});

    // Super Admin 2 reste dans son propre fichier.
    // Le Worker principal fait uniquement l'aiguillage de ses routes API.
    if (path === '/api/superadmin2' || path.startsWith('/api/superadmin2/')) {
      return superAdmin2.fetch(request, env);
    }
    // Super Admin 3 : infolettres. Le monstre n'aiguillage que.
    if (path === '/api/superadmin3' || path.startsWith('/api/superadmin3/')) {
      return superAdmin3.fetch(request, env);
    }

    // Super Admin 4 : création, sauvegarde et reprise des projets de portails.
    if (path === '/api/superadmin4' || path.startsWith('/api/superadmin4/')) {
      return superAdmin4.fetch(request, env);
    }
    // Coque officielle de création de portail, servie derrière la session Super Admin.
    if (path === '/superadmin4/portail-shell-template.zip') {
      return superAdmin4.fetch(request, env);
    }

    try {
      if(['/api/access/password-forgot-universal','/api/access/password-reset-universal'].includes(path)&&request.method==='OPTIONS')return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type'}});
      if(path==='/api/access/password-forgot-universal'&&request.method==='POST')return await nyxResetForgot(request,env);
      if(path==='/api/access/password-reset-universal'&&request.method==='POST')return await nyxResetFinish(request,env);
      if (path === '/api/login' && request.method === 'POST') return await handleLogin(request, env);
      if (path === '/api/logout' && request.method === 'POST') return await handleLogout(request, env);
      if (path === '/api/check-auth' && request.method === 'POST') return await handleCheckAuth(request, env);
      if (path === '/api/program' && request.method === 'GET') return await handleGetProgram(request, env);
      if (path === '/api/program' && request.method === 'POST') return await handleSaveProgram(request, env);
      if (path === '/api/members/paypal' && request.method === 'POST') return await nyxMemberPaypal(request,env);
      if (path === '/api/commission-overrides' && ['GET','POST'].includes(request.method)) return await nyxPersonalOverride(request,env);
      if (path === '/api/members' && request.method === 'GET') return await handleListMembers(request, env);
      if (path === '/api/members' && request.method === 'POST') return await handleCreateMember(request, env);
      if (path === '/api/members/delete' && request.method === 'POST') return await handleDeleteMember(request, env);
      if (path === '/api/members/regenerate-code' && request.method === 'POST') return await handleRegenerateCode(request, env);
      if (path === '/api/stats' && (request.method === 'GET' || request.method === 'POST')) return await handleStats(request, env);
      if (path === '/api/commissions/to-pay' && request.method === 'GET') return await handleCommissionsToPay(request, env);
      if (path === '/api/commissions/mark-paid' && request.method === 'POST') return await handleMarkCommissionPaid(request, env);
      if (path === '/api/products' && request.method === 'GET') return await handleListProducts(request, env);
      if (path === '/api/products' && request.method === 'POST') return await handleCreateProduct(request, env);
      if (path === '/api/products/update' && request.method === 'POST') return await handleUpdateProduct(request, env);
      if (path === '/api/products/delete' && request.method === 'POST') return await handleDeleteProduct(request, env);
      if (path === '/api/boutique/products' && request.method === 'GET') return await handleBoutiqueProductsAdmin(request, env);
      if (path === '/api/boutique/products/save' && request.method === 'POST') return await handleBoutiqueProductSave(request, env);
      if (path === '/api/boutique/products/delete' && request.method === 'POST') return await handleBoutiqueProductDelete(request, env);
      if (path === '/api/boutique/settings' && (request.method === 'GET' || request.method === 'POST')) return await handleBoutiqueSettingsAdmin(request, env);
      if (path === '/api/boutique/catalog' && request.method === 'GET') return await handleBoutiqueCatalog(request, env);
      if (path === '/api/boutique/catalog' && request.method === 'OPTIONS') return boutiqueCors(new Response(null, { status: 204 }));
      if (path === '/api/boutique/config' && request.method === 'GET') return await handleBoutiqueConfig(request, env);
      if (path === '/api/boutique/config' && request.method === 'OPTIONS') return boutiqueCors(new Response(null, { status: 204 }));
      if (path === '/api/portals' && request.method === 'GET') return await handleListPortals(request, env);
      if (path === '/api/portals' && request.method === 'POST') return await handleSavePortals(request, env);
      if (path === '/api/portals/add' && request.method === 'POST') return await handleAddPortal(request, env);
      if (path === '/api/portals/remove' && request.method === 'POST') return await handleRemovePortal(request, env);
      if (path === '/api/portals/cleanup-lena' && request.method === 'POST') return await handleCleanupLenaPortals(request, env);
      if (path === '/api/portal-clients' && request.method === 'GET') return await handleListPortalClients(request, env);
      if (path === '/api/portal-clients' && request.method === 'POST') return await handleCreatePortalClient(request, env);
      if (path === '/api/portal-clients/update' && request.method === 'POST') return await handleUpdatePortalClient(request, env);
      if (path === '/api/portal-clients/delete' && request.method === 'POST') return await handleDeletePortalClient(request, env);
      if (path === '/api/messagerie/inbox' && request.method === 'GET') return await handleMessagerieInbox(request, env);
      if (path === '/api/messagerie/read' && request.method === 'POST') return await handleMessagerieRead(request, env);
      if (path === '/api/messagerie/reply' && request.method === 'POST') return await handleMessagerieReply(request, env);
      if (path === '/api/messagerie/delete-conversation' && request.method === 'POST') return await handleMessagerieDeleteConversation(request, env);
      if (path === '/api/messagerie/cleanup' && request.method === 'POST') return await handleMessagerieCleanup(request, env);
      if (path === '/api/degustations/meta' && request.method === 'GET') return await handleDgMeta(request, env);
      if (path === '/api/degustations' && (request.method === 'GET' || request.method === 'POST')) return await handleDgCampaigns(request, env);
      if (path === '/api/degustations/delete' && request.method === 'POST') return await handleDgDeleteCampaign(request, env);
      if (path === '/api/access/permanent' && (request.method === 'GET' || request.method === 'POST')) return await handleDgPermanent(request, env);
      if (path === '/api/access/permanent/delete' && request.method === 'POST') return await handleDgDeletePermanent(request, env);
      if (path === '/api/access/grants' && request.method === 'GET') return await handleDgGrants(request, env);
      if (path === '/api/access/grant' && request.method === 'POST') return await handleDgGrantManual(request, env);
      if (path === '/api/access/grants/delete' && request.method === 'POST') return await handleDgDeleteGrant(request, env);
      if ((path === '/api/access/invitation' || path === '/api/access/password') && request.method === 'OPTIONS') return dgCors(new Response(null,{status:204}));
      if (path === '/api/access/webhook-status' && request.method === 'GET') return await handleDgWebhookStatus(request,env);
      if (path === '/api/access/registration' && (request.method === 'GET' || request.method === 'POST')) return await handleDgRegistration(request,env);
      if (path === '/api/access/register' && request.method === 'OPTIONS') return dgCors(new Response(null,{status:204}));
      if (path === '/api/access/register' && request.method === 'POST') return await dgTraceWebhook(request,env,handleDgRegister);
      if (path === '/api/access/invitation' && request.method === 'POST') return await handleDgInvitationInfo(request, env);
      if (path === '/api/access/password' && request.method === 'POST') return await handleDgFirstPassword(request, env);
      if (path === '/api/access/activate' && request.method === 'POST') return await dgTraceWebhook(request,env,handleDgActivate);
      if (path === '/api/access/activate' && request.method === 'OPTIONS') return dgCors(new Response(null, { status: 204 }));
      if (path === '/api/access/check' && (request.method === 'GET' || request.method === 'POST')) return await handleDgAccessCheck(request, env);
      if (path === '/api/access/check' && request.method === 'OPTIONS') return dgCors(new Response(null, { status: 204 }));
      if (path === '/api/formations' && request.method === 'GET') return await handleListFormations(request, env);
      if (path === '/api/formations/save' && request.method === 'POST') return await handleSaveFormation(request, env);
      if (path === '/api/formations/delete' && request.method === 'POST') return await handleDeleteFormation(request, env);
      if (path === '/api/vectorize/stats' && request.method === 'GET') return await handleVectorizeStats(request, env);
      if (path === '/api/vectorize/ingest' && request.method === 'POST') return await handleVectorizeIngest(request, env);
      if (path === '/api/vectorize/wipe' && request.method === 'POST') return await handleVectorizeWipe(request, env);
      if ((path === '/api/personnages' || path === '/api/formations/agents') && (request.method === 'GET' || request.method === 'POST')) return await handlePersonnagesList(request, env);
      if ((path === '/api/personnages/save' || path === '/api/formations/agents/save') && request.method === 'POST') return await handlePersonnagesSave(request, env);
      if ((path === '/api/personnages/delete' || path === '/api/formations/agents/delete') && request.method === 'POST') return await handlePersonnagesDelete(request, env);
      if (path === '/api/ovilus/model' && request.method === 'GET') return await handleOvilusModelGet(request, env);
      if (path === '/api/ovilus/model' && request.method === 'POST') return await handleOvilusModelSet(request, env);
      if (path === '/api/defunts' && request.method === 'GET') return await handleListDefunts(request, env);
      if (path === '/api/defunts/save' && request.method === 'POST') return await handleSaveDefunt(request, env);
      if (path === '/api/defunts/delete' && request.method === 'POST') return await handleDeleteDefunt(request, env);
      if (path === '/api/defunts/reorder' && request.method === 'POST') return await handleReorderDefunt(request, env);
      if (path === '/api/ovilus/cast' && request.method === 'GET') return await handleOvilusCast(request, env);
      if (path === '/api/ovilus/cast' && request.method === 'OPTIONS') return corsCast(new Response(null, { status: 204 }));
    } catch (e) {
      console.error(e);
      return json({ error: 'Erreur serveur.', detail: String(e.message || e) }, 500);
    }
    if (env.ASSETS) {
      if (path === '/premiere-connexion') return env.ASSETS.fetch(request);
      if (path === '/' || path === '' || path === '/index.html') {
        const page = await env.ASSETS.fetch(request);
        if (!(page.headers.get('Content-Type') || '').includes('text/html')) return page;
        const updated = new HTMLRewriter().on('script[src]', {
          element(element) {
            const src = element.getAttribute('src') || '';
            if (src.split('?')[0] === '/js/member-editor.js') element.setAttribute('src', '/js/member-editor-v36.js');
          }
        }).transform(page);
        const headers = new Headers(updated.headers);
        headers.set('Cache-Control', 'no-store');
        headers.delete('ETag');
        headers.delete('Content-Length');
        return new Response(updated.body, {status: updated.status, headers});
      }
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  }
};

// ───────────── Personnages partagés (Univers + Studio Prompt, même KV) ─────────────
const PERSONNAGES_KV_KEY = 'nyxia:personnages';
const PERSONNAGES_KV_KEY_LEGACY = 'formations:agents';
const PERSONNAGES_DEFAUT = [
  { code: 'diane', nom: 'Diane', portail: 'lena', custom: false },
  { code: 'nyxia', nom: 'NyXia', portail: 'tous', custom: false },
  { code: 'lena', nom: 'Léna', portail: 'lena', custom: false },
  { code: 'ovilus', nom: 'Ovilus', portail: 'lena', custom: false },
  { code: 'sophia', nom: 'Sophia', portail: 'lena', custom: false },
  { code: 'aletheia', nom: 'Aletheia', portail: 'lena', custom: false },
  { code: 'cassandre', nom: 'Cassandre', portail: 'lena', custom: false },
  { code: 'celeste', nom: 'Céleste', portail: 'lena', custom: false },
  { code: 'selena', nom: 'Séléna', portail: 'selena', custom: false },
  { code: 'kael', nom: 'Kael', portail: 'kael', custom: false },
  { code: 'eric', nom: 'Éric', portail: 'cercles', custom: false },
  { code: 'alex', nom: 'Alex', portail: 'alex', custom: false }
];
function slugPersonnage(nom) {
  return String(nom || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}
async function lirePersonnages(env) {
  const raw = (await env.CASHFLOW_KV.get(PERSONNAGES_KV_KEY)) || (await env.CASHFLOW_KV.get(PERSONNAGES_KV_KEY_LEGACY));
  let extra = [];
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      extra = Array.isArray(parsed) ? parsed : (parsed.agents || parsed.personnages || []);
    } catch (_) {}
  }
  const map = {};
  PERSONNAGES_DEFAUT.concat(extra).forEach((p) => {
    const code = String(p.code || p.id || '').toLowerCase().trim();
    if (!code) return;
    map[code] = {
      code,
      nom: p.nom || p.name || code,
      portail: p.portail || p.portal || '',
      custom: !!p.custom || !PERSONNAGES_DEFAUT.some((d) => d.code === code)
    };
  });
  return Object.values(map).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}
async function ecrirePersonnages(env, list) {
  const custom = list.filter((p) => p.custom);
  await env.CASHFLOW_KV.put(PERSONNAGES_KV_KEY, JSON.stringify(custom));
  await env.CASHFLOW_KV.put(PERSONNAGES_KV_KEY_LEGACY, JSON.stringify({ agents: custom }));
}
async function handlePersonnagesList(request, env) {
  const agents = await lirePersonnages(env);
  return json({ success: true, personnages: agents, agents });
}
async function handlePersonnagesSave(request, env) {
  const body = await request.json().catch(() => ({}));
  const nom = String(body.nom || body.name || '').trim();
  const code = slugPersonnage(body.code || nom);
  if (!nom || !code) return json({ error: 'Nom requis.' }, 400);
  const list = await lirePersonnages(env);
  const exist = list.find((p) => p.code === code);
  const row = { code, nom, portail: String(body.portail || body.portal || '').toLowerCase(), custom: true };
  if (exist) Object.assign(exist, row);
  else list.push(row);
  await ecrirePersonnages(env, list);
  return json({ success: true, agent: row, personnage: row });
}
async function handlePersonnagesDelete(request, env) {
  const body = await request.json().catch(() => ({}));
  const code = String(body.code || body.id || '').toLowerCase().trim();
  if (!code) return json({ error: 'code requis.' }, 400);
  const list = (await lirePersonnages(env)).filter((p) => p.code !== code);
  await ecrirePersonnages(env, list);
  return json({ success: true });
}

async function handleVectorizeStats(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const url = new URL(request.url);
  const agent = String(url.searchParams.get('agent') || 'alex').toLowerCase();
  const bindings = { vectorize: !!(env.VECTORIZE_INDEX || env.VECTORIZE), ai: !!env.AI, kv: !!env.CASHFLOW_KV };
  const sourcesMap = {};
  let vectors = 0;
  try {
    const prefix = 'brain_id:' + agent + ':';
    let cursor;
    do {
      const list = await env.CASHFLOW_KV.list({ prefix, cursor });
      for (const k of (list.keys || [])) {
        vectors++;
        const id = k.name.slice(prefix.length);
        let book = id.replace(/-chapitre-.*$/i, '').replace(/-\d+$/, '') || id;
        if (!sourcesMap[book]) sourcesMap[book] = { id: book, source: book, chunks: 0 };
        sourcesMap[book].chunks++;
      }
      cursor = list.list_complete ? null : list.cursor;
    } while (cursor);
  } catch (e) {}
  return json({ success: true, data: { vectors, sources: Object.values(sourcesMap), bindings, agent } });
}

async function handleVectorizeIngest(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json().catch(() => ({}));
  const agent = String(body.agent || 'alex').toLowerCase();
  const source = String(body.source || 'sans-titre').slice(0, 200);
  const text = String(body.text || '');
  if (!text.trim()) return json({ error: 'Texte requis.' }, 400);
  if (!env.AI || !(env.VECTORIZE_INDEX || env.VECTORIZE)) {
    return json({ error: 'Vectorisation inactive sur Univers. Utilise Ingestion (Studio Prompt) pour remplir le cerveau.' }, 400);
  }
  const index = env.VECTORIZE_INDEX || env.VECTORIZE;
  const ov=agent==='ovilus'?(body.ovilus||{}):null;
  const ovMeta=ov?{ovilus_kind:['general','prenoms','epoque','identite'].includes(ov.kind)?ov.kind:'general',ovilus_identity:String(ov.identityId||'').slice(0,120),ovilus_region:String(ov.region||'').slice(0,200),ovilus_from:Math.max(0,Math.min(9999,Number(ov.from)||0)),ovilus_to:Math.max(0,Math.min(9999,Number(ov.to)||0))}:{};
  if(ov&&ovMeta.ovilus_kind==='identite'&&!ovMeta.ovilus_identity)return json({error:'Choisis l’identité concernée par cette histoire.'},400);
  if(ov&&ovMeta.ovilus_kind==='epoque'&&(!ovMeta.ovilus_from||!ovMeta.ovilus_to||ovMeta.ovilus_to<ovMeta.ovilus_from))return json({error:'Indique la première et la dernière année de cette ressource d’époque, dans cet ordre.'},400);
  const chunks = [];
  const raw = text.replace(/\r/g, '');
  let parts = raw.split(/\n(?=#{1,3} )/);
  if (parts.length < 2) {
    for (let i = 0; i < raw.length; i += 1500) parts.push(raw.slice(i, i + 1800));
  }
  let n = 0;
  for (let i = 0; i < parts.length; i++) {
    const piece = parts[i].trim();
    if (piece.length < 20) continue;
    n++;
    const id = agent + '-' + source.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) + '-' + n;
    await env.CASHFLOW_KV.put('brain_text:' + agent + ':' + id, piece);
    await env.CASHFLOW_KV.put('brain_id:' + agent + ':' + id, '1');
    const contextLabel=ov?('OVILUS — '+({general:'connaissances générales',prenoms:'banque de prénoms féminins et masculins pour appeler quelqu’un',epoque:'connaissances historiques d’époque',identite:'histoire personnelle d’une identité'})[ovMeta.ovilus_kind]+' — source '+source+' — années '+ovMeta.ovilus_from+' à '+ovMeta.ovilus_to+' — '+ovMeta.ovilus_region+'\n'):'';
    const embedText = contextLabel+(piece.length > 8000 ? piece.slice(0, 8000) : piece);
    const embeddings = await env.AI.run('@cf/baai/bge-m3', { text: [embedText] });
    await index.upsert([{
      id, values: embeddings.data[0], namespace: agent,
      metadata: { texte_original: piece.slice(0, 1500), source, cible: agent, has_full: piece.length > 1500 ? '1' : '0', ...ovMeta }
    }]);
    chunks.push(id);
  }
  return json({ success: true, chunks: chunks.length });
}

async function handleVectorizeWipe(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Non autorisé.' }, 401);
  const body = await request.json().catch(() => ({}));
  const agent = String(body.agent || body.personnage || '').toLowerCase();
  if (!agent) return json({ error: 'agent requis.' }, 400);
  const prefix = 'brain_id:' + agent + ':';
  const ids = [], kvKeys = [];
  let cursor;
  do {
    const list = await env.CASHFLOW_KV.list({ prefix, cursor });
    for (const k of (list.keys || [])) { kvKeys.push(k.name); ids.push(k.name.slice(prefix.length)); }
    cursor = list.list_complete ? null : list.cursor;
  } while (cursor);
  const index = env.VECTORIZE_INDEX || env.VECTORIZE;
  if (index) {
    for (let i = 0; i < ids.length; i += 500) {
      try { await index.deleteByIds(ids.slice(i, i + 500)); } catch (_) {}
    }
  }
  for (const key of kvKeys) { try { await env.CASHFLOW_KV.delete(key); } catch (_) {} }
  return json({ success: true, deleted: ids.length });
}












async function nyxCommissionSchema(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS commission_overrides (product_id TEXT NOT NULL, beneficiary_id TEXT NOT NULL, commission_n1 REAL, commission_n2 REAL, commission_n3 REAL, updated_at TEXT, PRIMARY KEY(product_id,beneficiary_id))`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS commission_sales (id TEXT PRIMARY KEY, seller_id TEXT NOT NULL, product_id TEXT NOT NULL, external_id TEXT NOT NULL, amount REAL NOT NULL, currency TEXT NOT NULL, attempt TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(seller_id,product_id,external_id))`).run();
}
function nyxRate(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error('Chaque pourcentage doit être compris entre 0 et 100.');
  return n;
}
function nyxPaypal(value) {
  const email = String(value || '').trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Adresse PayPal invalide.');
  return email;
}
async function nyxMemberPaypal(request, env) {
  if (!(await requireAdmin(request, env))) return json({error:'Non autorisé.'},401);
  const b = await request.json();
  let paypal; try { paypal = nyxPaypal(b.paypal); } catch(e) { return json({error:e.message},400); }
  const user = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(String(b.id || '')).first();
  if (!user) return json({error:'Compte introuvable.'},404);
  await env.DB.prepare("UPDATE users SET paypal_email = ?, updated_at = datetime('now') WHERE id = ?").bind(paypal || null,user.id).run();
  return json({success:true,paypal});
}
async function nyxPersonalOverride(request, env) {
  if (!(await requireAdmin(request, env))) return json({error:'Non autorisé.'},401);
  await nyxCommissionSchema(env);
  const url = new URL(request.url);
  if (request.method === 'GET') {
    const rows = await env.DB.prepare(`SELECT o.*, p.title FROM commission_overrides o LEFT JOIN marketplace_products p ON p.id = o.product_id WHERE o.beneficiary_id = ?`).bind(url.searchParams.get('beneficiary_id') || '').all();
    return json({overrides:rows.results || []});
  }
  const b = await request.json();
  const allProducts = b.product_id === '__all__';
  const productRows = allProducts
    ? await env.DB.prepare('SELECT id FROM marketplace_products').all()
    : await env.DB.prepare('SELECT id FROM marketplace_products WHERE id = ?').bind(String(b.product_id || '')).all();
  const products = productRows.results || [];
  const member = await env.DB.prepare("SELECT id FROM users WHERE id = ? AND role = 'affiliate'").bind(String(b.beneficiary_id || '')).first();
  if (!products.length || !member) return json({error:'Produit ou promoteur introuvable.'},404);
  let rates; try { rates = [1,2,3].map(n => nyxRate(b['commission_n'+n])); } catch(e) { return json({error:e.message},400); }
  const reset = rates.every(n => n === null);
  const updatedAt = new Date().toISOString();
  const statements = products.map(product => reset
    ? env.DB.prepare('DELETE FROM commission_overrides WHERE product_id = ? AND beneficiary_id = ?').bind(product.id,member.id)
    : env.DB.prepare(`INSERT INTO commission_overrides (product_id,beneficiary_id,commission_n1,commission_n2,commission_n3,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(product_id,beneficiary_id) DO UPDATE SET commission_n1=excluded.commission_n1,commission_n2=excluded.commission_n2,commission_n3=excluded.commission_n3,updated_at=excluded.updated_at`).bind(product.id,member.id,...rates,updatedAt));
  await env.DB.batch(statements);
  return json({success:true});
}
async function nyxOwnPaypal(request, env) {
  const b = request.method === 'POST' ? await request.json() : {};
  const session = await sessionFromRequest(request,env,b);
  if (!session) return json({error:'Session expirée.'},401);
  const user = await env.DB.prepare('SELECT id,paypal_email FROM users WHERE id = ?').bind(session.userId || session.id || '').first();
  if (!user) return json({error:'Compte introuvable.'},404);
  if (request.method === 'GET') return json({paypal:user.paypal_email || ''});
  let paypal; try { paypal = nyxPaypal(b.paypal); } catch(e) { return json({error:e.message},400); }
  await env.DB.prepare("UPDATE users SET paypal_email = ?, updated_at = datetime('now') WHERE id = ?").bind(paypal || null,user.id).run();
  return json({success:true,paypal});
}
async function nyxMerchantPayments(request, env) {
  const b = request.method === 'POST' ? await request.json() : {};
  const session = await sessionFromRequest(request,env,b);
  if (!session) return json({error:'Session expirée.'},401);
  const seller = await env.DB.prepare('SELECT id,role FROM users WHERE id = ?').bind(session.userId || session.id || '').first();
  if (!seller || seller.role !== 'admin') return json({error:'Accès réservé au commerçant.'},403);
  await ensureCommissionsTable(env);
  if (request.method === 'POST') {
    const result = await env.DB.prepare("UPDATE commissions SET status = 'paid', paid_at = ? WHERE id = ? AND seller_id = ? AND status = 'pending'").bind(new Date().toISOString(),String(b.id || ''),seller.id).run();
    if (!result.meta?.changes) return json({error:'Commission introuvable ou déjà payée.'},409);
    return json({success:true});
  }
  const rows = await env.DB.prepare(`SELECT c.*,u.full_name AS benef_name,u.email AS benef_email,u.paypal_email AS benef_paypal,p.title AS product_title FROM commissions c LEFT JOIN users u ON u.id=c.beneficiary_id LEFT JOIN marketplace_products p ON p.id=c.product_id WHERE c.seller_id = ? ORDER BY c.created_at DESC`).bind(seller.id).all();
  return json({commissions:rows.results || []});
}

async function nyxEnsureCommissionSchema(env) {
  if (!env.DB) throw new Error('Base de données absente.');
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS commissions (
    id TEXT PRIMARY KEY,sale_id TEXT,product_id TEXT,seller_id TEXT,
    beneficiary_id TEXT,beneficiary_code TEXT,level INTEGER DEFAULT 1,
    amount REAL DEFAULT 0,currency TEXT DEFAULT 'CAD',status TEXT DEFAULT 'pending',
    buyer_email TEXT,ref_code TEXT,source TEXT,created_at TEXT,paid_at TEXT,
    rate_percent REAL,sale_amount REAL,rate_source TEXT
  )`).run();
  let info=await env.DB.prepare('PRAGMA table_info(commissions)').all();
  const columns=new Set((info.results || []).map(c=>c.name));
  const expected=[['sale_id','TEXT'],['product_id','TEXT'],['seller_id','TEXT'],['beneficiary_id','TEXT'],['beneficiary_code','TEXT'],['level','INTEGER'],['amount','REAL'],['currency','TEXT'],['status','TEXT'],['buyer_email','TEXT'],['ref_code','TEXT'],['source','TEXT'],['created_at','TEXT'],['paid_at','TEXT'],['rate_percent','REAL'],['sale_amount','REAL'],['rate_source','TEXT']];
  for(const [name,type] of expected) {
    if(columns.has(name))continue;
    try{await env.DB.prepare('ALTER TABLE commissions ADD COLUMN '+name+' '+type).run()}
    catch(e){const fresh=await env.DB.prepare('PRAGMA table_info(commissions)').all();if(!(fresh.results||[]).some(c=>c.name===name))throw e}
  }
  // Rattacher uniquement les anciennes lignes dont le produit permet de vérifier le vendeur.
  await env.DB.prepare(`UPDATE commissions SET seller_id = (SELECT COALESCE(NULLIF(p.seller_id,''),'superadmin') FROM marketplace_products p WHERE p.id = commissions.product_id) WHERE (seller_id IS NULL OR seller_id = '') AND EXISTS (SELECT 1 FROM marketplace_products p WHERE p.id = commissions.product_id)`).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_comm_seller ON commissions(seller_id)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_comm_benef ON commissions(beneficiary_id)').run();
}

