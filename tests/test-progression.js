/* Vérifie la progression pédagogique (progression.js) : séquences tirées du plan,
   compétences prévues, statut, niveau précédent, droits de lecture et d'écriture. */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const { buildSandbox } = require('./harness.js');

const PROJ = process.argv[2] || path.join(__dirname, '..');
const appjs = fs.readFileSync(path.join(PROJ, 'app.js'), 'utf8').replace(/\r?\nboot\(\);\r?\n?$/, '\n');
const S = buildSandbox();
vm.createContext(S);
vm.runInContext(fs.readFileSync(path.join(PROJ, 'seed.js'), 'utf8'), S, { filename: 'seed.js' });
vm.runInContext(fs.readFileSync(path.join(PROJ, 'progression.js'), 'utf8'), S, { filename: 'progression.js' });
vm.runInContext(appjs, S, { filename: 'app.js' });
const run = code => JSON.parse(vm.runInContext('JSON.stringify(' + code + ')', S));
const exec = code => vm.runInContext(code, S);

let failures = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? '  OK   ' : '  ECHEC') + '  ' + name + (ok ? '' : '   -> ' + JSON.stringify(got)));
  if (!ok) failures++;
}

/* Un petit plan MELEC : une année, 8 semaines. */
exec(`
  var P = normalizePlan({ name: "BAC PRO MELEC essai", referentiel: "melec", teachers: [],
    years: [{ label: "Première", semesters: ["S1","S2"], weeks: [36,37,38,39,40,41,42,43].map(w => ({ week: String(w), semester: 1 })),
      bands: [{ id: "b-pfmp", text: "PFMP N°1", start: 4, end: 5 }, { id: "b-vac", text: "VACANCES", start: 6, end: 6 }],
      rows: [
        { id: "r-per", label: "PERIODE D'APPRENTISSAGE", activities: [{ id: "per1", text: "INTEGRATION", start: 0, end: 7, color: "#0abeba" }] },
        { id: "r-seq", label: "Séquence", activities: [{ id: "s1", text: "SEQUENCE 1", start: 0, end: 1 }] },
        { id: "r-th", label: "Thématiques - Domaines", activities: [
            { id: "ch2", text: "Chantier 2 - Chaîne de puissance", start: 2, end: 3 },
            { id: "ch1", text: "Chantier 1 - Perceuse", start: 0, end: 1 },
            { id: "ch3", text: "Chantier 3 - TGBT", start: 7, end: 7 }] },
        { id: "r-comp", label: "Compétences MELEC", activities: [
            { id: "k1", text: "C1-C3-C10-C11 (E2)", start: 0, end: 0 },
            { id: "k2", text: "C2-C4-C12 (E31)", start: 1, end: 1 },
            { id: "k3", text: "Positionnement", comps: ["C5", "C13"], start: 2, end: 3 }] },
        { id: "r-bil", label: "Bilans", activities: [{ id: "bi1", text: "BI n°1", start: 3, end: 3 }] }
      ] }] });
  DB = { order: ["x"], plans: { x: P }, meta: { x: { canEdit: true, level: 3, shared: false } }, currentId: "x", library: [] };
  plan = P; me = { id: "u", email: "u@x", role: "prof" }; activeYear = 0;
`);

console.log('\n[A] Séquences tirées du plan');
check('ligne de référence trouvée seule : Thématiques', run('progLigneRef(P,0).id'), 'r-th');
check('séquences dans l ordre des semaines', run('progSequences(P,0).map(a=>a.id)'), ['ch1', 'ch2', 'ch3']);
check('compétences prévues : codes écrits dans les cases', run('progPrevues(P,0,progSequences(P,0)[0])'), ['C1', 'C2', 'C3', 'C4', 'C10', 'C11', 'C12']);
check('compétences prévues : codes choisis dans le référentiel', run('progPrevues(P,0,progSequences(P,0)[1])'), ['C5', 'C13']);
check('C1 n est pas lu dans C10, C11 ou C12', run('progPrevues(Object.assign({},P,{years:[Object.assign({},P.years[0],{rows:[{id:"a",label:"x",activities:[{id:"z",text:"C10-C12",start:0,end:0}]}]})]}),0,{start:0,end:0})'), ['C10', 'C12']);
check('aucune compétence prévue', run('progPrevues(P,0,progSequences(P,0)[2])'), []);
check('fil : période, séquences, jalons (sans les vacances)', run('progFil(P,0).map(e=>e.type+":"+e.a.id)'),
  ['periode:per1', 'seq:ch1', 'seq:ch2', 'jalon:bi1', 'jalon:b-pfmp', 'seq:ch3']);
