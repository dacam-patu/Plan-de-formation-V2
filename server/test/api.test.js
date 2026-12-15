/* Vérifie l'API de bout en bout :  cd server && npm test
   Le vrai code du serveur tourne sur un PostgreSQL embarqué en mémoire (PGlite) :
   pas de base à installer, pas de réseau. On y contrôle surtout les DROITS,
   puisque ce sont eux qui remplacent les règles RLS de Supabase. */
'use strict';
const fs = require('fs');
const os = require('os');
const http = require('http');
const path = require('path');
const { PGlite } = require('@electric-sql/pglite');
const { createApp } = require('../app.js');

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  OK   ' : '  ECHEC') + '  ' + name + (cond ? '' : '   -> ' + (extra === undefined ? '' : JSON.stringify(extra))));
  if (!cond) failures++;
}

/* Un « navigateur » : garde son cookie de session d'un appel à l'autre. */
function client(base) {
  async function call(method, url, body, headers) {
    const r = await fetch(base + url, {
      method,
      headers: Object.assign({}, body !== undefined ? { 'Content-Type': 'application/json' } : {},
        call.cookie ? { Cookie: call.cookie } : {}, headers || {}),
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const set = r.headers.get('set-cookie');
    if (set) call.cookie = set.split(';')[0];
    let data = null; try { data = await r.json(); } catch (e) { }
    return { status: r.status, data };
  }
  call.cookie = '';
  return call;
}
/* Variante « octets bruts » (téléversement / téléchargement de fichiers), avec le
   cookie de session d'un client donné. */
function rawClient(base, call) {
  return async function raw(method, url, buf, headers) {
    const r = await fetch(base + url, {
      method,
      headers: Object.assign({}, call.cookie ? { Cookie: call.cookie } : {}, headers || {}),
      body: buf
    });
    const octets = Buffer.from(await r.arrayBuffer());
    return { status: r.status, octets, type: r.headers.get('content-type'), disposition: r.headers.get('content-disposition') };
  };
}

(async () => {
  const db = new PGlite();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  const mails = [];                                    // fausse messagerie : on garde les e-mails « envoyés »
  let mailDown = false;
  const sendMail = async (cfg, m) => { if (mailDown) { const e = new Error('boom'); e.friendly = 'la boîte a refusé le mot de passe.'; throw e; } mails.push(Object.assign({ cfg }, m)); };
  const filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-fichiers-'));
  const app = createApp({ query: (sql, params) => db.query(sql, params), staticDir: path.join(__dirname, '..', '..'), filesDir, sendMail });
  const server = http.createServer(app);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const alice = client(base), bob = client(base), carol = client(base), anon = client(base);
  const rawCli = c => rawClient(base, c);     // même session, en octets bruts
  const P1 = '11111111-1111-4111-8111-111111111111';
  const P2 = '22222222-2222-4222-8222-222222222222';
  const plan = (name, extra) => Object.assign({ name, data: { name, years: [] } }, extra);
  const UUIDre = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let r;

  console.log('\n[1] Comptes et sessions');
  r = await anon('GET', '/api/me');
  check('sans session, /me repond 200 avec user nul', r.status === 200 && r.data.user === null, r);
  r = await anon('GET', '/api/plans');
  check('sans session, les plans sont refuses (401)', r.status === 401, r);
  r = await alice('POST', '/api/auth/signup', { email: 'Alice@Ex.fr', password: 'motdepasse1', full_name: 'Alice' });
  check('le premier compte cree devient admin', r.status === 200 && r.data.user.role === 'admin', r);
  check('l e-mail est range en minuscules', r.data.user.email === 'alice@ex.fr', r.data);
  const A = r.data.user.id;
  r = await bob('POST', '/api/auth/signup', { email: 'bob@ex.fr', password: 'motdepasse2', full_name: 'Bob' });
  check('les comptes suivants sont professeurs', r.status === 200 && r.data.user.role === 'prof', r);
  const B = r.data.user.id;
  r = await carol('POST', '/api/auth/signup', { email: 'carol@ex.fr', password: 'motdepasse3', full_name: 'Carol' });
  const C = r.data.user.id;
  r = await anon('POST', '/api/auth/signup', { email: 'bob@ex.fr', password: 'autrechose9' });
  check('un e-mail deja pris est refuse (409)', r.status === 409, r);
  r = await anon('POST', '/api/auth/signup', { email: 'dan@ex.fr', password: 'court' });
  check('un mot de passe trop court est refuse (400)', r.status === 400, r);
  r = await anon('POST', '/api/auth/login', { email: 'bob@ex.fr', password: 'mauvais-mdp' });
  check('mauvais mot de passe : 401', r.status === 401, r);
  r = await anon('POST', '/api/auth/login', { email: 'BOB@ex.fr', password: 'motdepasse2' });
  check('connexion reussie, casse de l e-mail indifferente', r.status === 200 && r.data.user.id === B, r);
  r = await anon('GET', '/api/me');
  check('la session est reconnue ensuite', r.data.user && r.data.user.id === B, r);
  r = await anon('POST', '/api/auth/logout');
  r = await anon('GET', '/api/plans');
  check('apres deconnexion, l ancien cookie ne vaut plus rien', r.status === 401, r);
  const raw = await db.query('select password_hash, (select count(*) from sessions)::int as n from users where id = $1', [B]);
  check('le mot de passe est stocke hache (bcrypt)', /^\$2[aby]\$/.test(raw.rows[0].password_hash), raw.rows[0]);

  console.log('\n[2] Visibilite des plans');
  r = await bob('GET', '/api/me');
  check('un nouveau professeur n a aucun droit particulier', r.data.user.can_create === false && r.data.user.can_edit === false, r.data);
  r = await bob('POST', '/api/plans', plan('Plan de Bob', { id: P1 }));
  check('sans droit particulier, un professeur peut enregistrer un plan a lui (copie d un plan)', r.status === 200, r);
  r = await bob('PUT', '/api/users/' + B + '/rights', { can_create: true, can_edit: false });
  check('un professeur ne peut pas se donner un droit (403)', r.status === 403, r);
  r = await alice('PUT', '/api/users/' + B + '/rights', { can_create: 'oui', can_edit: false });
  check('des droits mal formes sont refuses (400)', r.status === 400, r);
  r = await alice('PUT', '/api/users/' + B + '/rights', { can_create: true, can_edit: false });
  check('l admin donne a Bob le droit de creer des plans', r.status === 200 && r.data.can_create === true, r);
  await alice('PUT', '/api/users/' + C + '/rights', { can_create: true, can_edit: false });
  r = await bob('POST', '/api/plans', plan('Plan de Bob', { id: P1 }));
  check('Bob cree un plan', r.status === 200 && typeof r.data.updated_at === 'string', r);
  let rev = r.data.updated_at;
  r = await bob('GET', '/api/plans');
  check('Bob voit son plan, contenu intact', r.data.length === 1 && r.data[0].data.name === 'Plan de Bob' && r.data[0].updated_at === rev, r);
  r = await carol('GET', '/api/plans');
  check('Carol ne voit pas le plan prive de Bob', r.data.length === 0, r);
  r = await carol('GET', '/api/plans/' + P1);
  check('... ni en le demandant directement (404)', r.status === 404, r);
  r = await alice('GET', '/api/plans');
  check('l admin voit tous les plans', r.data.length === 1, r);
  r = await carol('POST', '/api/plans', plan('Vol', { id: P1 }));
  check('Carol ne peut pas reprendre l identifiant du plan de Bob (409)', r.status === 409, r);
  r = await bob('POST', '/api/plans', plan('Plan de Bob', { id: P1 }));
  check('une creation renvoyee par son proprietaire passe (reponse perdue)', r.status === 200, r);
  rev = r.data.updated_at;

  console.log('\n[3] Verrou anti-ecrasement');
  r = await bob('PUT', '/api/plans/' + P1, plan('Bob v2', { rev }));
  check('enregistrer avec la bonne version reussit', r.status === 200 && r.data.updated_at !== rev, r);
  const rev2 = r.data.updated_at;
  r = await bob('PUT', '/api/plans/' + P1, plan('Bob perime', { rev }));
  check('enregistrer avec une version perimee est refuse (409)', r.status === 409, r);
  r = await bob('GET', '/api/plans/' + P1);
  check('... et la base n a pas ete ecrasee', r.data.name === 'Bob v2' && r.data.updated_at === rev2, r.data);
  r = await bob('PUT', '/api/plans/' + P1, plan('x', { rev: 'pas-une-date' }));
  check('une version illisible donne 400, pas une erreur serveur', r.status === 400, r);

  console.log('\n[4] Publication et co-edition');
  r = await carol('PUT', '/api/plans/' + P1, plan('Pirate', { rev: rev2 }));
  check('Carol ne peut pas modifier un plan qu elle ne voit pas (404)', r.status === 404, r);
  r = await bob('PUT', '/api/plans/' + P1 + '/published', { published: true });
  check('Bob publie son plan', r.status === 200, r);
  let rev3 = r.data.updated_at;
  r = await carol('GET', '/api/plans');
  check('Carol voit le plan publie, non partage', r.data.length === 1 && r.data[0].shared === false, r);
  check('... avec l indication que son proprietaire n est pas admin', r.data[0].owner_admin === false, r.data[0]);
  r = await carol('PUT', '/api/plans/' + P1, plan('Revu par Carol', { rev: rev3 }));
  check('plan publie : une collegue sans role reste en lecture seule (403)', r.status === 403, r);
  r = await carol('DELETE', '/api/plans/' + P1);
  check('... sans pouvoir le supprimer (403)', r.status === 403, r);
  r = await carol('PUT', '/api/plans/' + P1 + '/published', { published: false });
  check('... ni le depublier (403)', r.status === 403, r);
  r = await carol('PUT', '/api/plans/' + P1 + '/editors/' + C);
  check('Carol ne peut pas s autoriser elle-meme (403)', r.status === 403, r);
  r = await bob('PUT', '/api/plans/' + P1 + '/editors/' + C);
  check('Bob autorise Carol', r.status === 200, r);
  r = await bob('GET', '/api/plans/' + P1 + '/editors');
  check('la liste des roles contient Carol, editrice par defaut', r.data.length === 1 && r.data[0].user_id === C && r.data[0].role === 'editeur', r);
  r = await carol('GET', '/api/plans');
  check('le plan apparait partage pour Carol, avec son role', r.data[0].shared === true && r.data[0].role === 'editeur', r);
  r = await carol('PUT', '/api/plans/' + P1, plan('Carol v3', { rev: rev3, published: false }));
  check('Carol peut maintenant enregistrer', r.status === 200, r);
  r = await bob('GET', '/api/plans/' + P1);
  check('... sans pouvoir depublier ni renommer le plan', r.data.name === 'Bob v2' && r.data.published === true, r.data);
  r = await carol('DELETE', '/api/plans/' + P1);
  check('une co-editrice ne peut pas supprimer (403)', r.status === 403, r);
  r = await bob('DELETE', '/api/plans/' + P1 + '/editors/' + C);
  r = await bob('PUT', '/api/plans/' + P1 + '/published', { published: false });
  r = await carol('GET', '/api/plans');
  check('droit retire + plan depublie : Carol ne le voit plus', r.data.length === 0, r);
  r = await alice('DELETE', '/api/plans/' + P1);
  r = await bob('GET', '/api/plans');
  check('l admin peut supprimer le plan d un autre', r.status === 200 && r.data.length === 0, r);

  console.log('\n[4 bis] Roles sur un plan : lecteur, contributeur, editeur, responsable');
  const P9 = '99999999-9999-4999-8999-999999999999';
  const contenu = () => ({
    name: 'Plan commun', font: '', teachers: [{ id: 't-bob', name: 'Bob', email: 'Bob@ex.fr' }, { id: 't-autre', name: 'Autre' }],
    years: [{
      label: '1re annee', semesters: ['S1', 'S2'], weeks: [{ week: 36 }, { week: 37 }, { week: 38 }],
      rows: [
        { id: 'r1', label: 'Ligne 1', activities: [{ id: 'a-bob', text: 'Cours de Bob', start: 0, end: 0, teachers: ['t-bob'] }, { id: 'a-autre', text: 'Cours d un autre', start: 1, end: 1, teachers: ['t-autre'] }] },
        { id: 'r2', label: 'Ligne 2', activities: [] }
      ],
      bands: [{ id: 'b1', text: 'Stage', start: 2, end: 2 }]
    }]
  });
  const lire = async () => (await alice('GET', '/api/plans/' + P9)).data;
  const acts = d => d.data.years[0].rows.map(l => l.activities.map(x => x.id + ':' + x.text));
  r = await alice('POST', '/api/plans', { id: P9, name: 'Plan commun', data: contenu() });
  let rev9 = r.data.updated_at;
  r = await alice('PUT', '/api/plans/' + P9 + '/editors/' + B, { role: 'chef' });
  check('un role inconnu est refuse (400)', r.status === 400, r);

  /* lecteur */
  await alice('PUT', '/api/plans/' + P9 + '/editors/' + C, { role: 'lecteur' });
  r = await carol('GET', '/api/plans');
  check('lectrice : elle voit le plan prive', r.data.some(p => p.id === P9 && p.role === 'lecteur'), r.data);
  r = await carol('PUT', '/api/plans/' + P9, { name: 'x', data: contenu(), rev: rev9 });
  check('lectrice : elle ne peut pas enregistrer (403)', r.status === 403, r);

  /* contributeur : Bob, professeur « t-bob » du plan par son adresse e-mail */
  await alice('PUT', '/api/plans/' + P9 + '/editors/' + C, { role: 'contributeur' });
  r = await carol('PUT', '/api/plans/' + P9, { name: 'x', data: contenu(), rev: rev9 });
  check('contributrice absente des professeurs du plan : refus explique (403)', r.status === 403 && /professeur/.test(r.data.error || ''), r);
  await alice('PUT', '/api/plans/' + P9 + '/editors/' + B, { role: 'contributeur' });
  let d = contenu();
  d.years[0].rows[0].activities[0].text = 'Cours de Bob, revu';                  // la sienne : permis
  d.years[0].rows[0].activities[1].text = 'PIRATE';                              // celle d'un autre : ignore
  d.years[0].rows[1].activities.push({ id: 'a-neuf', text: 'Nouvelle a Bob', start: 2, end: 2, teachers: ['t-bob'] });
  d.years[0].rows[1].activities.push({ id: 'a-intrus', text: 'Sans prof', start: 0, end: 0 });
  d.years[0].rows[0].label = 'RENOMMEE'; d.years[0].weeks.pop(); d.teachers[1].email = 'bob@ex.fr';
  d.years[0].bands = [];
  r = await bob('PUT', '/api/plans/' + P9, { name: 'Renomme par Bob', data: d, rev: rev9 });
  check('contributeur : son enregistrement passe', r.status === 200, r);
  let v = await lire(); rev9 = v.updated_at;
  check('... sa sequence est modifiee, sa nouvelle sequence ajoutee', JSON.stringify(acts(v)) === JSON.stringify([['a-bob:Cours de Bob, revu', 'a-autre:Cours d un autre'], ['a-neuf:Nouvelle a Bob']]), acts(v));
  check('... les lignes, semaines, bandes, professeurs et le nom sont intacts',
    v.name === 'Plan commun' && v.data.years[0].rows[0].label === 'Ligne 1' && v.data.years[0].weeks.length === 3
    && v.data.years[0].bands.length === 1 && !v.data.teachers[1].email, v);
  d = JSON.parse(JSON.stringify(v.data));
  d.years[0].rows[1].activities.push(d.years[0].rows[0].activities.shift());    // il deplace la sienne en ligne 2
  d.years[0].rows[0].activities = [];                                            // et tente de supprimer celle d'un autre
  d.years[0].rows[1].activities = d.years[0].rows[1].activities.filter(x => x.id !== 'a-neuf');   // supprime la sienne
  r = await bob('PUT', '/api/plans/' + P9, { name: 'x', data: d, rev: rev9 });
  v = await lire(); rev9 = v.updated_at;
  check('contributeur : il deplace et supprime ses sequences, pas celles des autres', JSON.stringify(acts(v)) === JSON.stringify([['a-autre:Cours d un autre'], ['a-bob:Cours de Bob, revu']]), acts(v));
  r = await bob('PUT', '/api/plans/' + P9, { name: 'x', data: d, rev: '2020-01-01T00:00:00.000000Z' });
  check('contributeur : une version perimee est refusee (409)', r.status === 409, r);
  r = await bob('DELETE', '/api/plans/' + P9);
  check('contributeur : il ne peut pas supprimer le plan (403)', r.status === 403, r);

  /* editeur */
  await alice('PUT', '/api/plans/' + P9 + '/editors/' + B, { role: 'editeur' });
  d = JSON.parse(JSON.stringify(v.data));
  d.years[0].rows[0].activities[0].text = 'Corrige par l editeur';
  d.years[0].bands.push({ id: 'b2', text: 'Examens', start: 0, end: 0 });
  d.teachers.push({ id: 't3', name: 'Nouveau' }); d.font = 'Georgia';
  d.years[0].rows.pop(); d.years[0].rows[0].label = 'RENOMMEE'; d.years[0].weeks = []; d.years.push({ label: 'en trop', weeks: [], rows: [] });
  r = await bob('PUT', '/api/plans/' + P9, { name: 'Renomme', data: d, rev: rev9 });
  v = await lire(); rev9 = v.updated_at;
  check('editeur : il modifie sequences, bandes, professeurs et police', r.status === 200 && acts(v)[0][0] === 'a-autre:Corrige par l editeur'
    && v.data.years[0].bands.length === 2 && v.data.teachers.length === 3 && v.data.font === 'Georgia', v);
  check('... mais ni les lignes, ni les semaines, ni les annees, ni le nom', v.name === 'Plan commun' && v.data.years.length === 1
    && v.data.years[0].rows.length === 2 && v.data.years[0].rows[0].label === 'Ligne 1' && v.data.years[0].weeks.length === 3
    && acts(v)[1][0] === 'a-bob:Cours de Bob, revu', v);
  r = await bob('GET', '/api/plans/' + P9 + '/editors');
  check('editeur : il ne gere pas les roles (403)', r.status === 403, r);

  /* responsable */
  await alice('PUT', '/api/plans/' + P9 + '/editors/' + B, { role: 'responsable' });
  d = JSON.parse(JSON.stringify(v.data)); d.years[0].rows.pop(); d.years[0].weeks.pop();
  r = await bob('PUT', '/api/plans/' + P9, { name: 'Plan commun 2', data: d, rev: rev9 });
  v = await lire();
  check('responsable : il change les lignes, les semaines et le nom', r.status === 200 && v.name === 'Plan commun 2' && v.data.years[0].rows.length === 1 && v.data.years[0].weeks.length === 2, v);
  r = await bob('PUT', '/api/plans/' + P9 + '/editors/' + C, { role: 'editeur' });
  check('responsable : il donne un role a une collegue', r.status === 200, r);
  r = await bob('PUT', '/api/plans/' + P9 + '/published', { published: true });
  check('responsable : il publie le plan', r.status === 200, r);
  await bob('DELETE', '/api/plans/' + P9 + '/editors/' + C);
  r = await carol('GET', '/api/plans/' + P9);
  r = await carol('PUT', '/api/plans/' + P9, { name: 'x', data: d, rev: r.data.updated_at });
  check('role retire sur un plan publie : lecture seule (403)', r.status === 403, r);
  r = await bob('DELETE', '/api/plans/' + P9);
  check('responsable : il peut supprimer le plan', r.status === 200 && (await lire()) && (await alice('GET', '/api/plans/' + P9)).status === 404, r);

  /* reprise de l'ancien droit general can_edit */
  r = await alice('POST', '/api/plans', plan('Ancien plan commun', { id: P9, published: true }));
  await db.query(`update users set can_edit = true where id = $1`, [C]);
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  r = await carol('GET', '/api/plans');
  check('ancien droit « modifier les plans des admins » : repris en role d editeur', r.data.some(p => p.id === P9 && p.role === 'editeur'), r.data);
  r = await carol('GET', '/api/me');
  check('... et l ancien droit est eteint', r.data.user.can_edit === false, r.data);
  await alice('DELETE', '/api/plans/' + P9);

  console.log('\n[4 ter] Progression pedagogique : reservee a l equipe du plan');
  {
    const PP = '77777777-7777-4777-8777-777777777777';
    const prog = n => ({ lignes: {}, items: { 'a-bob': { objectif: 'Objectif ' + n, niveaux: { C1: n } } } });
    const lirePP = async qui => (await qui('GET', '/api/plans/' + PP)).data;
    let rp = await alice('POST', '/api/plans', { id: PP, name: 'Plan avec progression', published: true, data: Object.assign(contenu(), { progression: prog(1) }) });
    check('responsable : la progression est enregistree avec le plan', rp.status === 200 && (await lirePP(alice)).data.progression.items['a-bob'].niveaux.C1 === 1, rp);
    let vu = (await carol('GET', '/api/plans')).data.find(p => p.id === PP);
    check('plan publie, compte sans role : le plan est visible, pas la progression', !!vu && vu.data.years.length === 1 && !('progression' in vu.data), vu && Object.keys(vu.data));
    vu = await lirePP(carol);
    check('... ni en demandant le plan directement', !!vu && !('progression' in vu.data), vu && Object.keys(vu.data));
    await alice('PUT', '/api/plans/' + PP + '/editors/' + C, { role: 'lecteur' });
    vu = await lirePP(carol);
    check('lectrice du plan : elle lit la progression', vu.data.progression && vu.data.progression.items['a-bob'].objectif === 'Objectif 1', vu.data.progression);
    rp = await carol('PUT', '/api/plans/' + PP, { name: 'x', data: Object.assign(contenu(), { progression: prog(4) }), rev: vu.updated_at });
    check('... sans pouvoir la modifier (403)', rp.status === 403, rp);
    await alice('PUT', '/api/plans/' + PP + '/editors/' + B, { role: 'contributeur' });
    let cur = await lirePP(bob);
    rp = await bob('PUT', '/api/plans/' + PP, { name: 'x', data: Object.assign(contenu(), { progression: prog(2) }), rev: cur.updated_at });
    cur = await lirePP(alice);
    check('contributeur : il modifie la progression', rp.status === 200 && cur.data.progression.items['a-bob'].niveaux.C1 === 2, cur.data.progression);
    await alice('PUT', '/api/plans/' + PP + '/editors/' + B, { role: 'editeur' });
    rp = await bob('PUT', '/api/plans/' + PP, { name: 'x', data: Object.assign(contenu(), { progression: prog(3) }), rev: cur.updated_at });
    cur = await lirePP(alice);
    check('editeur : il modifie la progression', rp.status === 200 && cur.data.progression.items['a-bob'].niveaux.C1 === 3, cur.data.progression);
    rp = await bob('PUT', '/api/plans/' + PP, { name: 'x', data: Object.assign(contenu(), { progression: 'n importe quoi' }), rev: cur.updated_at });
    cur = await lirePP(alice);
    check('une progression mal formee est ignoree, l ancienne reste', rp.status === 200 && cur.data.progression.items['a-bob'].niveaux.C1 === 3, cur.data.progression);
    await alice('DELETE', '/api/plans/' + PP);
  }

  console.log('\n[4 quater] Pieces jointes des scenarios (fichiers hors base)');
  {
    const PF = '88888888-8888-4888-8888-888888888888';
    const urlF = id => '/api/plans/' + PF + '/fichiers' + (id ? '/' + id : '');
    await alice('POST', '/api/plans', { id: PF, name: 'Plan avec fichiers', data: contenu() });
    await alice('PUT', '/api/plans/' + PF + '/editors/' + B, { role: 'editeur' });
    await alice('PUT', '/api/plans/' + PF + '/editors/' + C, { role: 'lecteur' });

    const corps = Buffer.from('PDF factice — schéma de la barrière', 'utf8');
    let f = await rawCli(bob)('POST', urlF() + '?nom=' + encodeURIComponent('schéma barrière.pdf') + '&type=application/pdf', corps);
    let meta = null; try { meta = JSON.parse(f.octets.toString('utf8')); } catch (e) {}
    check('editeur : televersement accepte, metadonnees renvoyees',
      f.status === 200 && meta && UUIDre.test(meta.id) && meta.nom === 'schéma barrière.pdf' && meta.taille === corps.length, { status: f.status, meta });
    const fid = meta && meta.id;

    f = await rawCli(bob)('GET', urlF(fid));
    check('equipe : telechargement, octets identiques', f.status === 200 && Buffer.compare(f.octets, corps) === 0, { status: f.status, n: f.octets.length });
    check('... type et nom de fichier transmis', /application\/pdf/.test(f.type || '') && /filename\*=UTF-8''/.test(f.disposition || ''), { type: f.type, disposition: f.disposition });

    f = await rawCli(carol)('GET', urlF(fid));
    check('lectrice de l equipe : elle telecharge aussi', f.status === 200 && Buffer.compare(f.octets, corps) === 0, f.status);

    f = await rawCli(carol)('POST', urlF() + '?nom=x.txt&type=text/plain', Buffer.from('non'));
    check('lectrice : televersement refuse (403)', f.status === 403, f.status);
    f = await rawCli(carol)('DELETE', urlF(fid));
    check('lectrice : suppression refusee (403)', f.status === 403, f.status);

    f = await rawCli(alice)('POST', urlF() + '?nom=vide.txt&type=text/plain', Buffer.alloc(0));
    check('fichier vide refuse (400)', f.status === 400, f.status);

    f = await rawCli(anon)('GET', urlF(fid));
    check('sans session : telechargement refuse (401)', f.status === 401, f.status);

    // Plan publie, compte sans role : voit le plan mais pas les pieces jointes.
    await alice('DELETE', '/api/plans/' + PF + '/editors/' + C);           // Carol n'est plus de l'equipe
    await alice('PUT', '/api/plans/' + PF + '/published', { published: true });
    f = await rawCli(carol)('GET', urlF(fid));
    check('plan publie, compte hors equipe : piece jointe refusee (403)', f.status === 403, f.status);

    f = await rawCli(bob)('DELETE', urlF(fid));
    check('editeur : suppression du fichier', f.status === 200, f.status);
    f = await rawCli(bob)('GET', urlF(fid));
    check('... le fichier n est plus telechargeable (404)', f.status === 404, f.status);

    // Reuploader puis supprimer le plan : le dossier des fichiers disparait.
    f = await rawCli(bob)('POST', urlF() + '?nom=a.txt&type=text/plain', Buffer.from('a'));
    check('dossier du plan cree sur le disque', fs.existsSync(path.join(filesDir, PF)), path.join(filesDir, PF));
    await alice('DELETE', '/api/plans/' + PF);
    check('suppression du plan : ses pieces jointes effacees du disque', !fs.existsSync(path.join(filesDir, PF)), path.join(filesDir, PF));
  }

  console.log('\n[4 quinquies] Progression collaborative : scenarios par auteur, sequences par prof');
  {
    const PG = '66666666-6666-4666-8666-666666666666';
    const base = () => ({ name: 'Plan collab', teachers: [{ id: 't-bob', name: 'Bob', email: 'bob@ex.fr' }, { id: 't-car', name: 'Carol', email: 'carol@ex.fr' }],
      years: [{ label: '1re', semesters: ['S1'], weeks: [{ week: 36 }],
        rows: [{ id: 'r1', label: 'Seq', activities: [{ id: 'seq1', text: 'Seq 1', start: 0, end: 0, teachers: ['t-bob'] }] }], bands: [] }] });
    const prog = items => ({ lignes: {}, items });
    const revOf = async qui => (await qui('GET', '/api/plans/' + PG)).data.updated_at;
    const seq1 = async () => (await alice('GET', '/api/plans/' + PG)).data.data.progression.items.seq1;
    const envoi = async (qui, p) => { const d = base(); d.progression = prog(p); return qui('PUT', '/api/plans/' + PG, { name: 'x', data: d, rev: await revOf(qui) }); };
    await alice('POST', '/api/plans', { id: PG, name: 'Plan collab', data: base() });
    await alice('PUT', '/api/plans/' + PG + '/editors/' + B, { role: 'contributeur' });
    await alice('PUT', '/api/plans/' + PG + '/editors/' + C, { role: 'contributeur' });

    let r = await envoi(bob, { seq1: { tps: [{ src: 's-bob', auteur: 'bob@ex.fr', titre: 'TP de Bob' }] } });
    check('contributeur : il cree son scenario', r.status === 200 && (await seq1()).tps.length === 1 && (await seq1()).tps[0].titre === 'TP de Bob', r);

    await envoi(carol, { seq1: { tps: [{ src: 's-bob', auteur: 'bob@ex.fr', titre: 'PIRATE' }, { src: 's-car', auteur: 'carol@ex.fr', titre: 'TP de Carol' }] } });
    let it = await seq1();
    check('le scenario d un collegue n est pas modifiable', (it.tps.find(x => x.src === 's-bob') || {}).titre === 'TP de Bob', it.tps);
    check('chacun cree le sien', (it.tps.find(x => x.src === 's-car') || {}).titre === 'TP de Carol', it.tps);

    const tousTps = [{ src: 's-bob', auteur: 'bob@ex.fr', titre: 'TP de Bob' }, { src: 's-car', auteur: 'carol@ex.fr', titre: 'TP de Carol' }];
    await envoi(carol, { seq1: { tps: tousTps, niveaux: { C1: 3 } } });
    check('non-enseignant : niveaux de la sequence ignores', !((await seq1()).niveaux || {}).C1, (await seq1()).niveaux);
    await envoi(bob, { seq1: { tps: tousTps, niveaux: { C1: 3 } } });
    check('prof de la sequence : niveaux enregistres', ((await seq1()).niveaux || {}).C1 === 3, (await seq1()).niveaux);

    await envoi(carol, { seq1: { tps: [{ src: 's-car', auteur: 'carol@ex.fr', titre: 'TP de Carol' }], niveaux: { C1: 3 } } });
    check('un collegue ne peut pas supprimer le scenario d un autre', (await seq1()).tps.some(x => x.src === 's-bob'), (await seq1()).tps.map(x => x.src));
    await envoi(bob, { seq1: { tps: [{ src: 's-car', auteur: 'carol@ex.fr', titre: 'TP de Carol' }], niveaux: { C1: 3 } } });
    check('l auteur supprime son propre scenario', !(await seq1()).tps.some(x => x.src === 's-bob'), (await seq1()).tps.map(x => x.src));

    // Régression : un scénario SANS src (donnée ancienne) ne doit pas disparaître quand on en ajoute un autre
    await envoi(bob, { seq1: { tps: [{ auteur: 'bob@ex.fr', titre: 'Ancien sans src' }], niveaux: { C1: 3 } } });
    check('scenario sans src enregistre', (await seq1()).tps.some(x => !x.src && x.titre === 'Ancien sans src'), (await seq1()).tps);
    await envoi(bob, { seq1: { tps: [{ auteur: 'bob@ex.fr', titre: 'Ancien sans src' }, { src: 'imp1', auteur: 'bob@ex.fr', titre: 'Importe' }], niveaux: { C1: 3 } } });
    const itSansSrc = await seq1();
    check('import : le scenario sans src n est pas supprime',
      itSansSrc.tps.some(x => !x.src && x.titre === 'Ancien sans src') && itSansSrc.tps.some(x => x.src === 'imp1'),
      itSansSrc.tps.map(x => x.titre + '/' + (x.src || 'sans-src')));

    await alice('DELETE', '/api/plans/' + PG);
  }

  console.log('\n[5] Administration');
  r = await bob('GET', '/api/users');
  check('tout compte connecte lit la liste des comptes, sans les mots de passe',
    r.data.length === 3 && !('password_hash' in r.data[0]), r);
  r = await bob('PUT', '/api/users/' + B + '/role', { role: 'admin' });
  check('un professeur ne peut pas se nommer admin (403)', r.status === 403, r);
  r = await alice('PUT', '/api/users/' + A + '/role', { role: 'prof' });
  check('le dernier admin ne peut pas etre retire (409)', r.status === 409, r);
  r = await alice('PUT', '/api/users/' + B + '/role', { role: 'admin' });
  check('l admin nomme Bob admin', r.status === 200, r);
  r = await alice('PUT', '/api/users/' + A + '/role', { role: 'prof' });
  check('... puis peut quitter le role', r.status === 200, r);
  r = await alice('PUT', '/api/settings/logo', { logo: 'data:image/png;base64,AAAA' });
  check('une fois professeur, plus de droit sur le logo (403)', r.status === 403, r);
  r = await bob('PUT', '/api/settings/logo', { logo: 'data:image/png;base64,AAAA' });
  check('l admin change le logo', r.status === 200, r);
  r = await client(base)('GET', '/api/settings');
  check('le logo se lit sans etre connecte', r.status === 200 && r.data.logo === 'data:image/png;base64,AAAA', r);
  r = await bob('PUT', '/api/settings/logo', { logo: 'javascript:alert(1)' });
  check('un logo qui n est pas une image est refuse (400)', r.status === 400, r);

  console.log('\n[6] Mot de passe oublie');
  const tick = () => new Promise(r => setTimeout(r, 30));
  r = await client(base)('GET', '/api/settings');
  check('messagerie non reglee : l ecran de connexion ne propose pas le lien', r.data.reset === false, r);
  r = await anon('POST', '/api/auth/forgot', { email: 'carol@ex.fr' });
  check('... et une demande est refusee clairement (503)', r.status === 503, r);
  const cfgMail = { host: 'smtp.exemple.fr', port: 465, user: 'envoi@exemple.fr', pass: 'secret-de-la-boite', site_url: 'https://plan.exemple.fr/' };
  r = await carol('PUT', '/api/settings/mail', cfgMail);
  check('un professeur ne peut pas regler la messagerie (403)', r.status === 403, r);
  r = await carol('GET', '/api/settings/mail');
  check('... ni la lire (403)', r.status === 403, r);
  r = await bob('PUT', '/api/settings/mail', Object.assign({}, cfgMail, { site_url: 'javascript:alert(1)' }));
  check('une adresse de site farfelue est refusee (400)', r.status === 400, r);
  r = await bob('PUT', '/api/settings/mail', cfgMail);
  check('l admin regle la messagerie', r.status === 200 && r.data.ready === true, r);
  r = await bob('GET', '/api/settings/mail');
  check('le mot de passe de la boite ne ressort jamais', r.data.has_pass === true && !JSON.stringify(r.data).includes('secret-de-la-boite') && r.data.site_url === 'https://plan.exemple.fr', r);
  r = await bob('PUT', '/api/settings/mail', Object.assign({}, cfgMail, { pass: '', port: 587 }));
  r = await bob('GET', '/api/settings/mail');
  check('mot de passe laisse vide = conserve', r.data.ready === true && r.data.port === 587, r);
  r = await client(base)('GET', '/api/settings');
  check('le lien est maintenant propose, sans rien reveler de la boite', r.data.reset === true && Object.keys(r.data).sort().join() === 'default_plan,logo,reset', r);
  r = await bob('POST', '/api/settings/mail/test');
  check('e-mail d essai envoye a l admin', r.status === 200 && mails.length === 1 && mails[0].to === 'bob@ex.fr' && mails[0].cfg.pass === 'secret-de-la-boite', [r, mails]);
  mailDown = true; r = await bob('POST', '/api/settings/mail/test'); mailDown = false;
  check('un echec d envoi est rapporte en clair (502)', r.status === 502 && /refusé le mot de passe/.test(r.data.error), r);
  mails.length = 0;
  r = await anon('POST', '/api/auth/forgot', { email: 'inconnu@ex.fr' }); await tick();
  check('adresse inconnue : meme reponse, aucun e-mail', r.status === 200 && r.data.ok === true && mails.length === 0, [r, mails]);
  r = await anon('POST', '/api/auth/forgot', { email: 'Carol@ex.fr' }); await tick();
  check('adresse connue : un e-mail part vers elle', r.status === 200 && mails.length === 1 && mails[0].to === 'carol@ex.fr', [r, mails]);
  const lien = (/https:\/\/plan\.exemple\.fr\/\?reset=([\w-]+)/.exec(mails[0] ? mails[0].text : '') || [])[1];
  check('l e-mail contient un lien vers le site regle', !!lien && lien.length >= 40, mails[0] && mails[0].text);
  const stored = (await db.query('select token_hash from password_resets')).rows;
  check('seule l empreinte du jeton est en base', stored.length === 1 && stored[0].token_hash !== lien, stored);
  r = await anon('POST', '/api/auth/forgot', { email: 'carol@ex.fr' }); await tick();
  check('seconde demande aussitot : pas de second e-mail', r.status === 200 && mails.length === 1, mails.length);
  r = await anon('POST', '/api/auth/reset', { token: 'jeton-invente', password: 'nouveaumotdepasse' });
  check('jeton invente : refuse (400)', r.status === 400, r);
  r = await anon('POST', '/api/auth/reset', { token: lien, password: 'court' });
  check('nouveau mot de passe trop court : refuse (400)', r.status === 400, r);
  const neuf = client(base);
  r = await neuf('POST', '/api/auth/reset', { token: lien, password: 'nouveaumotdepasse' });
  check('... sans avoir consomme le lien, qui fonctionne ensuite', r.status === 200 && r.data.user.email === 'carol@ex.fr', r);
  r = await neuf('GET', '/api/me');
  check('la personne est connectee dans la foulee', r.data.user && r.data.user.id === C, r);
  r = await carol('GET', '/api/plans');
  check('ses anciennes sessions sont fermees', r.status === 401, r);
  r = await client(base)('POST', '/api/auth/login', { email: 'carol@ex.fr', password: 'motdepasse3' });
  check('l ancien mot de passe ne marche plus', r.status === 401, r);
  r = await carol('POST', '/api/auth/login', { email: 'carol@ex.fr', password: 'nouveaumotdepasse' });
  check('le nouveau fonctionne', r.status === 200, r);
  r = await anon('POST', '/api/auth/reset', { token: lien, password: 'encoreunautre1' });
  check('le lien ne sert qu une fois (400)', r.status === 400, r);
  await db.query("insert into password_resets (token_hash, user_id, created_at, expires_at) values (encode(sha256('perime'::bytea), 'hex'), $1, now() - interval '2 hours', now() - interval '1 hour')", [C]);
  r = await anon('POST', '/api/auth/reset', { token: 'perime', password: 'encoreunautre1' });
  check('un lien perime est refuse (400)', r.status === 400, r);

  console.log('\n[6 bis] Plan ouvert par defaut');
  const PD = '77777777-7777-4777-8777-777777777777';
  const chef = (await alice('GET', '/api/me')).data.user.role === 'admin' ? alice : bob;   // l admin du moment
  const autre = chef === alice ? carol : carol;
  await chef('POST', '/api/plans', plan('Plan par defaut', { id: PD }));
  r = await autre('PUT', '/api/settings/default-plan', { plan: PD });
  check('un professeur ne peut pas choisir le plan par defaut (403)', r.status === 403, r);
  r = await chef('PUT', '/api/settings/default-plan', { plan: '00000000-0000-4000-8000-000000000000' });
  check('un plan inexistant est refuse (404)', r.status === 404, r);
  r = await chef('PUT', '/api/settings/default-plan', { plan: PD });
  check('l admin choisit le plan par defaut', r.status === 200 && r.data.default_plan === PD, r);
  r = await anon('GET', '/api/settings');
  check('le reglage est lu par l appli', r.data.default_plan === PD, r.data);
  await chef('DELETE', '/api/plans/' + PD);
  r = await anon('GET', '/api/settings');
  check('supprimer le plan efface le reglage', r.data.default_plan === null, r.data);

  console.log('\n[7] Invitations');
  mails.length = 0;
  const invit = { subject: 'Acces au site', message: 'Bonjour,\nLe site est ici : https://plan.exemple.fr', emails: ['Nouveau@ex.fr', 'nouveau@ex.fr', ' autre@ex.fr ', 'carol@ex.fr', 'pas-une-adresse'] };
  r = await carol('POST', '/api/invitations', invit);
  check('un professeur ne peut pas envoyer d invitation (403)', r.status === 403 && mails.length === 0, r);
  r = await bob('POST', '/api/invitations', Object.assign({}, invit, { message: '  ' }));
  check('message vide refuse (400)', r.status === 400, r);
  r = await bob('POST', '/api/invitations', Object.assign({}, invit, { emails: Array.from({ length: 51 }, (_, i) => 'p' + i + '@ex.fr') }));
  check('plus de 50 adresses d un coup : refuse (400), rien ne part', r.status === 400 && mails.length === 0, r);
  r = await bob('POST', '/api/invitations', invit);
  check('envoi : 2 parties, doublon ecarte', r.status === 200 && r.data.sent.join() === 'nouveau@ex.fr,autre@ex.fr' && mails.length === 2, r);
  check('adresse deja inscrite laissee de cote', r.data.skipped.join() === 'carol@ex.fr', r.data);
  check('adresse invalide signalee', r.data.failed.length === 1 && r.data.failed[0].email === 'pas-une-adresse', r.data);
  check('le message part tel que relu, les reponses reviennent a l admin',
    mails[0].to === 'nouveau@ex.fr' && mails[0].subject === 'Acces au site' && mails[0].text.startsWith('Bonjour,\nLe site est ici') && mails[0].replyTo === 'bob@ex.fr', mails[0]);
  mailDown = true; r = await bob('POST', '/api/invitations', Object.assign({}, invit, { emails: ['encore@ex.fr'] })); mailDown = false;
  check('un echec d envoi est rapporte adresse par adresse', r.status === 200 && r.data.sent.length === 0 && r.data.failed[0].email === 'encore@ex.fr', r);
  r = await bob('POST', '/api/invitations', Object.assign({}, invit, { subject: 'Objet\r\nBcc: pirate@ex.fr', emails: ['propre@ex.fr'] }));
  check('un retour a la ligne dans l objet est neutralise', r.status === 200 && !/[\r\n]/.test(mails[mails.length - 1].subject), mails[mails.length - 1]);

  console.log('\n[8] Protections');
  r = await bob('POST', '/api/plans', plan('x', { id: P2 }), { Origin: 'https://ailleurs.example' });
  check('une ecriture venue d un autre site est refusee (403)', r.status === 403, r);
  for (const f of ['/', '/app.js', '/app.css', '/seed.js', '/logo.png']) {
    const s = await fetch(base + f);
    check('fichier servi : ' + f, s.status === 200, s.status);
  }
  for (const f of ['/.env', '/server/app.js', '/server/schema.sql', '/.git/config', '/..%2f..%2fpackage.json', '/Readme.md']) {
    const s = await fetch(base + f);
    check('fichier NON servi : ' + f, s.status === 404, s.status);
  }
  let last;
  for (let i = 0; i < 11; i++) last = await anon('POST', '/api/auth/login', { email: 'carol@ex.fr', password: 'faux' + i });
  check('11 echecs de connexion d affilee : blocage temporaire (429)', last.status === 429, last);

  server.close(); await db.close();
  console.log('\n' + (failures ? failures + ' verification(s) en echec' : 'Toutes les verifications passent'));
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
