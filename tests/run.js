/* Lance toutes les vérifications :  node tests/run.js
   Aucun navigateur, aucun réseau, aucune dépendance : app.js est exécuté dans
   un contexte Node avec un DOM minimal et un faux serveur (tests/harness.js).
   L'API elle-même a ses propres vérifications :  cd server && npm test */
const { execFileSync } = require('child_process');
const path = require('path');
const files = ['test-enregistrement.js', 'test-semaines.js', 'test-vacances.js', 'test-dates.js', 'test-deplacement.js', 'test-profs.js', 'test-droits.js', 'test-referentiel.js', 'test-taille-texte.js', 'test-progression.js'];
let ko = 0;
for (const f of files) {
  console.log('\n=== ' + f + ' ===');
  try { execFileSync(process.execPath, [path.join(__dirname, f)], { stdio: 'inherit' }); }
  catch (e) { ko++; }
}
console.log('\n' + (ko ? ko + ' fichier(s) de test en echec' : 'Tout est vert.'));
process.exit(ko ? 1 : 0);