check('contexte : les autres lignes sur les mêmes semaines', run('progContexte(P,0,progSequences(P,0)[0]).map(c=>c.label)'),
  ["PERIODE D'APPRENTISSAGE", 'Séquence', 'Compétences MELEC']);
exec('P.progression = { lignes: { 0: "r-seq" }, items: {} }');
check('ligne de référence choisie à la main', run('progSequences(P,0).map(a=>a.id)'), ['s1']);
exec('P.progression = { lignes: { 0: "ligne-supprimee" }, items: {} }');
check('ligne choisie puis supprimée du plan : retour au choix automatique', run('progLigneRef(P,0).id'), 'r-th');
exec('delete P.progression');

console.log('\n[B] Saisie, statut, niveau précédent');
check('rien de saisi : à remplir', run('progStatut(progItem(P,"ch1"))'), 'vide');
check('lire la progression ne crée rien dans le plan', run('"progression" in P'), false);
exec('progScnNouveau("ch1")');
check('un scénario vide : en cours', run('progStatut(progItem(P,"ch1"))'), 'encours');
exec('["C1","C2","C3","C4","C10","C11","C12"].forEach(c => progFixerNiveau("ch1", c, 2))');
exec('progScnMaj("ch1", 0, sc => { sc.titre = "Dépannage barrière"; })');
check('un scénario renseigné : complète', run('progStatut(progItem(P,"ch1"))'), 'complete');
check('bilan de l année', run('progBilan(P,0)'), { total: 3, completes: 1 });
check('le plan est marqué à enregistrer', run('dirty.has("x")'), true);
exec('progFixerNiveau("ch2", "C1", 3)');
check('niveau précédent : celui de la séquence d avant', run('progPrecedent(P,0,progSequences(P,0)[1],"C1")'), 2);
check('... pas de précédent pour la première séquence', run('progPrecedent(P,0,progSequences(P,0)[0],"C1")'), 0);
check('... le plus récent pour la troisième', run('progPrecedent(P,0,progSequences(P,0)[2],"C1")'), 3);
check('une compétence notée sans être prévue reste affichée', run('progCompsDe(P,0,progSequences(P,0)[1])'), ['C1', 'C5', 'C13']);
exec('progFixerNiveau("ch2", "C1", 0)');
check('effacer le dernier niveau retire la fiche vide', run('"ch2" in P.progression.items'), false);
exec('progEcrire("ch1", it => { it.objectif = "   "; })');
check('un champ vidé n est pas gardé', run('"objectif" in P.progression.items.ch1'), false);

console.log('\n[C] Droits');
check('équipe du plan : la progression est visible et modifiable', run('[progVisible(), progModifiable()]'), [true, true]);
exec('DB.meta.x = { canEdit: false, level: 0, shared: true }');
check('lecteur du plan : visible, non modifiable', run('[progVisible(), progModifiable()]'), [true, false]);
check('... et rien ne s écrit', run('[progFixerNiveau("ch1","C1",4), P.progression.items.ch1.niveaux.C1]'), [false, 2]);
exec('DB.meta.x = { canEdit: false, level: 0, shared: false }');
check('plan publié, compte sans rôle : pas de progression', run('progVisible()'), false);
exec('progVue = "prog"; progApresRender()');
check('... et la vue revient au plan', run('progVue'), 'plan');

