/* Vérifie les rôles côté appli (le serveur a ses propres tests) :
   - sans rôle : lecture seule sur les plans publiés, mais création et
     duplication permises, et la copie est modifiable ;
   - lecteur, contributeur, éditeur, responsable : ce que chacun peut toucher. */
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
  const avecProfs = () => { const d = JSON.parse(DATA);
    d.teachers = [{ id: 'tm', name: 'Moi', email: 'P@X' }, { id: 'ta', name: 'Autre', email: 'autre@x' }];
    d.years[0].rows[0].activities = [{ id: 'am', text: 'A moi', start: 0, end: 0, teachers: ['tm'] }, { id: 'aa', text: 'A un autre', start: 1, end: 1, teachers: ['ta'] }];
    return d; };
  const rows = [
    { id: 'pub', owner: 'admin', name: 'Plan publie', data: JSON.parse(DATA), published: true, shared: false, role: null, owner_admin: true, updated_at: 'r1' },
    { id: 'coll', owner: 'u9', name: 'Plan d un collegue', data: JSON.parse(DATA), published: true, shared: false, role: null, owner_admin: false, updated_at: 'r3' },
    { id: 'lect', owner: 'admin', name: 'Role lecteur', data: JSON.parse(DATA), published: false, shared: true, role: 'lecteur', updated_at: 'r4' },
    { id: 'contrib', owner: 'admin', name: 'Role contributeur', data: avecProfs(), published: false, shared: true, role: 'contributeur', updated_at: 'r5' },
    { id: 'part', owner: 'admin', name: 'Role editeur', data: avecProfs(), published: false, shared: true, role: 'editeur', updated_at: 'r2' },
    { id: 'resp', owner: 'admin', name: 'Role responsable', data: JSON.parse(DATA), published: false, shared: true, role: 'responsable', updated_at: 'r6' },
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
  console.log('\n[1] Professeur sans role particulier');
  {
    const S = load({ id: 'u1', role: 'prof', email: 'p@x', name: 'P' });
    await ev(S, 'cloudLoad()');
    check('le plan publie par l admin est en lecture seule', ev(S, "canEditPlan('pub')") === false);
    check('le plan publie par un collegue aussi', ev(S, "canEditPlan('coll')") === false);
    check('il peut demarrer un plan neuf (vierge)', ev(S, 'canCreate()') === true);
    ev(S, "DB.currentId='pub'; plan=DB.plans.pub; duplicatePlan();");
    await ev(S, 'flushSaves()');
    check('il peut dupliquer le plan publie', ev(S, 'plan.name') === 'Plan publie (copie)' && created.includes('Plan publie (copie)'), created);
    check('la copie est a lui : il en est le responsable', ev(S, 'canEditCurrent()') === true && ev(S, 'canStructure()') === true && ev(S, 'DB.meta[DB.currentId].owner') === 'u1');
    check('l original n a pas change de statut', ev(S, "canEditPlan('pub')") === false);
  }

  console.log('\n[2] Roles recus sur un plan');
  {
    const S = load({ id: 'u1', role: 'prof', email: 'p@x', name: 'P' });
    await ev(S, 'cloudLoad()');
    const sur = id => ev(S, "DB.currentId='" + id + "'; plan=DB.plans['" + id + "'];");
    sur('lect');
    check('lecteur : rien n est modifiable', ev(S, 'canEditCurrent()') === false && ev(S, 'canContent()') === false);
    sur('contrib');
    check('contributeur : il peut enregistrer, sans toucher ni au contenu des autres ni a la structure',
      ev(S, 'canEditCurrent()') === true && ev(S, 'canContent()') === false && ev(S, 'canStructure()') === false);
    check('contributeur : reconnu par son adresse e-mail, casse indifferente', JSON.stringify(ev(S, 'myTeacherIds()')) === '["tm"]');
    check('contributeur : sa sequence est modifiable, pas celle d un autre',
      ev(S, 'canEditBlock(plan.years[0].rows[0].activities[0])') === true && ev(S, 'canEditBlock(plan.years[0].rows[0].activities[1])') === false);
    ev(S, "addRow(); renamePlan();");
    check('contributeur : ajouter une ligne ou renommer est refuse', ev(S, 'plan.years[0].rows.length') === JSON.parse(DATA).years[0].rows.length && ev(S, 'plan.name') === 'Role contributeur');
    sur('part');
    check('editeur : tout le contenu, pas la structure', ev(S, 'canContent()') === true && ev(S, 'canStructure()') === false
      && ev(S, 'canEditBlock(plan.years[0].rows[0].activities[1])') === true && ev(S, 'isOwnerOrAdmin(DB.currentId)') === false);
    sur('resp');
    check('responsable : structure et partage', ev(S, 'canStructure()') === true && ev(S, 'isOwnerOrAdmin(DB.currentId)') === true);
  }

  console.log('\n[3] Administrateur');
  {
    const S = load({ id: 'admin', role: 'admin', email: 'a@x', name: 'A' });
    await ev(S, 'cloudLoad()');
    check('il a tous les droits', ev(S, 'canCreate()') === true && ev(S, "canEditPlan('pub')") === true);
  }

  console.log('\n' + (failures ? failures + ' verification(s) en echec' : 'Toutes les verifications passent'));
  process.exit(failures ? 1 : 0);
})();
