/* ============================================================================
   Plan de formation — serveur (API + fichiers de l'application)
   ----------------------------------------------------------------------------
   Remplace Supabase : comptes, sessions, plans, partage, réglages.
   Les règles d'accès autrefois écrites en RLS sont appliquées ici :
     - voir un plan     : propriétaire, admin, collègue qui y a un rôle, ou plan publié
     - modifier un plan : selon le rôle reçu sur ce plan (voir droits.js) —
                          contributeur, éditeur, responsable ; propriétaire et admin
     - supprimer / publier / gérer les rôles : responsable, propriétaire, admin
     - rôles, logo et messagerie : admin
   `createApp` reçoit une fonction `query(sql, params)` : le vrai serveur lui
   passe PostgreSQL (index.js), les tests une base en mémoire.
   ============================================================================ */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { ROLES, NIVEAU, fusionEditeur, fusionContributeur, fusionProgression, sansProgression } = require('./droits.js');

const COOKIE = 'pdf_session';
const SESSION_DAYS = 30;
const RESET_MINUTES = 60;                  // durée de validité d'un lien « mot de passe oublié »
const MAX_INVITES = 50;                    // adresses par envoi d'invitation
const RESET_PAUSE_SECONDS = 120;           // délai minimal entre deux e-mails pour un même compte
const MAX_BODY = 8 * 1024 * 1024;          // un plan complet pèse quelques centaines de Ko
const MAX_LOGO = 700 * 1024;               // ~400 Ko d'image une fois encodée en base64
const MAX_FICHIER = 30 * 1024 * 1024;      // 30 Mo par fichier joint à un scénario
const MAX_PLAN_FICHIERS = 1024 * 1024 * 1024; // garde-fou : 1 Go de pièces jointes par plan
const NOM_FICHIER_MAX = 200;               // longueur du nom affiché
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* Seuls ces fichiers sont servis : ni .env, ni .git, ni le code du serveur. */
const STATIC = {
  'index.html': 'text/html; charset=utf-8',
  'app.css': 'text/css; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'progression.js': 'text/javascript; charset=utf-8',
  'seed.js': 'text/javascript; charset=utf-8',
  'logo.png': 'image/png'
};

/* updated_at est renvoyé en texte, à la microseconde : c'est le numéro de
   version du plan, il doit revenir du navigateur exactement tel qu'il est parti. */
const REV = `to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as updated_at`;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
/* Sert à dépenser le même temps de calcul quand l'e-mail est inconnu. */
const DUMMY_HASH = bcrypt.hashSync('x', 10);

/* `sendMail(config, {to, subject, text})` envoie un e-mail ; il est fourni par
   courriel.js en production et remplacé par un faux dans les tests. */
