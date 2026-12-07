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

console.log('\n' + (failures ? failures + ' verification(s) en echec' : 'Toutes les verifications passent'));
process.exit(failures ? 1 : 0);
