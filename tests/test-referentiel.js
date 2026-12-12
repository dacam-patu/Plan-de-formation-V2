/* Vérifie le choix du référentiel d'un plan (BTS ou Bac pro MELEC) et la cohérence du référentiel MELEC. */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const { buildSandbox } = require('./harness.js');

const PROJ = process.argv[2] || path.join(__dirname, '..');
const appjs = fs.readFileSync(path.join(PROJ, 'app.js'), 'utf8').replace(/\r?\nboot\(\);\r?\n?$/, '\n');
const S = buildSandbox();
vm.createContext(S);
vm.runInContext(fs.readFileSync(path.join(PROJ, 'seed.js'), 'utf8'), S, { filename: 'seed.js' });
vm.runInContext(appjs, S, { filename: 'app.js' });
const run = code => JSON.parse(vm.runInContext('JSON.stringify(' + code + ')', S));

let failures = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? '  OK   ' : '  ECHEC') + '  ' + name + (ok ? '' : '   -> ' + JSON.stringify(got)));
  if (!ok) failures++;
}

console.log('\n[A] Référentiel d un plan');
check('plan BTS ancien', run('refKey({name:"Plan de formation BTS ELECTROTECHNIQUE 2024-2026"})'), 'bts');
check('plan MELEC ancien, reconnu a son nom', run('refKey({name:"BAC PRO MELEC 2026-2029"})'), 'melec');
check('le champ du plan prime sur le nom', run('refKey({name:"Bac pro", referentiel:"bts"})'), 'bts');
check('valeur inconnue ignoree', run('refKey({name:"BTS", referentiel:"constructor"})'), 'bts');

console.log('\n[B] Référentiel MELEC 2024');
const codes = ep => run('COMPETENCES_MELEC.filter(c=>c.ep==="' + ep + '").map(c=>c.code)');
check('E2', codes('E2'), ['C1', 'C3', 'C10', 'C11']);
check('E31', codes('E31'), ['C2', 'C4', 'C5', 'C6', 'C7', 'C12', 'C13']);
check('E32', codes('E32'), ['C8', 'C9']);
check('9 competences communes', codes('2nde TNE').length, 9);
check('chaque tache est reliee a des competences existantes',
  run('TACHES_MELEC.filter(t=>!(TASK_TO_COMP_MELEC[t.code]||[]).length || TASK_TO_COMP_MELEC[t.code].some(c=>!COMPETENCES_MELEC.some(x=>x.code===c)))'), []);

console.log('\n' + (failures ? failures + ' verification(s) en echec' : 'Toutes les verifications passent'));
process.exit(failures ? 1 : 0);