console.log('\n[D] Import de TP CPRO (.scpro)');
exec('DB.meta.x = { canEdit: true, level: 3, shared: false }');   // on redonne les droits d edition
check('code compétence : 3e lettre -> numéro', [run('progScproComp("AAAD")'), run('progScproComp("AAKC")'), run('progScproComp("AADC")'), run('progScproComp("AAMB")')], ['C1', 'C11', 'C4', 'C13']);
check('code compétence hors plage ou tâche : ignoré', [run('progScproComp("AAZB")'), run('progScproComp("ZZAA")')], [null, null]);
check('code tâche : ZZ[acte][n] -> "T a-n"', [run('progScproTache("ZZAA")'), run('progScproTache("ZZBF")'), run('progScproTache("ZZEB")')], ['T 1-1', 'T 2-6', 'T 5-2']);
check('tâche inexistante au référentiel : ignorée', run('progScproTache("ZZAF")'), null);
check('HTML nettoyé en texte', run('progStripHtml("<p>Pince</p><p>Tournevis</p>")'), 'Pince\nTournevis');
exec(`
  var SC = { titre:"TP essai", problematique:"<p>Préparer le chantier.</p>", description:"<p>Mise.</p>",
    materielsinuse:"<p>Pince</p><p>Tournevis</p>", liensassocies:"", ressources:"",
    competences:{ taches:["ZZBF","ZZAA","ZZZZ"], competences:{ liste:["AAKC","AAAA","AAAB","ZZZZ"],
      AAAA:["analyse OK"], AAAB:["trajet OK"], AAKC:["dossier complet"] } } };
  var TP = progScproToTP(SC, "TP essai.scpro");
`);
check('TP : compétences traduites et triées', run('TP.comps'), ['C1', 'C11']);
check('TP : critères regroupés par compétence', run('TP.criteres'), { C1: ['analyse OK', 'trajet OK'], C11: ['dossier complet'] });
check('TP : tâches traduites et triées', run('TP.taches'), ['T 1-1', 'T 2-6']);
check('TP : problématique et matériel en texte', [run('TP.pb'), run('TP.mat')], ['Préparer le chantier.', 'Pince\nTournevis']);
check('TP : mise en situation et ressources lues', [run('TP.mise'), run('"ress" in TP')], ['Mise.', true]);
exec('progAttacherTP("ch3", TP)');   // ch3 n a aucune compétence prévue au plan
check('rattaché : le TP est sous la séquence', run('(P.progression.items.ch3.tps||[]).length'), 1);
check('rattaché : compétences ajoutées au tableau', run('P.progression.items.ch3.plus'), ['C1', 'C11']);
check('rattaché : objectif vide pré-rempli par la problématique', run('P.progression.items.ch3.objectif'), 'Préparer le chantier.');
check('rattaché : compétences visibles dans la séquence', run('progCompsDe(P,0,progSequences(P,0)[2])'), ['C1', 'C11']);
exec('progAttacherTP("ch3", progScproToTP(SC, "TP essai.scpro"))');  // même fichier -> pas de doublon
check('ré-import du même fichier : pas de doublon', run('P.progression.items.ch3.tps.length'), 1);
exec(`
  var SC2 = { titre:"TP2", problematique:"", connaissancesassociees:"<p>Loi d'Ohm</p><p>Schéma unifilaire</p>",
    competences:{ domainechoice:["D"], secteurs:[3], taches:[], competences:{ liste:["AABB"], AABB:[] } } };
  var TP2 = progScproToTP(SC2, "tp2.scpro");
`);
check('TP : secteur lu depuis domainechoice (D = Bâtiments)', [run('TP2.secteurs'), run('PROG_SECTEURS[TP2.secteurs[0]][0]')], [['D'], 'Bâtiments']);
check('TP : connaissances (savoirs) en texte', run('TP2.savoirs'), "Loi d'Ohm\nSchéma unifilaire");
check('TP : secteur déduit des numéros si pas de lettres', run('progScproToTP({competences:{domainechoice:[],secteurs:[2,4],competences:{liste:[]}}}, "z").secteurs'), ['C', 'E']);
exec('progAttacherTP("ch2", TP2)');
check('rattaché : « Savoirs nouveaux » vide pré-rempli par les connaissances', run('P.progression.items.ch2.savoirs'), "Loi d'Ohm\nSchéma unifilaire");

