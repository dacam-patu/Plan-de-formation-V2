/* Vérifie les droits d'un professeur côté appli :
   - sans droit : lecture seule sur les plans existants, mais duplication permise,
     et la copie est modifiable ;
   - « Modifier les plans publiés » : ouvre l'édition des plans publiés seulement ;
   - « Créer un nouveau plan » : ouvre le bouton Nouveau plan. */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const { buildSandbox } = require('./harness.js');

const PROJ = process.argv[2] || path.join(__dirname, '..');
const appjs = fs.readFileSync(path.join(PROJ, 'app.js'), 'utf8').replace(/\r?\nboot\(\);\r?\n?$/, '\n');
const seedjs = fs.readFileSync(path.join(PROJ, 'seed.js'), 'utf8');

const win = {}; vm.runInNewContext(seedjs, { window: win });     // contenu d'un vrai plan (le plan exemple)
const DATA = JSON.stringify(win.SEED);

const created = [];
function load(user) {
  const rows = [
    { id: 'pub', owner: 'admin', name: 'Plan publie', data: JSON.parse(DATA), published: true, shared: false, updated_at: 'r1' },
    { id: 'part', owner: 'admin', name: 'Plan partage', data: JSON.parse(DATA), published: false, shared: true, updated_at: 'r2' },
  ];
  const fetchStub = async (url, opt) => {
    const method = (opt && opt.method) || 'GET';
    if (method === 'GET' && url === 'api/plans') return { ok: true, status: 200, json: async () => rows };
    if (method === 'POST' && url === 'api/plans') { created.push(JSON.parse(opt.body).name); return { ok: true, status: 200, json: async () => ({ updated_at: 'n1' }) }; }
    return { ok: false, status: 404, json: async () => ({ error: 'inconnu' }) };
  };
  const S = buildSandbox(fetchStub);
  vm.createContext(S);
  vm.runInContext(seedjs, S, { filename: 'seed.js' });
  vm.runInContext(appjs, S, { filename: 'app.js' });
  vm.runInContext('me = ' + JSON.stringify(user) + ';', S);
  return S;
}
const ev = (S, code) => vm.runInContext(code, S);

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  OK   ' : '  ECHEC') + '  ' + name + (cond ? '' : '   -> ' + JSON.stringify(extra)));
  if (!cond) failures++;
}

(async () => {
  console.log('\n[1] Professeur sans droit particulier');
  {
    const S = load({ id: 'u1', role: 'prof', can_create: false, can_edit: false, email: 'p@x', name: 'P' });
    await ev(S, 'cloudLoad()');
    check('le plan publie est en lecture seule', ev(S, "canEditPlan('pub')") === false);
    check('le plan partage avec lui reste modifiable', ev(S, "canEditPlan('part')") === true);
    check('il ne peut pas demarrer un plan neuf', ev(S, 'canCreate()') === false);
    ev(S, "DB.currentId='pub'; plan=DB.plans.pub; duplicatePlan();");
    await ev(S, 'flushSaves()');
    check('il peut dupliquer le plan publie', ev(S, 'plan.name') === 'Plan publie (copie)' && created.includes('Plan publie (copie)'), created);
    check('la copie est a lui et modifiable', ev(S, 'canEditCurrent()') === true && ev(S, 'DB.meta[DB.currentId].owner') === 'u1');
    check('l original n a pas change de statut', ev(S, "canEditPlan('pub')") === false);
  }

  console.log('\n[2] Droit « Modifier les plans publies »');
  {
    const S = load({ id: 'u2', role: 'prof', can_create: false, can_edit: true, email: 'q@x', name: 'Q' });
    await ev(S, 'cloudLoad()');
    check('le plan publie devient modifiable', ev(S, "canEditPlan('pub')") === true);
    check('toujours pas de plan neuf', ev(S, 'canCreate()') === false);
  }

  console.log('\n[3] Droit « Creer un nouveau plan »');
  {
    const S = load({ id: 'u3', role: 'prof', can_create: true, can_edit: false, email: 'r@x', name: 'R' });
    await ev(S, 'cloudLoad()');
    check('il peut demarrer un plan neuf', ev(S, 'canCreate()') === true);
    check('le plan publie reste en lecture seule', ev(S, "canEditPlan('pub')") === false);
  }

  console.log('\n[4] Administrateur');
  {
    const S = load({ id: 'admin', role: 'admin', email: 'a@x', name: 'A' });
    await ev(S, 'cloudLoad()');
    check('il a tous les droits', ev(S, 'canCreate()') === true && ev(S, "canEditPlan('pub')") === true);
  }

  console.log('\n' + (failures ? failures + ' verification(s) en echec' : 'Toutes les verifications passent'));
  process.exit(failures ? 1 : 0);
})();
