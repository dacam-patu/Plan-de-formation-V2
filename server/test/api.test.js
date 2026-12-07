/* Vérifie l'API de bout en bout :  cd server && npm test
   Le vrai code du serveur tourne sur un PostgreSQL embarqué en mémoire (PGlite) :
   pas de base à installer, pas de réseau. On y contrôle surtout les DROITS,
   puisque ce sont eux qui remplacent les règles RLS de Supabase. */
'use strict';
const fs = require('fs');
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
  let cookie = '';
  return async function call(method, url, body, headers) {
    const r = await fetch(base + url, {
      method,
      headers: Object.assign({}, body !== undefined ? { 'Content-Type': 'application/json' } : {},
        cookie ? { Cookie: cookie } : {}, headers || {}),
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    let data = null; try { data = await r.json(); } catch (e) { }
    return { status: r.status, data };
  };
}

(async () => {
  const db = new PGlite();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  const app = createApp({ query: (sql, params) => db.query(sql, params), staticDir: path.join(__dirname, '..', '..') });
  const server = http.createServer(app);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const alice = client(base), bob = client(base), carol = client(base), anon = client(base);
  const P1 = '11111111-1111-4111-8111-111111111111';
  const P2 = '22222222-2222-4222-8222-222222222222';
  const plan = (name, extra) => Object.assign({ name, data: { name, years: [] } }, extra);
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
  r = await carol('PUT', '/api/plans/' + P1, plan('Pirate', { rev: rev3 }));
  check('... mais en lecture seule (403)', r.status === 403, r);
  r = await carol('PUT', '/api/plans/' + P1 + '/editors/' + C);
  check('Carol ne peut pas s autoriser elle-meme (403)', r.status === 403, r);
  r = await bob('PUT', '/api/plans/' + P1 + '/editors/' + C);
  check('Bob autorise Carol', r.status === 200, r);
  r = await bob('GET', '/api/plans/' + P1 + '/editors');
  check('la liste des co-editeurs contient Carol', r.data.length === 1 && r.data[0] === C, r);
  r = await carol('GET', '/api/plans');
  check('le plan apparait partage pour Carol', r.data[0].shared === true, r);
  r = await carol('PUT', '/api/plans/' + P1, plan('Carol v3', { rev: rev3, published: false }));
  check('Carol peut maintenant enregistrer', r.status === 200, r);
  r = await bob('GET', '/api/plans/' + P1);
  check('... sans pouvoir depublier le plan', r.data.name === 'Carol v3' && r.data.published === true, r.data);
  r = await carol('DELETE', '/api/plans/' + P1);
  check('une co-editrice ne peut pas supprimer (403)', r.status === 403, r);
  r = await bob('DELETE', '/api/plans/' + P1 + '/editors/' + C);
  r = await bob('PUT', '/api/plans/' + P1 + '/published', { published: false });
  r = await carol('GET', '/api/plans');
  check('droit retire + plan depublie : Carol ne le voit plus', r.data.length === 0, r);
  r = await alice('DELETE', '/api/plans/' + P1);
  r = await bob('GET', '/api/plans');
  check('l admin peut supprimer le plan d un autre', r.status === 200 && r.data.length === 0, r);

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

  console.log('\n[6] Protections');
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
