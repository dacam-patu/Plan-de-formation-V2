/* Vérifie la lecture d'une liste de professeurs (saisie ou fichier .csv) :
   une ligne = une personne, même quand la ligne a plusieurs colonnes. */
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
const parse = txt => JSON.parse(vm.runInContext('JSON.stringify(parseTeacherLines(' + JSON.stringify(txt) + '))', S));

let failures = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? '  OK   ' : '  ECHEC') + '  ' + name + (ok ? '' : '   -> ' + JSON.stringify(got)));
  if (!ok) failures++;
}

console.log('\n[A] Fichier de tableur : NOM;PRENOM;e-mail');
check('une ligne = une personne, e-mail ignore',
  parse('ATTIAVE;JOSEPH;Joseph-Laval-Me.Attiave@ac-reunion.fr\r\nBOYER;WILLY GERARD;Willy-Gerard.Boyer@ac-reunion.fr\r\nCAMALON;DAVID;david.camalon@ac-reunion.fr\r\n'),
  ['ATTIAVE Joseph', 'BOYER Willy Gerard', 'CAMALON David']);
check('ligne de titres ignoree', parse('Nom;Prénom;E-mail\nVIDOT;LAURENT;l.vidot@ac-reunion.fr'), ['VIDOT Laurent']);
check('prenom compose et accentue', parse('DE LA TOUR;JEAN-PIERRE\nHOARAU;ÉLODIE'), ['DE LA TOUR Jean-Pierre', 'HOARAU Élodie']);
check('prenom deja en minuscules laisse tel quel', parse('Payet;Marie-Anne'), ['Payet Marie-Anne']);
check('separateur virgule ou tabulation, guillemets d Excel', parse('"GABRIEL","PHILIPPE","p.gabriel@ac-reunion.fr"\nPAINIAYE\tMEHDI'), ['GABRIEL Philippe', 'PAINIAYE Mehdi']);
check('marque d encodage (BOM) en tete de fichier', parse('﻿MOULTANIN;DAVID HENRI;dm@ac-reunion.fr'), ['MOULTANIN David Henri']);

console.log('\n[B] Saisie simple, un nom par ligne');
check('noms simples inchanges', parse('M. Dupont\nMme Martin\n\n  M. Bernard  '), ['M. Dupont', 'Mme Martin', 'M. Bernard']);
check('doublons retires, casse indifferente', parse('M. Dupont\nm. dupont\nMme Martin'), ['M. Dupont', 'Mme Martin']);
check('lignes vides ou reduites a un e-mail ignorees', parse('\n;;\nseul@exemple.fr\n'), []);

console.log('\n[C] Le fichier fourni (docs/liste de prof.csv)');
const f = path.join(PROJ, 'docs', 'liste de prof.csv');
if (fs.existsSync(f)) {
  check('7 lignes -> 7 professeurs', parse(fs.readFileSync(f, 'utf8')),
    ['ATTIAVE Joseph', 'BOYER Willy Gerard', 'CAMALON David', 'GABRIEL Philippe', 'MOULTANIN David Henri', 'PAINIAYE Mehdi', 'VIDOT Laurent']);
} else console.log('  (fichier absent : verification sautee)');

console.log('\n[D] Adresses e-mail a inviter');
const emails = txt => JSON.parse(vm.runInContext('JSON.stringify(extractEmails(' + JSON.stringify(txt) + '))', S));
check('reperees dans un fichier NOM;PRENOM;e-mail',
  emails('ATTIAVE;JOSEPH;Joseph-Laval-Me.Attiave@ac-reunion.fr\r\nBOYER;WILLY GERARD;Willy-Gerard.Boyer@ac-reunion.fr\r\n'),
  ['joseph-laval-me.attiave@ac-reunion.fr', 'willy-gerard.boyer@ac-reunion.fr']);
check('une par ligne, separees par des virgules, ou « Nom <adresse> »',
  emails('a@ex.fr\nb@ex.fr, c@ex.fr ; Jean Dupont <d@ex.fr>\n"e@ex.fr"'), ['a@ex.fr', 'b@ex.fr', 'c@ex.fr', 'd@ex.fr', 'e@ex.fr']);
check('doublons retires, casse indifferente, point final ecarte', emails('A@ex.fr a@ex.fr\nEcrivez a b@ex.fr.'), ['a@ex.fr', 'b@ex.fr']);
check('texte sans adresse', emails('Nom;Prenom\nDUPONT;Jean'), []);
if (fs.existsSync(f)) check('le fichier fourni contient 7 adresses', emails(fs.readFileSync(f, 'utf8')).length, 7);

console.log('\n[E] L adresse e-mail est gardee avec le professeur');
const run = code => JSON.parse(vm.runInContext('JSON.stringify(' + code + ')', S));
check('nom et adresse lus ensemble',
  run('parseTeachers("ATTIAVE;JOSEPH;Joseph.Attiave@ac-reunion.fr\\nM. Dupont")'),
  [{ name: 'ATTIAVE Joseph', email: 'joseph.attiave@ac-reunion.fr' }, { name: 'M. Dupont', email: '' }]);
vm.runInContext("me={id:'u1',role:'admin'}; DB={order:['p'],plans:{},meta:{p:{canEdit:true}},currentId:'p',library:[]}; plan=normalizePlan({years:[],teachers:[{name:'ATTIAVE Joseph'},{name:'VIDOT Laurent',email:'ancien@ac-reunion.fr'}]}); DB.plans.p=plan;", S);
check('reimport : aucune personne en double, adresse manquante completee',
  run('addTeachersFromText("ATTIAVE;JOSEPH;joseph.attiave@ac-reunion.fr\\nVIDOT;LAURENT;nouveau@ac-reunion.fr\\nBOYER;WILLY;willy.boyer@ac-reunion.fr")'),
  { added: 1, updated: 1 });
check('liste finale : 3 professeurs, une adresse deja saisie n est pas ecrasee',
  run('plan.teachers.map(t=>t.name+" | "+(t.email||""))'),
  ['ATTIAVE Joseph | joseph.attiave@ac-reunion.fr', 'VIDOT Laurent | ancien@ac-reunion.fr', 'BOYER Willy | willy.boyer@ac-reunion.fr']);
check('l adresse survit a un enregistrement / rechargement du plan',
  run('normalizePlan(JSON.parse(JSON.stringify(plan))).teachers.map(t=>t.email)'),
  ['joseph.attiave@ac-reunion.fr', 'ancien@ac-reunion.fr', 'willy.boyer@ac-reunion.fr']);

console.log('\n' + (failures ? failures + ' verification(s) en echec' : 'Toutes les verifications passent'));
process.exit(failures ? 1 : 0);
