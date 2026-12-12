/* Vérifie la taille du texte d'une case : réduite seulement si un mot ne tient pas. */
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
/* chaque lettre vaut 0,5 px pour une police de 1 px */
const t = (texte, taille, dispo) => vm.runInContext(`tailleAdaptee(${JSON.stringify(texte)}, ${taille}, ${dispo}, m=>m.length*0.5)`, S);

let failures = 0;
function check(name, got, want) {
  const ok = got === want;
  console.log((ok ? '  OK   ' : '  ECHEC') + '  ' + name + (ok ? '' : '   -> ' + got));
  if (!ok) failures++;
}

console.log('\n[A] Taille du texte d une case');
check('le mot tient : taille normale', t('BÂTIMENTS', 20, 90), 20);
check('case trop etroite : taille reduite', t('BÂTIMENTS', 20, 63), 14);
check('case elargie : la taille normale revient', t('BÂTIMENTS', 20, 200), 20);
check('un long texte de mots courts n est pas reduit', t('un deux trois quatre cinq six sept', 16, 60), 16);
check('la coupure apres un tiret est permise', t('A5-Communication', 16, 104), 16);
check('jamais sous le minimum lisible', t('INFRASTRUCTURES', 20, 20), 9);
check('une petite taille choisie n est pas augmentee', t('INFRASTRUCTURES', 8, 20), 8);
check('case vide', t('', 16, 10), 16);

console.log('\n' + (failures ? failures + ' verification(s) en echec' : 'Toutes les verifications passent'));
process.exit(failures ? 1 : 0);