console.log('\n[E] Scénarios éditables (créés dans l\'appli)');
exec('delete P.progression');
check('rubrique multi-lignes : « \\n » et « · » séparent', run('progLignes("Pince\\nTournevis · Maillet")'), ['Pince', 'Tournevis', 'Maillet']);
exec('progScnNouveau("ch1")');
check('créer : un scénario ajouté à la séquence', run('P.progression.items.ch1.tps.length'), 1);
check('créer : scénario marqué « créé » (src scn_…)', run('/^scn_/.test(P.progression.items.ch1.tps[0].src)'), true);
check('créer : statut « en cours » (scénario sans tous les niveaux)', run('progStatut(progItem(P,"ch1"), progPrevues(P,0,progSequences(P,0)[0]))'), 'encours');
exec('progScnMaj("ch1", 0, sc => { sc.titre = "Maintenance barrière"; sc.secteurs = ["D"]; sc.comps = ["C8","C9"]; })');
check('éditer : titre et secteur enregistrés', run('[P.progression.items.ch1.tps[0].titre, P.progression.items.ch1.tps[0].secteurs]'), ['Maintenance barrière', ['D']]);
check('liaison : compétences du scénario visibles dans la séquence', run('progCompsDe(P,0,progSequences(P,0)[0]).indexOf("C8") >= 0'), true);
exec('delete P.progression');

console.log('\n[F] Export .scpro (aller-retour dans l\'appli)');
exec(`var scX = { titre:"Export test", secteurs:["D"], mise:"Contexte.", pb:"Mission 1\\nMission 2",
  mat:"Multimètre", liens:"", ress:"Atelier", savoirs:"Loi d'Ohm",
  comps:["C8","C9"], criteres:{ C8:["Diag OK"] }, taches:["T 4-2"] };
  var jX = progScnVersScpro(scX); var tpX = progScproToTP(jX, "export");`);
check('export : compétences -> AA?A', run('jX.competences.competences.liste'), ['AAHA', 'AAIA']);
check('export : tâche "T 4-2" -> ZZDB', run('jX.competences.taches'), ['ZZDB']);
check('export : secteurs -> domainechoice', run('jX.competences.domainechoice'), ['D']);
check('aller-retour : compétences', run('tpX.comps'), ['C8', 'C9']);
check('aller-retour : critères', run('tpX.criteres'), { C8: ['Diag OK'] });
check('aller-retour : tâches', run('tpX.taches'), ['T 4-2']);
check('aller-retour : secteurs', run('tpX.secteurs'), ['D']);
check('aller-retour : textes conservés', run('[tpX.titre, tpX.pb, tpX.mat, tpX.savoirs]'), ['Export test', 'Mission 1\nMission 2', 'Multimètre', "Loi d'Ohm"]);

console.log('\n[G] Illustration du scénario (écran + page de garde)');
exec(`var scI = { titre:"TP barrière", secteurs:["D"], mise:"Contexte.", pb:"Mission", mat:"", liens:"", ress:"", savoirs:"",
  comps:["C8"], criteres:{}, taches:[], image:"data:image/jpeg;base64,/9j/abcDEF123+/=" };
  var bI = progSujetBlocs(scI); var coverI = bI.blocs.find(x => x.t === "cover");
  var docxAvec = progBlocsDocx(bI.blocs, null, { bytes:[1,2,3], w:400, h:300 });
  var docxSans = progBlocsDocx(bI.blocs, null, null);`);
check('image valide : reprise sur la page de garde (bloc cover)', run('coverI.illus'), "data:image/jpeg;base64,/9j/abcDEF123+/=");
check('Word : illustration embarquée (rId2 + dessin)', run('/r:embed="rId2"/.test(docxAvec) && /name="illustration"/.test(docxAvec)'), true);
check('Word : sans image, pas de rId2', run('/rId2/.test(docxSans)'), false);
check('image ignorée si data URL invalide', run('progSujetBlocs(Object.assign({}, scI, { image:"http://x/y.png" })).blocs.find(x=>x.t==="cover").illus'), "");

console.log('\n[H] Extrait du plan sur les semaines de la séquence');
check('extrait : 2 semaines pour une séquence sur S0–S1', run('progExtraitPlan(P,0,progSequences(P,0)[0]).weeks.length'), 2);
check('extrait : des lignes du plan (hors ligne des séquences) apparaissent', run('progExtraitPlan(P,0,progSequences(P,0)[0]).rows.length >= 1'), true);
check('extrait : la ligne des séquences elle-même est exclue', run('progExtraitPlan(P,0,progSequences(P,0)[0]).rows.every(r => r.label !== "Thématiques - Domaines")'), true);

console.log('\n' + (failures ? failures + ' verification(s) en echec' : 'Toutes les verifications passent'));
process.exit(failures ? 1 : 0);