function createApp({ query, staticDir, filesDir = null, trustProxy = false, sendMail = null }) {
  const q = async (sql, params) => (await query(sql, params)).rows;
  /* Dossier des pièces jointes des scénarios. Chaque plan a son sous-dossier ;
     chaque fichier = un UUID (les octets) + un ".meta" (nom, type, taille en JSON).
     Les octets ne passent jamais par le bloc JSON du plan : le scénario ne garde
     qu'une référence (voir plan.progression). */
  const fichiersDir = filesDir || path.join(staticDir, '.fichiers');
  const planDir = id => path.join(fichiersDir, id);
  async function dossierTaille(dir) {
    let total = 0;
    let noms;
    try { noms = await fs.promises.readdir(dir); } catch (e) { return 0; }
    for (const n of noms) {
      if (n.endsWith('.meta')) continue;
      try { total += (await fs.promises.stat(path.join(dir, n))).size; } catch (e) {}
    }
    return total;
  }
  async function supprimerDossierPlan(id) {
    if (!UUID.test(id)) return;
    try { await fs.promises.rm(planDir(id), { recursive: true, force: true }); } catch (e) {}
  }

  /* ---- messagerie ---- */
  async function mailConfig() {
    const r = (await q(`select smtp_host as host, smtp_port as port, smtp_user as "user", smtp_pass as pass, site_url
                         from app_settings where id = 1`))[0] || {};
    return { ...r, ready: !!(sendMail && r.host && r.port && r.user && r.pass && r.site_url) };
  }
  function checkPassword(password) {
    if (password.length < 8) throw new HttpError(400, 'Mot de passe trop court (8 caractères minimum).');
    if (password.length > 200) throw new HttpError(400, 'Mot de passe trop long.');
  }

  /* ---- limitation des essais de connexion : 10 échecs / 15 min par IP + e-mail ---- */
  const failures = new Map();
  const WINDOW = 15 * 60 * 1000, MAX_FAILS = 10;
  function clientIp(req) {
    const fwd = trustProxy && req.headers['x-forwarded-for'];
    return fwd ? String(fwd).split(',')[0].trim() : (req.socket.remoteAddress || '');
  }
  /* Compteur générique : au plus `max` passages par quart d'heure pour une clé. */
  function overLimit(key, max) {
    const f = failures.get(key);
    if (f && f.until > Date.now()) { f.count++; return f.count > max; }
    if (failures.size > 10000) failures.clear();
    failures.set(key, { count: 1, until: Date.now() + WINDOW });
    return false;
  }
  function tooManyFailures(key) {
    const f = failures.get(key);
    if (f && f.until < Date.now()) { failures.delete(key); return false; }
    return !!f && f.count >= MAX_FAILS;
  }
  function noteFailure(key) {
    if (failures.size > 10000) failures.clear();
    const f = failures.get(key);
    if (f && f.until > Date.now()) f.count++;
    else failures.set(key, { count: 1, until: Date.now() + WINDOW });
  }

  /* ---- sessions ---- */
  function readCookie(req) {
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
    }
    return null;
  }
  function cookieHeader(req, value, maxAge) {
    const https = trustProxy && req.headers['x-forwarded-proto'] === 'https';
    return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${https ? '; Secure' : ''}`;
  }
  async function openSession(req, res, userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    await q(`delete from sessions where expires_at < now()`);
    await q(`insert into sessions (token_hash, user_id, expires_at)
             values ($1, $2, now() + make_interval(days => $3))`, [sha256(token), userId, SESSION_DAYS]);
    res.setHeader('Set-Cookie', cookieHeader(req, token, SESSION_DAYS * 86400));
  }
  async function currentUser(req) {
    const token = readCookie(req);
    if (!token) return null;
    const rows = await q(
      `select u.id, u.email, u.full_name, u.role, u.can_create, u.can_edit
         from sessions s join users u on u.id = s.user_id
        where s.token_hash = $1 and s.expires_at > now()`, [sha256(token)]);
    return rows[0] || null;
  }

  /* ---- droits sur un plan ---- */
  async function planAccess(id, me) {
    if (!UUID.test(id)) throw new HttpError(400, 'Identifiant de plan invalide.');
    const rows = await q(
      `select p.owner, p.published,
              (select e.role from plan_editors e where e.plan_id = p.id and e.user_id = $2) as role
         from plans p where p.id = $1`, [id, me.id]);
    const r = rows[0];
    if (!r) return null;
    /* Niveau sur ce plan : 3 responsable (d'office pour le propriétaire et les admins),
       2 éditeur, 1 contributeur, 0 lecteur. Publier un plan le montre à tous les comptes,
       en lecture seule : pour le modifier, il faut y avoir reçu un rôle. */
    const sien = r.owner === me.id || me.role === 'admin';
    const niveau = sien ? 3 : (r.role in NIVEAU ? NIVEAU[r.role] : -1);
    return { niveau, owner: niveau >= 3, edit: niveau >= 1, view: niveau >= 0 || r.published };
  }
  /* Un plan qu'on n'a pas le droit de voir est indiscernable d'un plan inexistant. */
  async function requirePlan(id, me, level) {
    const a = await planAccess(id, me);
    if (!a || !a.view) throw new HttpError(404, 'Plan introuvable.');
    if (!a[level]) throw new HttpError(403, "Vous n'avez pas le droit de faire cela sur ce plan.");
    return a;
  }
  function planFields(body) {
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 200) : '';
    if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data))
      throw new HttpError(400, 'Contenu du plan invalide.');
    return { name: name || 'Plan de formation', data: JSON.stringify(body.data), published: !!body.published };
  }

  /* ======================================================================
     ROUTES   [méthode, chemin, accès, fonction]   accès : public | user | admin
     ====================================================================== */
  const routes = [
    /* ---- comptes ---- */
    ['POST', /^\/auth\/signup$/, 'public', async ({ req, res, body }) => {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const fullName = String(body.full_name || '').trim().slice(0, 200) || email;
      if (!EMAIL.test(email) || email.length > 200) throw new HttpError(400, 'Adresse e-mail invalide.');
      checkPassword(password);
      const id = crypto.randomUUID();
      const hash = await bcrypt.hash(password, 10);
      let rows;
      try {
        rows = await q(
          `insert into users (id, email, password_hash, full_name, role)
           select $1, $2, $3, $4, case when exists(select 1 from users) then 'prof' else 'admin' end
           returning id, email, full_name, role, can_create, can_edit`, [id, email, hash, fullName]);
      } catch (e) {
        if (e.code === '23505') throw new HttpError(409, 'Un compte existe déjà avec cet e-mail — connectez-vous.');
        throw e;
      }
      await openSession(req, res, id);
      return { user: rows[0] };
    }],

    ['POST', /^\/auth\/login$/, 'public', async ({ req, res, body }) => {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const key = clientIp(req) + '|' + email;
      if (tooManyFailures(key)) throw new HttpError(429, 'Trop de tentatives. Réessayez dans un quart d\'heure.');
      const rows = await q(`select id, email, full_name, role, can_create, can_edit, password_hash from users where email = $1`, [email]);
      const u = rows[0];
      const ok = await bcrypt.compare(password, u ? u.password_hash : DUMMY_HASH);
      if (!u || !ok) { noteFailure(key); throw new HttpError(401, 'E-mail ou mot de passe incorrect.'); }
      failures.delete(key);
      await openSession(req, res, u.id);
      return { user: { id: u.id, email: u.email, full_name: u.full_name, role: u.role, can_create: u.can_create, can_edit: u.can_edit } };
    }],

    ['POST', /^\/auth\/logout$/, 'public', async ({ req, res }) => {
      const token = readCookie(req);
      if (token) await q(`delete from sessions where token_hash = $1`, [sha256(token)]);
      res.setHeader('Set-Cookie', cookieHeader(req, '', 0));
      return { ok: true };
    }],

    /* Mot de passe oublié : envoie un lien à usage unique. La réponse est la même
       que l'adresse corresponde ou non à un compte, pour ne pas révéler qui est inscrit. */
    ['POST', /^\/auth\/forgot$/, 'public', async ({ req, body }) => {
      const email = String(body.email || '').trim().toLowerCase();
      if (!EMAIL.test(email)) throw new HttpError(400, 'Adresse e-mail invalide.');
      const cfg = await mailConfig();
      if (!cfg.ready) throw new HttpError(503, "L'envoi d'e-mails n'est pas configuré : adressez-vous à l'administrateur.");
      if (overLimit('oubli|' + clientIp(req), 5)) throw new HttpError(429, 'Trop de demandes. Réessayez dans un quart d\'heure.');
      const u = (await q(`select id, full_name from users where email = $1`, [email]))[0];
      if (u) {
        await q(`delete from password_resets where expires_at < now()`);
        const recent = await q(
          `select 1 from password_resets where user_id = $1 and created_at > now() - make_interval(secs => $2)`,
          [u.id, RESET_PAUSE_SECONDS]);
        if (!recent[0]) {
          const token = crypto.randomBytes(32).toString('base64url');
          await q(`insert into password_resets (token_hash, user_id, expires_at)
                   values ($1, $2, now() + make_interval(mins => $3))`, [sha256(token), u.id, RESET_MINUTES]);
          const lien = cfg.site_url.replace(/\/+$/, '') + '/?reset=' + token;
          /* Envoi non attendu : la durée de la réponse ne doit pas trahir l'existence du compte. */
          sendMail(cfg, {
            to: email,
            subject: 'Plan de formation — nouveau mot de passe',
            text: 'Bonjour' + (u.full_name ? ' ' + u.full_name : '') + ',\n\n' +
              'Vous avez demandé à changer votre mot de passe sur Plan de formation.\n' +
              'Ouvrez ce lien pour en choisir un nouveau (valable ' + RESET_MINUTES + ' minutes, utilisable une seule fois) :\n\n' +
              lien + '\n\n' +
              "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message : votre mot de passe reste inchangé.\n"
          }).catch(err => console.error('Envoi du lien de réinitialisation impossible :', err.message));
        }
      }
      return { ok: true };
    }],

    /* Choix du nouveau mot de passe, avec le jeton reçu par e-mail. */
    ['POST', /^\/auth\/reset$/, 'public', async ({ req, res, body }) => {
      const token = String(body.token || '');
      const password = String(body.password || '');
      if (overLimit('reset|' + clientIp(req), 20)) throw new HttpError(429, 'Trop de tentatives. Réessayez dans un quart d\'heure.');
      checkPassword(password);
      const hash = await bcrypt.hash(password, 10);
      /* Le jeton est consommé dans la même requête que sa vérification : il ne peut servir qu'une fois. */
      const used = await q(
        `delete from password_resets where token_hash = $1 and expires_at > now() returning user_id`, [sha256(token)]);
      if (!used[0]) throw new HttpError(400, 'Ce lien n\'est plus valable. Refaites une demande « Mot de passe oublié ».');
      const id = used[0].user_id;
      const rows = await q(`update users set password_hash = $2 where id = $1 returning id, email, full_name, role, can_create, can_edit`, [id, hash]);
      await q(`delete from password_resets where user_id = $1`, [id]);
      await q(`delete from sessions where user_id = $1`, [id]);          // ferme les sessions ouvertes ailleurs
      await openSession(req, res, id);
      return { user: rows[0] };
    }],

    /* 200 même sans session : c'est la question posée au démarrage de l'appli. */
    ['GET', /^\/me$/, 'public', async ({ me }) => ({ user: me })],

    ['GET', /^\/users$/, 'user', async () =>
      q(`select id, email, full_name, role, can_create, can_edit from users order by created_at, email`)],

    ['PUT', /^\/users\/([^/]+)\/role$/, 'admin', async ({ params, body }) => {
      const id = params[0], role = body.role;
      if (!UUID.test(id)) throw new HttpError(400, 'Identifiant de compte invalide.');
      if (role !== 'admin' && role !== 'prof') throw new HttpError(400, 'Rôle invalide.');
      /* Refuser de retirer le dernier administrateur : plus personne ne pourrait en renommer un. */
      const rows = await q(
        `update users set role = $2
          where id = $1 and ($2 = 'admin' or exists(select 1 from users where role = 'admin' and id <> $1))
          returning id`, [id, role]);
      if (!rows[0]) {
        const there = await q(`select 1 from users where id = $1`, [id]);
        if (!there[0]) throw new HttpError(404, 'Compte introuvable.');
        throw new HttpError(409, 'Impossible : ce compte est le dernier administrateur.');
      }
      return { ok: true };
    }],

    /* Droit d'un professeur, donné par un admin : can_edit = modifier les plans publiés.
       (can_create est conservé en base mais ne sert plus : tout compte peut créer un plan.) */
    ['PUT', /^\/users\/([^/]+)\/rights$/, 'admin', async ({ params, body }) => {
      const id = params[0];
      if (!UUID.test(id)) throw new HttpError(400, 'Identifiant de compte invalide.');
      if (typeof body.can_create !== 'boolean' || typeof body.can_edit !== 'boolean') throw new HttpError(400, 'Droits invalides.');
      const rows = await q(
        `update users set can_create = $2, can_edit = $3 where id = $1
         returning id, can_create, can_edit`, [id, body.can_create, body.can_edit]);
      if (!rows[0]) throw new HttpError(404, 'Compte introuvable.');
      return rows[0];
    }],

    /* ---- plans ---- */
    /* La progression (data.progression) n'est servie qu'à l'équipe du plan : son
       propriétaire, un admin, ou un compte qui y a reçu un rôle. */
    ['GET', /^\/plans$/, 'user', async ({ me }) =>
      (await q(`select p.id, p.owner, p.name, p.data, p.published, ${REV},
                coalesce((select u.role = 'admin' from users u where u.id = p.owner), false) as owner_admin,
                (e.user_id is not null) as shared, e.role as role
           from plans p
           left join plan_editors e on e.plan_id = p.id and e.user_id = $1
          where $2 or p.published or p.owner = $1 or e.user_id is not null
          order by p.created_at, p.id`, [me.id, me.role === 'admin']))
        .map(r => (me.role === 'admin' || r.owner === me.id || r.role) ? r : Object.assign({}, r, { data: sansProgression(r.data) }))],

    ['POST', /^\/plans$/, 'user', async ({ me, body }) => {
      if (!UUID.test(String(body.id || ''))) throw new HttpError(400, 'Identifiant de plan invalide.');
      const f = planFields(body);
      /* Si la réponse d'une création s'est perdue en route, le navigateur la
         renvoie : on la traite alors comme une mise à jour, pas comme un doublon. */
      const rows = await q(
        `insert into plans (id, owner, name, data, published) values ($1, $2, $3, $4::jsonb, $5)
         on conflict (id) do update
           set name = excluded.name, data = excluded.data, published = excluded.published,
               updated_at = clock_timestamp()
           where plans.owner = excluded.owner
         returning ${REV}`, [body.id, me.id, f.name, f.data, f.published]);
      if (!rows[0]) throw new HttpError(409, 'Un autre plan porte déjà cet identifiant.');
      return rows[0];
    }],

    ['GET', /^\/plans\/([^/]+)$/, 'user', async ({ me, params }) => {
      const a = await requirePlan(params[0], me, 'view');
      const rows = await q(`select id, owner, name, data, published, ${REV} from plans where id = $1`, [params[0]]);
      if (!rows[0]) throw new HttpError(404, 'Plan introuvable.');
      return a.niveau < 0 ? Object.assign({}, rows[0], { data: sansProgression(rows[0].data) }) : rows[0];
    }],

    /* Enregistrement. `rev` = version lue par le navigateur ; si la ligne en
       porte une autre, quelqu'un a enregistré entre-temps : 409, rien n'est écrit. */
    ['PUT', /^\/plans\/([^/]+)$/, 'user', async ({ me, params, body }) => {
      const a = await requirePlan(params[0], me, 'edit');
      const f = planFields(body);
      const cur = (await q(`select name, data, ${REV} from plans where id = $1`, [params[0]]))[0];
      if (!cur) throw new HttpError(404, 'Plan introuvable.');
      const ancien = cur.data && typeof cur.data === 'object' ? cur.data : {};
      let rev = body.rev == null ? null : String(body.rev);
      let base;
      if (a.niveau < 3) {
        /* Contributeur ou éditeur : on repart de la version en base et on n'y reporte
           que ce que le rôle autorise (droits.js). Le nom du plan ne change pas. */
        if (rev !== null && rev !== cur.updated_at) {
          if (Number.isNaN(Date.parse(rev))) throw new HttpError(400, 'Version du plan illisible.');
          throw new HttpError(409, 'Ce plan a été modifié par quelqu\'un d\'autre.');
        }
        base = a.niveau === 2 ? fusionEditeur(ancien, body.data) : fusionContributeur(ancien, body.data, me.email);
        if (!base) throw new HttpError(403, "Votre adresse e-mail n'est rattachée à aucun professeur de ce plan : demandez au responsable du plan de l'ajouter dans « Professeurs ».");
        f.name = cur.name; rev = cur.updated_at;
      } else {
        base = (body.data && typeof body.data === 'object' && !Array.isArray(body.data)) ? body.data : {};
      }
      /* La progression est fusionnée finement pour TOUS les rôles : chaque scénario
         reste à son auteur, les champs communs au(x) professeur(s) de la séquence. */
      const prog = fusionProgression(ancien, body.data, me.email, a.niveau);
      if (prog === undefined) delete base.progression; else base.progression = prog;
      f.data = JSON.stringify(base);
      const rows = await q(
        `update plans
            set name = $2, data = $3::jsonb,
                published = case when $5 then $4 else published end,   -- publier reste réservé au propriétaire
                updated_at = clock_timestamp()
          where id = $1 and ($6::text is null or updated_at = $6::timestamptz)
          returning ${REV}`, [params[0], f.name, f.data, f.published, a.owner, rev]);
      if (!rows[0]) throw new HttpError(409, 'Ce plan a été modifié par quelqu\'un d\'autre.');
      return rows[0];
    }],

    ['PUT', /^\/plans\/([^/]+)\/published$/, 'user', async ({ me, params, body }) => {
      await requirePlan(params[0], me, 'owner');
      const rows = await q(
        `update plans set published = $2, updated_at = clock_timestamp() where id = $1 returning ${REV}`,
        [params[0], !!body.published]);
      if (!rows[0]) throw new HttpError(404, 'Plan introuvable.');
      return rows[0];
    }],

    ['DELETE', /^\/plans\/([^/]+)$/, 'user', async ({ me, params }) => {
      const a = await planAccess(params[0], me);
      if (!a || !a.view) return { ok: true };                    // déjà supprimé : rien à faire
      if (!a.owner) throw new HttpError(403, 'Seul un responsable du plan (ou un admin) peut le supprimer.');
      await q(`delete from plans where id = $1`, [params[0]]);
      await supprimerDossierPlan(params[0]);      // et ses pièces jointes
      return { ok: true };
    }],

    /* ---- co-éditeurs ---- */
    ['GET', /^\/plans\/([^/]+)\/editors$/, 'user', async ({ me, params }) => {
      await requirePlan(params[0], me, 'owner');
      return q(`select user_id, role from plan_editors where plan_id = $1`, [params[0]]);
    }],

    /* Donne (ou change) le rôle d'un collègue sur ce plan. Sans rôle précisé : éditeur. */
    ['PUT', /^\/plans\/([^/]+)\/editors\/([^/]+)$/, 'user', async ({ me, params, body }) => {
      await requirePlan(params[0], me, 'owner');
      if (!UUID.test(params[1])) throw new HttpError(400, 'Identifiant de compte invalide.');
      const role = body && body.role !== undefined ? body.role : 'editeur';
      if (!ROLES.includes(role)) throw new HttpError(400, 'Rôle invalide.');
      try {
        await q(`insert into plan_editors (plan_id, user_id, role) values ($1, $2, $3)
                 on conflict (plan_id, user_id) do update set role = excluded.role`, [params[0], params[1], role]);
      } catch (e) {
        if (e.code === '23503') throw new HttpError(404, 'Compte introuvable.');
        throw e;
      }
      return { ok: true };
    }],

    ['DELETE', /^\/plans\/([^/]+)\/editors\/([^/]+)$/, 'user', async ({ me, params }) => {
      await requirePlan(params[0], me, 'owner');
      if (!UUID.test(params[1])) throw new HttpError(400, 'Identifiant de compte invalide.');
      await q(`delete from plan_editors where plan_id = $1 and user_id = $2`, params);
      return { ok: true };
    }],

    /* ---- réglages ---- */
    /* Lecture publique : le logo s'affiche sur l'écran de connexion. */
    /* `reset` dit à l'écran de connexion s'il peut proposer « Mot de passe oublié ». */
    ['GET', /^\/settings$/, 'public', async () => ({
      logo: ((await q(`select logo from app_settings where id = 1`))[0] || {}).logo || null,
      reset: (await mailConfig()).ready,
      default_plan: ((await q(`select default_plan from app_settings where id = 1`))[0] || {}).default_plan || null
    })],

    /* Plan sur lequel le site s'ouvre pour tout le monde (null = le dernier plan consulté). */
    ['PUT', /^\/settings\/default-plan$/, 'admin', async ({ body }) => {
      const plan = body.plan == null ? null : String(body.plan);
      if (plan !== null) {
        if (!UUID.test(plan)) throw new HttpError(400, 'Identifiant de plan invalide.');
        if (!(await q(`select 1 from plans where id = $1`, [plan]))[0]) throw new HttpError(404, 'Plan introuvable.');
      }
      await q(`update app_settings set default_plan = $1, updated_at = now() where id = 1`, [plan]);
      return { default_plan: plan };
    }],

    /* Messagerie. Le mot de passe de la boîte ne ressort jamais du serveur. */
    ['GET', /^\/settings\/mail$/, 'admin', async () => {
      const c = await mailConfig();
      return { host: c.host || '', port: c.port || 465, user: c.user || '', has_pass: !!c.pass, site_url: c.site_url || '', ready: c.ready };
    }],

    ['PUT', /^\/settings\/mail$/, 'admin', async ({ body }) => {
      const host = String(body.host || '').trim(), user = String(body.user || '').trim();
      const port = Number(body.port), siteUrl = String(body.site_url || '').trim().replace(/\/+$/, '');
      const pass = body.pass == null ? '' : String(body.pass);
      if (!/^[a-z0-9.-]{3,200}$/i.test(host)) throw new HttpError(400, 'Nom du serveur de messagerie invalide.');
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new HttpError(400, 'Port invalide.');
      if (!EMAIL.test(user)) throw new HttpError(400, "L'identifiant doit être l'adresse e-mail de la boîte.");
      if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(siteUrl)) throw new HttpError(400, 'Adresse du site invalide.');
      if (pass.length > 500) throw new HttpError(400, 'Mot de passe trop long.');
      /* Mot de passe laissé vide = on garde celui qui est enregistré. */
      await q(`update app_settings set smtp_host = $1, smtp_port = $2, smtp_user = $3, site_url = $4,
                      smtp_pass = case when $5 = '' then smtp_pass else $5 end, updated_at = now() where id = 1`,
        [host, port, user, siteUrl, pass]);
      return { ok: true, ready: (await mailConfig()).ready };
    }],

    /* Envoie un e-mail d'essai à l'administrateur, et lui rapporte l'erreur éventuelle. */
    ['POST', /^\/settings\/mail\/test$/, 'admin', async ({ me }) => {
      const cfg = await mailConfig();
      if (!cfg.ready) throw new HttpError(400, "Messagerie incomplète : renseignez le serveur, l'adresse et le mot de passe, puis enregistrez.");
      try {
        await sendMail(cfg, {
          to: me.email, subject: 'Plan de formation — e-mail d\'essai',
          text: 'La messagerie de Plan de formation fonctionne.\nLes liens « Mot de passe oublié » partiront de cette boîte.\n'
        });
      } catch (err) { throw new HttpError(502, "L'envoi a échoué : " + (err.friendly || err.message)); }
      return { ok: true, to: me.email };
    }],

    /* Invitation : l'admin envoie un message (qu'il a relu) à une liste d'adresses.
       Les réponses des destinataires lui reviennent (Reply-To). Les adresses qui ont
       déjà un compte sont laissées de côté. Le compte rendu dit ce qui est parti ou non. */
    ['POST', /^\/invitations$/, 'admin', async ({ me, body }) => {
      const subject = String(body.subject || '').replace(/[\r\n]+/g, ' ').trim();
      const message = String(body.message || '').trim();
      const list = Array.isArray(body.emails) ? body.emails : [];
      if (!subject || subject.length > 150) throw new HttpError(400, "L'objet est vide ou trop long (150 caractères maximum).");
      if (!message || message.length > 5000) throw new HttpError(400, 'Le message est vide ou trop long (5000 caractères maximum).');
      const emails = [...new Set(list.map(e => String(e || '').trim().toLowerCase()).filter(Boolean))];
      if (!emails.length) throw new HttpError(400, 'Aucune adresse à inviter.');
      if (emails.length > MAX_INVITES) throw new HttpError(400, `Trop d'adresses d'un coup (${MAX_INVITES} maximum par envoi).`);
      const cfg = await mailConfig();
      if (!cfg.ready) throw new HttpError(400, "La messagerie n'est pas réglée : complétez d'abord la rubrique Messagerie.");
      const known = new Set((await q(`select email from users`)).map(r => r.email));
      const out = { sent: [], skipped: [], failed: [] };
      for (const email of emails) {
        if (!EMAIL.test(email) || email.length > 200) { out.failed.push({ email, error: 'adresse invalide' }); continue; }
        if (known.has(email)) { out.skipped.push(email); continue; }
        try {
          await sendMail(cfg, { to: email, subject, text: message + '\n', replyTo: me.email });
          out.sent.push(email);
        } catch (err) { out.failed.push({ email, error: err.friendly || err.message }); }
      }
      return out;
    }],

    ['PUT', /^\/settings\/logo$/, 'admin', async ({ body }) => {
      const logo = body.logo == null ? null : String(body.logo);
      if (logo !== null && (!/^data:image\//.test(logo) || logo.length > MAX_LOGO))
        throw new HttpError(400, 'Image invalide ou trop lourde (max ~400 Ko).');
      await q(`update app_settings set logo = $1, updated_at = now() where id = 1`, [logo]);
      return { ok: true };
    }]
  ];

  /* ---- plomberie HTTP ---- */
  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', c => {
        size += c.length;
        if (size > MAX_BODY) { reject(new HttpError(413, 'Requête trop volumineuse.')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        if (!size) return resolve({});
        try {
          const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve(v && typeof v === 'object' ? v : {});
        } catch (e) { reject(new HttpError(400, 'JSON invalide.')); }
      });
      req.on('error', reject);
    });
  }
  function sendJson(res, status, value) {
    const buf = Buffer.from(JSON.stringify(value));
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
    });
    res.end(buf);
  }
  /* Une écriture ne doit venir que de l'application elle-même, pas d'un autre site. */
  function sameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    let host; try { host = new URL(origin).host; } catch (e) { return false; }
    return host === req.headers.host || (trustProxy && host === req.headers['x-forwarded-host']);
  }

  /* Lecture d'un corps binaire (téléversement de fichier), plafonné. */
  function readRaw(req, max) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', c => {
        size += c.length;
        if (size > max) { reject(new HttpError(413, 'Fichier trop volumineux (30 Mo maximum par fichier).')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }
  function nettoyerNom(v) {
    const nom = String(v || '').replace(/[\r\n\t]/g, ' ').replace(/[\u0000-\u001f]/g, '').trim();
    return nom.slice(0, NOM_FICHIER_MAX) || 'fichier';
  }
  function nettoyerType(v) {
    const t = String(v || '').trim().toLowerCase();
    return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(t) && t.length <= 150 ? t : 'application/octet-stream';
  }

  /* ---- pièces jointes des scénarios ----
     POST   /api/plans/:id/fichiers?nom=&type=   (octets bruts)  -> {id,nom,type,taille}
     GET    /api/plans/:id/fichiers/:fid         -> le fichier en téléchargement
     DELETE /api/plans/:id/fichiers/:fid         -> supprime le fichier
     Téléverser / supprimer : droit d'édition. Télécharger : être de l'équipe
     du plan (un plan seulement publié ne donne pas accès aux pièces jointes). */
  async function handleFichiers(req, res, planId, fid) {
    const me = await currentUser(req);
    if (!me) throw new HttpError(401, 'Session expirée — reconnectez-vous.');
    if (req.method !== 'GET' && !sameOrigin(req)) throw new HttpError(403, 'Origine de la requête refusée.');

    if (req.method === 'POST' && !fid) {
      await requirePlan(planId, me, 'edit');
      const url = new URL(req.url, 'http://localhost');
      const nom = nettoyerNom(url.searchParams.get('nom'));
      const type = nettoyerType(url.searchParams.get('type'));
      const buf = await readRaw(req, MAX_FICHIER);
      if (!buf.length) throw new HttpError(400, 'Fichier vide.');
      const dir = planDir(planId);
      await fs.promises.mkdir(dir, { recursive: true });
      if ((await dossierTaille(dir)) + buf.length > MAX_PLAN_FICHIERS)
        throw new HttpError(413, 'Ce plan a atteint la limite de pièces jointes.');
      const id = crypto.randomUUID();
      const meta = { nom, type, taille: buf.length };
      await fs.promises.writeFile(path.join(dir, id), buf);
      await fs.promises.writeFile(path.join(dir, id + '.meta'), JSON.stringify(meta));
      return sendJson(res, 200, Object.assign({ id }, meta));
    }

    if (!fid || !UUID.test(fid)) throw new HttpError(404, 'Fichier introuvable.');
    const fichier = path.join(planDir(planId), fid);

    if (req.method === 'DELETE') {
      await requirePlan(planId, me, 'edit');
      await fs.promises.rm(fichier, { force: true });
      await fs.promises.rm(fichier + '.meta', { force: true });
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      const a = await planAccess(planId, me);
      if (!a || !a.view) throw new HttpError(404, 'Plan introuvable.');
      if (a.niveau < 0) throw new HttpError(403, "Les pièces jointes ne sont accessibles qu'à l'équipe du plan.");
      let meta = {};
      try { meta = JSON.parse(await fs.promises.readFile(fichier + '.meta', 'utf8')); } catch (e) {}
      let buf;
      try { buf = await fs.promises.readFile(fichier); } catch (e) { throw new HttpError(404, 'Fichier introuvable.'); }
      const nom = nettoyerNom(meta.nom);
      const ascii = nom.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
      res.writeHead(200, {
        'Content-Type': nettoyerType(meta.type),
        'Content-Length': buf.length,
        'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nom)}`,
        'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'
      });
      res.end(req.method === 'HEAD' ? undefined : buf);
      return;
    }
    throw new HttpError(405, 'Méthode non autorisée.');
  }

  async function handleApi(req, res, pathname) {
    for (const [method, re, access, fn] of routes) {
      const m = re.exec(pathname);
      if (!m) continue;
      if (method !== req.method) continue;
      if (req.method !== 'GET' && !sameOrigin(req)) throw new HttpError(403, 'Origine de la requête refusée.');
      const me = await currentUser(req);
      if (access !== 'public' && !me) throw new HttpError(401, 'Session expirée — reconnectez-vous.');
      if (access === 'admin' && me.role !== 'admin') throw new HttpError(403, 'Réservé aux administrateurs.');
      const body = req.method === 'GET' ? {} : await readBody(req);
      return sendJson(res, 200, await fn({ req, res, me, body, params: m.slice(1) }));
    }
    throw new HttpError(404, 'Adresse inconnue.');
  }

  function serveStatic(req, res, pathname) {
    let name;
    try { name = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html'; } catch (e) { name = ''; }
    const type = Object.prototype.hasOwnProperty.call(STATIC, name) ? STATIC[name] : null;
    if (!type || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Introuvable'); return;
    }
    fs.readFile(path.join(staticDir, name), (err, buf) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Introuvable'); return; }
      /* no-cache : le navigateur revalide à chaque visite, une mise à jour est donc vue tout de suite. */
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length,
                           'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : buf);
    });
  }

  return async function handle(req, res) {
    try {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      const mFich = /^\/api\/plans\/([^/]+)\/fichiers(?:\/([^/]+))?$/.exec(pathname);
      if (mFich) await handleFichiers(req, res, mFich[1], mFich[2]);
      else if (pathname === '/api' || pathname.startsWith('/api/')) await handleApi(req, res, pathname.slice(4));
      else serveStatic(req, res, pathname);
    } catch (e) {
      if (res.headersSent) { res.end(); return; }
      if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message });
      /* Classe 22 de PostgreSQL = donnée mal formée (date, uuid…) envoyée par le client. */
      if (e && typeof e.code === 'string' && e.code.startsWith('22')) return sendJson(res, 400, { error: 'Requête invalide.' });
      console.error(e);
      sendJson(res, 500, { error: 'Erreur interne du serveur.' });
    }
  };
}

module.exports = { createApp };
