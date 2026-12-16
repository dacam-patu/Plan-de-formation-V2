/* =========================================================================
   PROGRESSION PÉDAGOGIQUE — document de travail de l'équipe
   -------------------------------------------------------------------------
   Le plan de formation reste le document de communication (élèves, parents,
   institution, entreprises) : rien de ce fichier ne s'y affiche. La vue
   « Progression » répond, séquence par séquence, à : dans quel ordre de
   difficulté, jusqu'à quel niveau, évalué comment ?

   Données : plan.progression = {
     lignes : { [n° d'année] : id de la ligne du plan qui porte les séquences },
     items  : { [id de l'activité] : { objectif, savoirs, evalDiag, evalForm,
                evalSom, remediation, ajustements,
                niveaux : { [code compétence] : 1..4 }, plus : [codes ajoutés],
                tps : [ TP importés d'un fichier .scpro de CPRO ] } } }
   Une séquence = une activité de la ligne de référence : la progression suit
   donc toute seule le plan (déplacement, renommage, suppression).

   Qui la voit : l'équipe du plan (créateur, admin, ou compte qui y a un rôle).
   Le serveur ne l'envoie pas aux autres comptes (server/droits.js).
   Ce fichier est chargé avant app.js : il ne fait que déclarer.
   ========================================================================= */
let progVue = "plan";            // "plan" | "prog"
let progOnglet = "seq";          // "seq" | "synth"
let progImpr = false;            // true le temps de l'impression (force l'affichage lecture seule)
const progOuvertes = new Set();  // séquences dépliées (id d'activité)

/* Échelle proposée ; les chiffres sont toujours affichés, la couleur ne fait que les souligner. */
const PROG_NIVEAUX = [
  { n: 1, nom: "Découverte", aide: "observe, ou réalise avec un guidage complet" },
  { n: 2, nom: "Avec aide", aide: "réalise avec une aide ponctuelle (professeur, pair, fiche)" },
  { n: 3, nom: "En autonomie", aide: "réalise seul dans une situation déjà rencontrée" },
  { n: 4, nom: "Maîtrise", aide: "réalise seul dans une situation nouvelle et justifie ses choix" }
];
const PROG_CHAMPS = [
  ["objectif", "Objectif de la séquence", "Ce que les élèves sauront faire à la fin, dit avec leurs mots"],
  ["savoirs", "Savoirs nouveaux", "Ce qui est introduit ici et pas avant"],
  ["evalDiag", "Évaluation diagnostique", "Où en sont-ils avant de commencer ?"],
  ["evalForm", "Évaluation formative", "Comment vérifier en cours de route ?"],
  ["evalSom", "Évaluation sommative", "Comment valider à la fin ?"],
  ["remediation", "Remédiation / approfondissement", "Pour les élèves en difficulté, et pour ceux en avance"],
  ["ajustements", "Ajustements après bilan", "Ce qu'on change pour la suite"]
];
/* Secteurs d'activité du référentiel (Annexe II) ; CPRO les code A..F (champ domainechoice),
   ou en nombres 0..5 (champ secteurs, même ordre). [libellé court, libellé complet] */
const PROG_SECTEUR_LETTRES = "ABCDEF";
const PROG_SECTEURS = {
  A: ["Réseaux", "Secteur des réseaux"],
  B: ["Infrastructures", "Secteur des infrastructures"],
  C: ["Quartiers", "Secteur des quartiers, des zones d'activités"],
  D: ["Bâtiments", "Secteur des bâtiments (résidentiels, tertiaires et industriels)"],
  E: ["Industrie", "Secteur de l'industrie"],
  F: ["Systèmes énergétiques", "Secteur des systèmes énergétiques autonomes et embarqués"]
};

/* Pièces jointes d'un scénario : 30 Mo au total par scénario. Les octets sont
   rangés par le serveur (hors du bloc JSON du plan) ; le scénario ne garde que
   { id, nom, type, taille }. */
const PROG_FICHIER_MAX = 30 * 1024 * 1024;
function progOctets(n){ n = +n || 0;
  if(n < 1024) return n + " o";
  if(n < 1048576) return (n / 1024).toFixed(0) + " Ko";
  return (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + " Mo"; }
function progFichiersTotal(sc){ return (((sc && sc.fichiers) || [])).reduce((s, f) => s + (+f.taille || 0), 0); }
function progFichierUrl(fid){ return "api/plans/" + encodeURIComponent(DB.currentId) + "/fichiers/" + encodeURIComponent(fid); }

/* ---------- Droits ---------- */
function progVisible(id){
  id = id || (DB && DB.currentId);
  const m = DB && DB.meta && DB.meta[id];
  return !!(DB && DB.plans[id] && m && (m.canEdit || m.shared));
}
function progModifiable(){ return !!plan && canEditCurrent(); }
/* Droits fins dans la progression (reflètent droits.js côté serveur) :
   - une séquence (champs communs, niveaux) se modifie par un prof DÉSIGNÉ dessus,
     ou par un éditeur/responsable (niveau >= 2) ;
   - un scénario appartient à son auteur (sc.auteur) ; sans auteur (ancien), il suit
     le droit de la séquence. */
function progMonEmail(){ return String((typeof me !== "undefined" && me && me.email) || "").toLowerCase(); }
function progMesIds(){ const mail = progMonEmail();
  return (plan && plan.teachers || []).filter(t => t && String(t.email || "").toLowerCase() === mail && t.id).map(t => t.id); }
function progPeutSeq(a){ if(!progModifiable()) return false;
  if(typeof curLevel === "function" && curLevel() >= 2) return true;
  const ids = progMesIds(); return !!a && (a.teachers || []).some(id => ids.includes(id)); }
function progScnEditable(sc, a){ if(!progModifiable()) return false;
  const au = String((sc && sc.auteur) || "").toLowerCase();
  return au ? au === progMonEmail() : progPeutSeq(a); }
function progAuteurNom(sc){ const au = String((sc && sc.auteur) || "").toLowerCase(); if(!au) return "";
  const t = (plan && plan.teachers || []).find(x => x && String(x.email || "").toLowerCase() === au);
  return (t && t.name) || au; }

/* ---------- Lecture du plan (fonctions sans effet de bord) ---------- */
function progLigneRef(p, yi){
  const y = p.years[yi]; if(!y) return null;
  const choisie = ((p.progression || {}).lignes || {})[yi];
  const parId = choisie && y.rows.find(r => r.id === choisie);
  if(parId) return parId;
  const avec = y.rows.filter(r => r.activities.length);
  for(const re of [/th[ée]matique|chantier/i, /s[ée]quence/i, /projet|syst[èe]me/i]){
    const r = avec.find(x => re.test(x.label || "") && x.activities.length >= 2);
    if(r) return r;
  }
  const autres = avec.filter(r => !/p[ée]riode|rep[èe]re|bilan/i.test(r.label || ""));
  return autres.sort((a, b) => b.activities.length - a.activities.length)[0] || null;
}
function progSequences(p, yi){
  const r = progLigneRef(p, yi);
  return r ? r.activities.slice().sort((a, b) => a.start - b.start || a.end - b.end) : [];
}
const progReCodes = {};
function progRegexCodes(p){
  const k = refKey(p);
  if(!progReCodes[k]){
    const codes = refOf(p).comps.map(c => c.code).sort((a, b) => b.length - a.length)
      .map(c => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*"));
    progReCodes[k] = new RegExp("(?<![A-Za-z0-9])(" + codes.join("|") + ")(?![0-9])", "g");
  }
  return progReCodes[k];
}
/* Compétences que le plan prévoit sur les semaines d'une séquence : codes choisis dans
   le référentiel ou écrits dans le texte des cases qui chevauchent ces semaines. */
function progPrevues(p, yi, a){
  const y = p.years[yi], ref = refOf(p).comps.map(c => c.code), connus = new Set(ref), trouves = new Set();
  const re = progRegexCodes(p);
  y.rows.forEach(r => r.activities.forEach(b => {
    if(b.end < a.start || b.start > a.end) return;
    (b.comps || []).forEach(c => { if(connus.has(c)) trouves.add(c); });
    const t = String(b.text || ""); let m; re.lastIndex = 0;
    while((m = re.exec(t))) trouves.add(m[1].replace(/\s+/g, ""));
  }));
  return ref.filter(c => trouves.has(c));
}
function progItem(p, id){ return ((p.progression || {}).items || {})[id] || {}; }
/* Compétences affichées pour une séquence : prévues au plan, ajoutées à la main, ou déjà notées. */
function progCompsDe(p, yi, a){
  const it = progItem(p, a.id), vues = new Set(progPrevues(p, yi, a));
  (it.plus || []).forEach(c => vues.add(c));
  (it.tps || []).forEach(tp => (tp.comps || []).forEach(c => vues.add(c)));
  Object.keys(it.niveaux || {}).forEach(c => vues.add(c));
  return refOf(p).comps.map(c => c.code).filter(c => vues.has(c));
}
/* "vide" | "encours" | "complete" : complète = au moins un scénario et un niveau pour
   chaque compétence prévue au plan. */
function progStatut(it){
  const scn = (it.tps || []);
  if(!scn.length) return "vide";
  const rempli = scn.some(s => String(s.titre || "").trim() || (s.comps || []).length || String(s.mise || "").trim() || String(s.pb || "").trim());
  return rempli ? "complete" : "encours";
}
/* Dernier niveau donné à cette compétence avant la séquence `a` (années précédentes comprises). */
function progPrecedent(p, yi, a, code){
  let dernier = 0;
  for(let y = 0; y <= yi; y++){
    for(const s of progSequences(p, y)){
      if(y === yi && (s === a || s.start >= a.start)) continue;
      const n = (progItem(p, s.id).niveaux || {})[code];
      if(n) dernier = n;
    }
  }
  return dernier;
}
/* Fil de l'année : bandeaux de période, séquences et jalons (stages, bilans…) dans l'ordre. */
function progFil(p, yi){
  const y = p.years[yi], ref = progLigneRef(p, yi), fil = [];
  progSequences(p, yi).forEach(a => fil.push({ type: "seq", a, start: a.start, ordre: 0 }));
  (y.bands || []).forEach(b => { if(!/vacances/i.test(b.text || "")) fil.push({ type: "jalon", a: b, start: b.start, ordre: 1 }); });
  y.rows.forEach(r => { if(r !== ref && /bilan/i.test(r.label || "")) r.activities.forEach(a => fil.push({ type: "jalon", a, start: a.start, ordre: 1 })); });
  fil.sort((u, v) => u.start - v.start || u.ordre - v.ordre);
  const lp = y.rows.find(r => r !== ref && /p[ée]riode/i.test(r.label || "") && r.activities.length);
  if(!lp) return fil;
  const sortie = []; let courante = null;
  fil.forEach(e => {
    const per = lp.activities.find(x => x.start <= e.start && e.start <= x.end);
    if(per && per !== courante){ courante = per; sortie.push({ type: "periode", a: per, couleur: per.color || lp.color, start: per.start }); }
    sortie.push(e);
  });
  return sortie;
}
/* Ce que les autres lignes du plan prévoient sur les semaines d'une séquence. */
function progContexte(p, yi, a){
  const y = p.years[yi], ref = progLigneRef(p, yi), out = [];
  y.rows.forEach(r => {
    if(r === ref) return;
    const t = r.activities.filter(b => !(b.end < a.start || b.start > a.end)).sort((u, v) => u.start - v.start)
      .map(b => String(b.text || "").replace(/\s*\n\s*/g, " · ").trim()).filter(Boolean);
    if(t.length) out.push({ label: r.label, textes: [...new Set(t)] });
  });
  return out;
}
function progBilan(p, yi){
  const seqs = progSequences(p, yi);
  const completes = seqs.filter(a => progStatut(progItem(p, a.id)) === "complete").length;
  return { total: seqs.length, completes };
}

/* ---------- Écriture ---------- */
function progEcrire(id, fn){
  if(!progModifiable()) return false;
  const pr = plan.progression = plan.progression && typeof plan.progression === "object" ? plan.progression : {};
  pr.lignes = pr.lignes || {}; pr.items = pr.items || {};
  const it = pr.items[id] = pr.items[id] || {};
  fn(it);
  PROG_CHAMPS.forEach(c => { if(!String(it[c[0]] || "").trim()) delete it[c[0]]; });
  if(it.niveaux && !Object.keys(it.niveaux).length) delete it.niveaux;
  if(it.plus && !it.plus.length) delete it.plus;
  if(!Object.keys(it).length) delete pr.items[id];
  persistDebounced();
  return true;
}
function progFixerNiveau(id, code, n){
  return progEcrire(id, it => { it.niveaux = it.niveaux || {}; if(n) it.niveaux[code] = n; else delete it.niveaux[code]; });
}

/* ---------- Affichage ---------- */
function progSemaines(y, a){
  const w1 = y.weeks[Math.max(0, a.start)], w2 = y.weeks[Math.min(y.weeks.length - 1, a.end)];
  if(!w1 || !w2) return { sem: "", dates: "" };
  const sem = w1 === w2 ? "S" + w1.week : "S" + w1.week + " → S" + w2.week;
  const f = d => d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  let dates = "";
  if(w1.d && w2.d){ const d1 = new Date(w1.d + "T00:00:00"), d2 = new Date(w2.d + "T00:00:00"); d2.setDate(d2.getDate() + 4); dates = f(d1) + " – " + f(d2); }
  return { sem, dates };
}
const progTitre = a => String(a.text || "").split(/\n+/).map(s => s.trim()).filter(Boolean).join(" · ") || "(sans titre)";
const progTexteAvance = b => b.completes + " / " + b.total + (b.total > 1 ? " séquences complètes" : " séquence complète");
const PROG_ETATS = { vide: "À remplir", encours: "En cours", complete: "Complète" };

function progHtmlBarre(){
  const b = progBilan(plan, activeYear), ref = progLigneRef(plan, activeYear), y = plan.years[activeYear];
  const pct = b.total ? Math.round(100 * b.completes / b.total) : 0;
  const choix = canContent()
    ? `<label class="pg-ref">Séquences prises dans la ligne <select data-pg-ref title="Ligne du plan dont chaque case devient une séquence">${
        y.rows.map(r => `<option value="${esc(r.id)}"${r === ref ? " selected" : ""}>${esc(r.label)}</option>`).join("")}</select></label>`
    : (ref ? `<span class="pg-ref">Séquences : ligne « ${esc(ref.label)} »</span>` : "");
  return `<div class="pg-barre">
    <div class="pg-avance" title="Une séquence est complète quand elle contient au moins un scénario renseigné"><span class="pg-jauge"><i style="width:${pct}%"></i></span><span id="pgAvanceTxt">${progTexteAvance(b)}</span></div>
    <div class="spacer"></div>${choix}
    ${b.total ? `<button data-pg-act="deplier">${progOuvertes.size ? "Tout replier" : "Tout déplier"}</button>` : ""}
    <button data-pg-act="imprimer" title="Imprimer ou enregistrer en PDF">🖨 Imprimer</button>
    <button data-pg-act="pdf" title="Générer un PDF du tableau (A3 paysage)">📄 PDF</button>
    <button data-pg-act="word" title="Générer un document Word du tableau (paysage)">📝 Word</button>
    ${progModifiable() ? "" : `<span class="pg-lecture">🔒 Lecture seule</span>`}
  </div>`;
}

function progHtmlNiveaux(a, comps, it, edit){
  const ref = refOf(plan).comps, prevues = new Set(progPrevues(plan, activeYear, a));
  const lignes = comps.map(code => {
    const c = ref.find(x => x.code === code) || { code, label: "" };
    const n = (it.niveaux || {})[code] || 0, avant = progPrecedent(plan, activeYear, a, code);
    return `<div class="pg-nv${prevues.has(code) ? "" : " ajoutee"}" data-c="${esc(code)}">
      <span class="pg-code" title="${esc(compLabel(code))}">${esc(code)}</span>
      <span class="pg-lib">${esc(c.label)}${c.ep && !/TNE/.test(c.ep) ? ` <i>${esc(c.ep)}</i>` : ""}${avant ? ` <em title="Niveau visé à la séquence précédente où cette compétence est notée">avant : ${avant}</em>` : ""}</span>
      <span class="pg-btns">${PROG_NIVEAUX.map(x => `<button type="button" data-n="${x.n}" class="${n === x.n ? "nv" + x.n + " choisi" : ""}${avant === x.n && n !== x.n ? " avant" : ""}" title="${esc(x.n + " – " + x.nom + " : " + x.aide)}"${edit ? "" : " disabled"} aria-pressed="${n === x.n}">${x.n}</button>`).join("")}</span>
    </div>`;
  }).join("");
  const reste = ref.filter(c => !comps.includes(c.code));
  const actions = edit ? `<div class="pg-nv-actions">
      ${comps.some(code => !(it.niveaux || {})[code] && progPrecedent(plan, activeYear, a, code)) ? `<button type="button" data-pg-act="reprendre" title="Remplit les compétences encore vides avec le niveau visé à la séquence précédente">↺ Reprendre les niveaux précédents</button>` : ""}
      ${reste.length ? `<select data-pg-plus title="Ajouter une compétence que le plan ne prévoit pas ici"><option value="">＋ Ajouter une compétence…</option>${reste.map(c => `<option value="${esc(c.code)}">${esc(c.code + " – " + c.label)}</option>`).join("")}</select>` : ""}
    </div>` : "";
  return `<div class="pg-niveaux"><h4>Niveau attendu en fin de séquence</h4>${
    lignes || `<p class="hint">Le plan ne prévoit aucune compétence sur ces semaines.${edit ? " Ajoutez-en une ci-dessous." : ""}</p>`}${actions}</div>`;
}

/* Extrait du plan sur les semaines de la séquence : une petite grille en couleur
   (lignes du plan × semaines), reprenant les cases et leurs couleurs — pour situer
   la séquence dans le plan sans quitter la Progression. */
function progExtraitPlan(p, yi, a){
  const y = p.years[yi], ref = progLigneRef(p, yi);
  const w1 = Math.max(0, a.start), w2 = Math.min(y.weeks.length - 1, a.end), weeks = [];
  for(let w = w1; w <= w2; w++) weeks.push({ i: w, label: y.weeks[w] ? "S" + y.weeks[w].week : "" });
  const rows = [];
  y.rows.forEach(r => {
    if(r === ref) return;                                   // pas la ligne de la séquence elle-même
    const cells = weeks.map(wk => r.activities.find(x => x.start <= wk.i && wk.i <= x.end) || null);
    if(cells.some(Boolean)) rows.push({ label: r.label, cells });
  });
  return { weeks, rows };
}
function progHtmlExtrait(a){
  const ex = progExtraitPlan(plan, activeYear, a);
  if(!ex.rows.length || !ex.weeks.length) return "";
  const entete = ex.weeks.map(w => `<th>${esc(w.label)}</th>`).join("");
  const corps = ex.rows.map(r => {
    const tds = r.cells.map((b, idx) => {
      if(!b) return `<td></td>`;
      const bg = b.color || "#e2e8f0", premier = idx === 0 || r.cells[idx - 1] !== b;
      return `<td class="pg-ex-c" style="background:${esc(bg)};color:${textOn(bg)}" title="${esc(progTitre(b))}">${premier ? esc(progTitre(b)) : ""}</td>`;
    }).join("");
    return `<tr><th>${esc(r.label)}</th>${tds}</tr>`;
  }).join("");
  return `<details class="pg-extrait" open><summary>Le plan sur ces semaines</summary>
    <div class="pg-ex-cadre"><table class="pg-ex"><thead><tr><th></th>${entete}</tr></thead><tbody>${corps}</tbody></table></div></details>`;
}

function progHtmlCarte(a, y){
  const it = progItem(plan, a.id);
  const st = progStatut(it), s = progSemaines(y, a), ouverte = progOuvertes.has(a.id), edit = progModifiable() && !progImpr;
  const profs = (a.teachers || []).map(id => teacherById(id)).filter(Boolean)
    .map(t => `<span class="pg-prof" style="background:${esc(t.color || "#64748b")}" title="${esc(t.name)}">${esc(teacherInitials(t.name))}</span>`).join("");
  let corps = "";
  if(ouverte){
    corps = `<div class="pg-corps">
      ${progHtmlExtrait(a)}
      <div class="pg-main">${edit ? progHtmlScnEditor(it, a) : progHtmlTP(it, false)}</div></div>`;
  }
  const sous = (it.tps && it.tps[0] && it.tps[0].titre) || "", nb = (it.tps || []).length;
  const scnCell = nb
    ? `<span class="pg-scncol">${(it.tps || []).map((sc, i) => `<span class="pg-scnli ${sc.fait ? "fait" : "todo"}" data-scn-ouvrir="${i}" tabindex="0" role="button" title="${sc.fait ? "Réalisé" : "Pas encore réalisé"} — cliquer pour ouvrir"><span class="pg-scndot" aria-hidden="true"></span>${esc(sc.titre || "(sans titre)")}</span>`).join("")}</span>`
    : `<i class="pg-videcol">—</i>`;
  const niv = Object.values(it.niveaux || {}).reduce((m, v) => Math.max(m, v || 0), 0);
  const nivCell = niv ? `<span class="pg-nvpill nv${niv}" title="Niveau visé le plus haut : ${niv} – ${PROG_NIVEAUX[niv - 1].nom}">${niv}</span>` : `<i class="pg-videcol">—</i>`;
  const codes = progCompsDe(plan, activeYear, a);
  const compsCell = codes.length
    ? codes.map(c => `<span class="pg-codechip" title="${esc(compLabel(c))}">${esc(c)}</span>`).join("")
    : `<i class="pg-videcol">—</i>`;
  return `<section class="pg-carte st-${st}${ouverte ? " ouverte" : ""}" data-id="${esc(a.id)}" style="--c:${esc(a.color || "#94a3b8")}">
    <header data-pg-bascule tabindex="0" role="button" aria-expanded="${ouverte}">
      <span class="pg-chevron">${ouverte ? "▾" : "▸"}</span>
      <span class="pg-sem">${esc(s.sem)}<small>${esc(s.dates)}</small></span>
      <span class="pg-titre">${esc(progTitre(a))}${!ouverte && sous ? `<small>${esc(sous)}</small>` : ""}</span>
      <span class="pg-codes">${compsCell}</span>
      <span class="pg-profs">${profs || `<i class="pg-videcol">—</i>`}</span>
      <span class="pg-nbscn" title="${nb} scénario${nb > 1 ? "s" : ""}">${scnCell}</span>
      <span class="pg-nivvise">${nivCell}</span>
      <span class="pg-etat">${PROG_ETATS[st]}</span>
    </header>${corps}</section>`;
}

function progHtmlSequences(){
  const y = plan.years[activeYear];
  const thead = `<div class="pg-thead"><span></span><span>Semaines</span><span>Séquence</span><span>Compétences</span><span>Profs</span><span>Scénarios</span><span>Niveau visé</span><span>État</span></div>`;
  return `<div class="pg-tableau">${thead}${progFil(plan, activeYear).map(e => {
    if(e.type === "periode") return `<div class="pg-periode" style="background:${esc(e.couleur || "#e2e8f0")};color:${textOn(e.couleur || "#e2e8f0")}">${esc(progTitre(e.a))}</div>`;
    if(e.type === "jalon"){ const s = progSemaines(y, e.a); return `<div class="pg-jalon"><span class="pg-sem">${esc(s.sem)}<small>${esc(s.dates)}</small></span><span>${esc(progTitre(e.a))}</span></div>`; }
    return progHtmlCarte(e.a, y);
  }).join("")}</div>`;
}

function progHtmlSynthese(){
  const y = plan.years[activeYear], seqs = progSequences(plan, activeYear), edit = progModifiable();
  const parSeq = seqs.map(a => ({ a, comps: new Set(progCompsDe(plan, activeYear, a)), prevues: new Set(progPrevues(plan, activeYear, a)), it: progItem(plan, a.id), peut: progPeutSeq(a) }));
  const comps = refOf(plan).comps.filter(c => parSeq.some(s => s.comps.has(c.code)));
  if(!comps.length) return `<div class="pg-vide"><h3>Aucune compétence repérée cette année</h3><p class="hint">Indiquez les compétences dans les cases du plan (bouton « Choisir compétences / tâches », ou leur code dans le texte), ou ajoutez-les depuis l'onglet Séquences.</p></div>`;
  const tete = seqs.map(a => { const s = progSemaines(y, a); return `<th title="${esc(progTitre(a))}"><span class="pg-sem">${esc(s.sem)}</span><span class="t">${esc(progTitre(a))}</span></th>`; }).join("");
  const corps = comps.map(c => {
    let max = 0, manque = 0;
    const cases = parSeq.map(s => {
      const n = (s.it.niveaux || {})[c.code] || 0, prevue = s.prevues.has(c.code), avant = n ? progPrecedent(plan, activeYear, s.a, c.code) : 0;
      const baisse = n && avant && n < avant;
      if(n > max) max = n; if(prevue && !n) manque++;
      const titre = c.code + " · " + progTitre(s.a) + (n ? " : niveau " + n + " (" + PROG_NIVEAUX[n - 1].nom + ")" : prevue ? " : prévue au plan, niveau à renseigner" : " : non prévue au plan") + (baisse ? " — plus bas que la séquence précédente (" + avant + ")" : "");
      return `<td><button type="button" class="pg-cel${n ? " nv" + n : ""}${prevue ? " prevue" : ""}${baisse ? " baisse" : ""}" data-sy="${esc(s.a.id)}" data-c="${esc(c.code)}" title="${esc(titre + (edit && !s.peut ? " — vous n'enseignez pas cette séquence" : ""))}"${edit && s.peut ? "" : " disabled"}>${n || ""}${baisse ? "<i>▼</i>" : ""}</button></td>`;
    }).join("");
    return `<tr><th class="c0" title="${esc(compLabel(c.code))}"><b>${esc(c.code)}</b><span>${esc(c.label)}</span>${c.ep && !/TNE/.test(c.ep) ? `<i>${esc(c.ep)}</i>` : ""}</th>${cases}<td class="vise">${max ? `<b class="nv${max}">${max}</b>` : "—"}${manque ? `<small title="Séquences où la compétence est prévue au plan sans niveau">${manque} à renseigner</small>` : ""}</td></tr>`;
  }).join("");
  return `<p class="pg-aide">${edit ? "Cliquez une case pour faire défiler le niveau : vide → 1 → 2 → 3 → 4 → vide. " : ""}Contour pointillé : compétence prévue au plan pour cette séquence. ▼ : niveau plus bas qu'à la séquence précédente.</p>
    <div class="pg-synth-cadre"><table class="pg-synth"><thead><tr><th class="c0">Compétence</th>${tete}<th>Visé en fin d'année</th></tr></thead><tbody>${corps}</tbody></table></div>`;
}

/* Encart d'aide : rappelle qui peut modifier quoi (progression collaborative). */
function progHtmlAide(){
  return `<details class="pg-encart"><summary>ℹ️ Qui peut modifier quoi ? — progression collaborative</summary>
    <ul>
      <li><b>Séquences</b> : chacun remplit les séquences où il est <b>désigné</b> (ses initiales colorées sur la case du plan) — objectif, savoirs, évaluations et <b>niveaux visés</b>. Les éditeurs et responsables peuvent tout modifier.</li>
      <li><b>Scénarios</b> : chaque scénario <b>appartient à son auteur</b>. Lui seul le modifie ou le supprime ; les collègues le <b>consultent</b>, téléchargent ses fichiers et génèrent le sujet (Word/PDF/.scpro).</li>
      <li><b>Cases grisées</b> : une séquence où vous n'intervenez pas — en lecture seule.</li>
      <li>Vos enregistrements <b>n'écrasent jamais</b> le travail d'un collègue, même en cas de modification simultanée.</li>
    </ul></details>`;
}
function renderProgression(){
  const v = $("#progView"); if(!v || !plan) return;
  const haut = v.scrollTop, seqs = progSequences(plan, activeYear);
  let h = progHtmlBarre() + progHtmlAide();
  if(!seqs.length) h += `<div class="pg-vide"><h3>Aucune séquence pour cette année</h3><p class="hint">Une séquence correspond à une case d'une ligne du plan (par exemple « Thématiques » ou « Séquence »). ${canContent() ? "Choisissez cette ligne en haut à droite, ou créez d'abord des cases dans le plan." : "Demandez au responsable du plan de choisir cette ligne."}</p></div>`;
  else h += progHtmlSequences();
  h += progHtmlScnFenetre();
  v.innerHTML = h;
  v.querySelectorAll("textarea").forEach(progAjusterHauteur);
  v.scrollTop = haut;
}
function progAjusterHauteur(t){ t.style.height = "auto"; t.style.height = Math.max(44, t.scrollHeight + 2) + "px"; }

/* Appelée à la fin de render() : interrupteur Plan / Progression et contenu de la vue. */
function progApresRender(){
  const ok = !!plan && progVisible();
  if(!ok) progVue = "plan";
  const sw = $("#viewSwitch");
  if(sw){ sw.style.display = ok ? "" : "none";
    sw.querySelectorAll("[data-vue]").forEach(b => b.classList.toggle("active", b.dataset.vue === progVue)); }
  document.body.classList[progVue === "prog" ? "add" : "remove"]("mode-prog");
  if(progVue === "prog") renderProgression();
}

function progImprimer(){
  const avant = new Set(progOuvertes);
  progSequences(plan, activeYear).forEach(a => progOuvertes.add(a.id));
  progImpr = true; renderProgression();
  const t = $("#progTitreImpr"); if(t) t.textContent = "Progression — " + plan.name + " — " + plan.years[activeYear].label;
  document.body.classList.add("print-prog");
  const fin = () => { document.body.classList.remove("print-prog"); progImpr = false; progOuvertes.clear(); avant.forEach(id => progOuvertes.add(id)); renderProgression(); window.removeEventListener("afterprint", fin); };
  window.addEventListener("afterprint", fin);
  window.print();
}

/* ---- Export du tableau de progression (PDF paysage + Word paysage) ---- */
const PROG_NIV_COUL = { 1: ["dbeafe", "1e3a8a"], 2: ["93c5fd", "172554"], 3: ["2563eb", "ffffff"], 4: ["1e3a8a", "ffffff"] };
const PROG_ETAT_COUL = { vide: ["f1f5f9", "64748b"], encours: ["fef3c7", "92400e"], complete: ["dcfce7", "166534"] };
/* Lignes ordonnées du tableau (périodes, jalons, séquences) pour PDF et Word. */
function progExportRows(){
  const y = plan.years[activeYear];
  return progFil(plan, activeYear).map(e => {
    if(e.type === "periode") return { kind: "per", titre: progTitre(e.a), couleur: e.couleur || "#e2e8f0" };
    if(e.type === "jalon"){ const s = progSemaines(y, e.a); return { kind: "jal", sem: s.sem, dates: s.dates, titre: progTitre(e.a) }; }
    const a = e.a, it = progItem(plan, a.id), s = progSemaines(y, a), st = progStatut(it);
    return { kind: "seq", sem: s.sem, dates: s.dates, titre: progTitre(a),
      codes: progCompsDe(plan, activeYear, a),
      profs: (a.teachers || []).map(id => teacherById(id)).filter(Boolean),
      nb: (it.tps || []).length,
      scns: (it.tps || []).map(sc => ({ titre: sc.titre || "(sans titre)", fait: !!sc.fait })),
      niv: Object.values(it.niveaux || {}).reduce((m, v) => Math.max(m, v || 0), 0),
      etat: PROG_ETATS[st], st, couleur: a.color || "#94a3b8" };
  });
}
function progExportTitre(){ return "Progression — " + plan.name + " — " + plan.years[activeYear].label; }

/* Pages « scénario » ajoutées au PDF après le tableau : une par scénario. */
function progPdfScenarios(){
  const lignes = s => (typeof progLignesHtml === "function") ? progLignesHtml(s) : esc(s || "");
  const rub = (t, c) => c ? `<div class="s-rub"><h3>${t}</h3><div>${c}</div></div>` : "";
  const sheets = [];
  progSequences(plan, activeYear).forEach(a => {
    const it = progItem(plan, a.id);
    (it.tps || []).forEach(sc => {
      const secteur = (sc.secteurs || []).map(L => PROG_SECTEURS[L] ? PROG_SECTEURS[L][1] : L).join(", ");
      const cr = Object.entries(sc.criteres || {});
      const grille = cr.length
        ? `<table class="s-grille"><thead><tr><th>Compétence</th><th>Indicateurs d'évaluation</th></tr></thead><tbody>${
            cr.map(([c, ts]) => `<tr><td class="s-c"><b>${esc(c)}</b> ${esc((refOf(plan).comps.find(x => x.code === c) || {}).label || "")}</td><td>${ts.map(esc).join("<br>")}</td></tr>`).join("")}</tbody></table>`
        : (sc.comps || []).map(c => `<span class="s-chip" title="${esc(compLabel(c))}">${esc(c)}</span>`).join("");
      const taches = (sc.taches || []).length ? `<p>Tâches : ${(sc.taches || []).map(t => `<span title="${esc(tacheLabel(t))}">${esc(t)}</span>`).join(", ")}</p>` : "";
      sheets.push(`<section class="scn-sheet">
        <h2>${esc(sc.titre || "(sans titre)")} <span class="s-fait ${sc.fait ? "oui" : "non"}">${sc.fait ? "✓ Réalisé" : "○ Pas fait"}</span></h2>
        <p class="s-seq">Séquence : ${esc(progTitre(a))}</p>
        ${rub("Secteur(s) d'activité", esc(secteur))}
        ${rub("Description du contexte / Mise en situation", lignes(sc.mise))}
        ${rub("Problématique / Missions à réaliser", lignes(sc.pb))}
        ${rub("Compétences et critères d'évaluation", grille + taches)}
        ${rub("Connaissances associées", lignes(sc.savoirs))}
        ${rub("Matériels et/ou logiciels utilisés", lignes(sc.mat))}
      </section>`);
    });
  });
  return sheets.join("");
}

/* PDF : fenêtre autonome, vrai tableau HTML, @page A3 paysage, couleurs forcées. */
function progPdf(){
  const rows = progExportRows(), titre = progExportTitre();
  const css = `@page{size:A3 landscape;margin:5mm}
    *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    body{font:11pt/1.3 "Segoe UI",Arial,sans-serif;color:#1e293b;margin:0}
    h1{font-size:15pt;color:#4338ca;margin:0 0 5mm}
    table{width:100%;border-collapse:collapse;table-layout:fixed}
    col.c-sem{width:26mm}col.c-comp{width:58mm}col.c-prof{width:18mm}col.c-nb{width:54mm}col.c-niv{width:20mm}col.c-etat{width:24mm}
    th,td{border:1px solid #bbb;padding:3px 6px;font-size:9.5pt;vertical-align:top;text-align:left;overflow-wrap:anywhere}
    thead th{background:#1f3864;color:#fff;font-size:8.5pt;text-transform:uppercase;letter-spacing:.03em;overflow-wrap:normal;word-break:keep-all}
    thead{display:table-header-group}
    tr{break-inside:avoid}
    td.sem small{display:block;color:#64748b}
    .seqname{font-weight:600}
    td.ctr{text-align:center}
    td.scns .scn{display:block;font-size:9pt;line-height:1.35;overflow-wrap:anywhere}
    td.scns .scn.fait{color:#166534;font-weight:600}
    td.scns .scn.todo{color:#475569}
    tr.per td{font-weight:700;letter-spacing:.03em;text-transform:uppercase}
    tr.jal td{background:#eef0f4;color:#475569;font-weight:600}
    .chip{display:inline-block;background:#eef2ff;color:#3730a3;font-weight:700;font-size:8pt;padding:0 4px;border-radius:4px;margin:0 2px 2px 0;white-space:nowrap}
    .pill{display:inline-block;min-width:16px;text-align:center;padding:1px 7px;border-radius:99px;font-weight:800}
    .badge{display:inline-block;padding:1px 8px;border-radius:99px;font-weight:700;font-size:8.5pt}
    .scn-sheet{break-before:page;max-width:250mm;margin:0 auto}
    .scn-sheet h2{font-size:15pt;color:#1f3864;margin:0 0 1mm;border-bottom:2px solid #c7d2fe;padding-bottom:1mm}
    .scn-sheet .s-seq{color:#475569;font-size:10pt;margin:0 0 4mm}
    .s-rub{margin:0 0 4mm}
    .s-rub h3{font-size:11pt;color:#1f3864;margin:0 0 1mm}
    .s-rub p{margin:0}
    table.s-grille{width:100%;border-collapse:collapse;table-layout:fixed}
    .s-grille th,.s-grille td{border:1px solid #94a3b8;padding:3px 7px;font-size:9.5pt;text-align:left;vertical-align:top}
    .s-grille thead th{background:#1f3864;color:#fff;font-size:9pt}
    .s-grille td.s-c{width:85mm}
    .s-chip{display:inline-block;background:#eef2ff;color:#3730a3;font-weight:700;font-size:9pt;padding:1px 6px;border-radius:5px;margin:0 3px 3px 0}
    .s-fait{font-size:10pt;font-weight:700;padding:1px 9px;border-radius:99px;vertical-align:middle}
    .s-fait.oui{background:#dcfce7;color:#166534}.s-fait.non{background:#f1f5f9;color:#64748b}`;
  const colgroup = `<colgroup><col class="c-sem"><col><col class="c-comp"><col class="c-prof"><col class="c-nb"><col class="c-niv"><col class="c-etat"></colgroup>`;
  const body = rows.map(r => {
    if(r.kind === "per") return `<tr class="per"><td colspan="7" style="background:${esc(r.couleur)};color:${textOn(r.couleur)}">${esc(r.titre)}</td></tr>`;
    if(r.kind === "jal") return `<tr class="jal"><td class="sem">${esc(r.sem)}<small>${esc(r.dates)}</small></td><td colspan="6">${esc(r.titre)}</td></tr>`;
    const codes = r.codes.length ? r.codes.map(c => `<span class="chip" title="${esc(compLabel(c))}">${esc(c)}</span>`).join("") : "—";
    const profs = r.profs.length ? r.profs.map(p => `<span title="${esc(p.name)}">${esc(teacherInitials(p.name))}</span>`).join(" ") : "—";
    const nc = PROG_NIV_COUL[r.niv];
    const niv = r.niv ? `<span class="pill" style="background:#${nc[0]};color:#${nc[1]}">${r.niv}</span>` : "—";
    const ec = PROG_ETAT_COUL[r.st] || PROG_ETAT_COUL.vide;
    const scns = (r.scns && r.scns.length)
      ? r.scns.map(s => `<span class="scn ${s.fait ? "fait" : "todo"}">${s.fait ? "✓" : "○"} ${esc(s.titre)}</span>`).join("")
      : "—";
    return `<tr><td class="sem" style="border-left:4px solid ${esc(r.couleur)}">${esc(r.sem)}<small>${esc(r.dates)}</small></td>`
      + `<td class="seqname">${esc(r.titre)}</td><td>${codes}</td>`
      + `<td class="ctr">${profs}</td><td class="scns">${scns}</td><td class="ctr">${niv}</td>`
      + `<td><span class="badge" style="background:#${ec[0]};color:#${ec[1]}">${esc(r.etat)}</span></td></tr>`;
  }).join("");
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${esc(titre)}</title><style>${css}</style></head><body><h1>${esc(titre)}</h1>`
    + `<table>${colgroup}<thead><tr><th>Semaines</th><th>Séquence</th><th>Compétences</th><th>Profs</th><th>Scénarios</th><th>Niveau visé</th><th>État</th></tr></thead><tbody>${body}</tbody></table>`
    + progPdfScenarios() + `</body></html>`;
  const w = window.open("", "_blank");
  if(!w){ alert("Autorisez les fenêtres pop-up pour générer le PDF."); return; }
  w.document.open(); w.document.write(html); w.document.close();
  const go = () => { try { w.focus(); w.print(); } catch(e){} };
  if(w.document.readyState === "complete") setTimeout(go, 300); else w.onload = () => setTimeout(go, 300);
}

/* Word (.docx) : tableau de progression, page A3 paysage. */
function progWord(){
  const rows = progExportRows(), titre = progExportTitre();
  const hex = c => { const m = /^#?([0-9a-fA-F]{6})$/.exec(String(c || "").trim()); return m ? m[1].toUpperCase() : "FFFFFF"; };
  const run = (t, o) => { o = o || {}; return `<w:r><w:rPr>${o.b ? "<w:b/>" : ""}${o.sz ? `<w:sz w:val="${o.sz}"/><w:szCs w:val="${o.sz}"/>` : ""}${o.color ? `<w:color w:val="${o.color}"/>` : ""}</w:rPr><w:t xml:space="preserve">${esc(t || "")}</w:t></w:r>`; };
  const par = (inner, o) => { o = o || {}; return `<w:p><w:pPr>${o.align ? `<w:jc w:val="${o.align}"/>` : ""}<w:spacing w:before="10" w:after="10" w:line="240" w:lineRule="auto"/></w:pPr>${inner}</w:p>`; };
  const COLS = [1700, 4800, 3600, 1400, 4600, 1400, 1900];
  const cell = (inner, o) => { o = o || {};
    const w = o.w != null ? o.w : COLS[o.i || 0];
    const borders = o.leftColor ? `<w:tcBorders><w:left w:val="single" w:sz="28" w:color="${o.leftColor}"/></w:tcBorders>` : "";
    return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${o.span ? `<w:gridSpan w:val="${o.span}"/>` : ""}${o.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.fill}"/>` : ""}${borders}<w:vAlign w:val="center"/></w:tcPr>${inner}</w:tc>`; };
  const head = `<w:tr><w:trPr><w:tblHeader/></w:trPr>` + ["Semaines", "Séquence", "Compétences", "Profs", "Scénarios", "Niveau visé", "État"]
    .map((h, i) => cell(par(run(h, { b: true, sz: 17, color: "FFFFFF" }), { align: i >= 3 ? "center" : "left" }), { i, fill: "1F3864" })).join("") + `</w:tr>`;
  const trs = rows.map(r => {
    if(r.kind === "per") return `<w:tr>${cell(par(run(r.titre, { b: true, sz: 19, color: textOn(r.couleur) === "#fff" ? "FFFFFF" : "1E293B" })), { span: 7, w: COLS.reduce((a, b) => a + b, 0), fill: hex(r.couleur) })}</w:tr>`;
    if(r.kind === "jal") return `<w:tr>${cell(par(run(r.sem + "  " + r.dates, { sz: 16, color: "475569" })), { i: 0, fill: "EEF0F4" })}${cell(par(run(r.titre, { b: true, sz: 18, color: "475569" })), { span: 6, w: COLS.slice(1).reduce((a, b) => a + b, 0), fill: "EEF0F4" })}</w:tr>`;
    const semP = `<w:p><w:pPr><w:spacing w:before="10" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>${run(r.sem, { b: true, sz: 18 })}</w:p>`
      + `<w:p><w:pPr><w:spacing w:before="0" w:after="10" w:line="240" w:lineRule="auto"/></w:pPr>${run(r.dates, { sz: 15, color: "64748B" })}</w:p>`;
    const codes = r.codes.length ? r.codes.join(" · ") : "—";
    const profs = r.profs.length ? r.profs.map(p => teacherInitials(p.name)).join("  ") : "—";
    const nc = PROG_NIV_COUL[r.niv], ec = PROG_ETAT_COUL[r.st] || PROG_ETAT_COUL.vide;
    const scnPars = (r.scns && r.scns.length)
      ? r.scns.map(s => par(run((s.fait ? "✓ " : "○ ") + s.titre, { sz: 15, b: !!s.fait, color: s.fait ? "166534" : "475569" }))).join("")
      : par(run("—", { sz: 16, color: "64748B" }), { align: "center" });
    return `<w:tr>`
      + cell(semP, { i: 0, leftColor: hex(r.couleur) })
      + cell(par(run(r.titre, { b: true, sz: 18 })), { i: 1 })
      + cell(par(run(codes, { sz: 16, color: "3730A3" })), { i: 2 })
      + cell(par(run(profs, { sz: 16 }), { align: "center" }), { i: 3 })
      + cell(scnPars, { i: 4 })
      + cell(par(run(r.niv ? String(r.niv) : "—", { b: true, sz: 20, color: r.niv ? nc[1].toUpperCase() : "64748B" }), { align: "center" }), { i: 5, fill: r.niv ? nc[0].toUpperCase() : undefined })
      + cell(par(run(r.etat, { b: true, sz: 16, color: ec[1].toUpperCase() }), { align: "center" }), { i: 6, fill: ec[0].toUpperCase() })
      + `</w:tr>`;
  }).join("");
  const grid = `<w:tblGrid>${COLS.map(w => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`;
  const bord = `<w:tblBorders><w:top w:val="single" w:sz="4" w:color="BBBBBB"/><w:left w:val="single" w:sz="4" w:color="BBBBBB"/><w:bottom w:val="single" w:sz="4" w:color="BBBBBB"/><w:right w:val="single" w:sz="4" w:color="BBBBBB"/><w:insideH w:val="single" w:sz="4" w:color="BBBBBB"/><w:insideV w:val="single" w:sz="4" w:color="BBBBBB"/></w:tblBorders>`;
  const tbl = `<w:tbl><w:tblPr><w:tblW w:w="${COLS.reduce((a, b) => a + b, 0)}" w:type="dxa"/>${bord}<w:tblLayout w:type="fixed"/></w:tblPr>${grid}${head}${trs}</w:tbl>`;
  const htitre = par(run(titre, { b: true, sz: 30, color: "4338CA" }));
  const sect = `<w:sectPr><w:pgSz w:w="23811" w:h="16838" w:orient="landscape"/><w:pgMar w:top="851" w:right="851" w:bottom="851" w:left="851" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>`;
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${htitre}${tbl}${sect}</w:body></w:document>`;
  const ctypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const files = { "[Content_Types].xml": ctypes, "_rels/.rels": rels, "word/document.xml": doc };
  const nom = (typeof safe === "function" ? safe(plan.name) : "progression") + "-progression";
  download(nom + ".docx", zipStore(files), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
}

/* -------------------------------------------------------------------------
   IMPORT DE TP CPRO (.scpro)
   Un .scpro = base64 de [48 car. d'empreinte][JSON]. On ne lit que le JSON
   (titre, problématique, compétences, critères…) — jamais l'empreinte, que
   seul le serveur de CPRO sait produire. Traduction des codes internes,
   vérifiée sur les fichiers de l'établissement :
     compétence  AA?x  -> 3e lettre = numéro  (A=1 → C1 … M=13 → C13)
     tâche       ZZ[acte][n] -> "T {acte}-{n}"  (A=A1 … E=A5)
   ------------------------------------------------------------------------- */
function progScproDecode(text){
  const b64 = String(text).trim().replace(/\s+/g, "");
  const raw = atob(b64);                       // octets dans une chaîne binaire
  const i = raw.indexOf("{"); if(i < 0) throw new Error("Pas un fichier .scpro");
  const octets = Uint8Array.from(raw.slice(i), c => c.charCodeAt(0));
  return JSON.parse(new TextDecoder("utf-8").decode(octets));
}
function progScproComp(code){
  const m = /^AA([A-M])[A-Z]$/.exec(String(code) || ""); if(!m) return null;
  const c = "C" + (m[1].charCodeAt(0) - 64);
  return refOf(plan).comps.some(x => x.code === c) ? c : null;
}
function progScproTache(code){
  const m = /^ZZ([A-E])([A-Z])$/.exec(String(code) || ""); if(!m) return null;
  const t = "T " + (m[1].charCodeAt(0) - 64) + "-" + (m[2].charCodeAt(0) - 64);
  return refOf(plan).taches.some(x => x.code === t) ? t : null;
}
function progStripHtml(h){
  return String(h || "")
    .replace(/<\s*(br|\/p|\/li|\/div|\/h[1-6])\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#39;|&rsquo;|&apos;/gi, "'").replace(/&quot;/gi, '"')
    .split("\n").map(s => s.trim()).filter(Boolean).join("\n");
}
/* Une rubrique peut contenir plusieurs lignes (séparées par un retour, ou par « · »
   dans les anciennes données importées). */
function progLignes(s){ return String(s || "").split(/\n+|\s·\s/).map(x => x.trim()).filter(Boolean); }
function progLignesHtml(s){ return progLignes(s).map(esc).join("<br>"); }
function progScproToTP(j, src){
  const bloc = (j.competences && j.competences.competences) || {};
  const liste = Array.isArray(bloc.liste) ? bloc.liste : Object.keys(bloc).filter(k => k !== "liste");
  const ordre = refOf(plan).comps.map(c => c.code), comps = [], criteres = {};
  liste.forEach(code => {
    const c = progScproComp(code); if(!c) return;
    if(!comps.includes(c)) comps.push(c);
    const ts = (Array.isArray(bloc[code]) ? bloc[code] : []).map(x => String(x).trim()).filter(Boolean);
    if(ts.length) criteres[c] = (criteres[c] || []).concat(ts);
  });
  comps.sort((a, b) => ordre.indexOf(a) - ordre.indexOf(b));
  const crit = {}; comps.forEach(c => { if(criteres[c]) crit[c] = criteres[c]; });  // même ordre que les compétences
  const taches = [...new Set(((j.competences && j.competences.taches) || []).map(progScproTache).filter(Boolean))]
    .sort((a, b) => refOf(plan).taches.findIndex(x => x.code === a) - refOf(plan).taches.findIndex(x => x.code === b));
  const dc = (j.competences && j.competences.domainechoice) || [];
  const sn = (j.competences && j.competences.secteurs) || [];
  const lettres = Array.isArray(dc) && dc.length ? dc.map(x => String(x).toUpperCase())
    : (Array.isArray(sn) ? sn.map(n => PROG_SECTEUR_LETTRES[n]) : []);
  const secteurs = [...new Set(lettres)].filter(L => PROG_SECTEURS[L]);
  return { src: String(src || "").slice(0, 120), auteur: progMonEmail(), titre: String(j.titre || "").trim(),
    pb: progStripHtml(j.problematique), mise: progStripHtml(j.description),
    comps, criteres: crit, taches, secteurs, savoirs: progStripHtml(j.connaissancesassociees),
    mat: progStripHtml(j.materielsinuse), liens: progStripHtml(j.liensassocies), ress: progStripHtml(j.ressources) };
}
function progAttacherTP(id, tp){
  const a = progSequences(plan, activeYear).find(x => x.id === id);
  const prevues = a ? progPrevues(plan, activeYear, a) : [];
  return progEcrire(id, it => {
    it.tps = Array.isArray(it.tps) ? it.tps : [];
    const k = it.tps.findIndex(x => x.src === tp.src);
    if(k >= 0) it.tps[k] = tp; else it.tps.push(tp);
    it.plus = it.plus || [];
    tp.comps.forEach(c => { if(!it.plus.includes(c) && !prevues.includes(c)) it.plus.push(c); });
    if(!String(it.objectif || "").trim() && tp.pb) it.objectif = tp.pb;
    if(!String(it.savoirs || "").trim() && tp.savoirs) it.savoirs = tp.savoirs;
  });
}
async function progImporterFichiers(id, files){
  if(!progModifiable()) return;
  let ok = 0, ko = 0; const comps = new Set();
  for(const f of Array.from(files)){
    try{
      const tp = progScproToTP(progScproDecode(await f.text()), f.name.replace(/\.scpro$/i, ""));
      progAttacherTP(id, tp); ok++; tp.comps.forEach(c => comps.add(c));
    }catch(e){ ko++; console.warn("scpro refusé :", f.name, e && e.message); }
  }
  renderProgression();
  if(typeof toast === "function")
    toast((ok ? ok + " TP importé" + (ok > 1 ? "s" : "") : "Aucun TP lu")
      + (comps.size ? " · " + comps.size + " compétence" + (comps.size > 1 ? "s" : "") + " au tableau" : "")
      + (ko ? " · " + ko + " ignoré" + (ko > 1 ? "s" : "") : ""));
}
function progChoisirFichiers(id){
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = ".scpro"; inp.multiple = true;
  inp.addEventListener("change", () => { if(inp.files && inp.files.length) progImporterFichiers(id, inp.files); });
  inp.click();
}
/* ---------- Illustration d'un scénario (image collée / déposée / choisie) ----------
   Rangée réduite (JPEG ≤ ~120 Ko) dans sc.image, directement dans plan.progression,
   comme l'image d'une case du plan (shrinkImage/imgSrc d'app.js). Sert à l'écran et
   sur la page de garde du sujet généré (Word / PDF). */
function progDefinirImage(id, i, url){
  progScnMaj(id, i, sc => { if(url) sc.image = url; else delete sc.image; });
  renderProgression();
}
function progChoisirImage(id, i){
  if(typeof pickImage === "function") pickImage(url => progDefinirImage(id, i, url));
}
function progImageDepuisFichier(file, cb){
  if(!file || !/^image\//.test(file.type || "")){ if(typeof toast === "function") toast("Ce n'est pas une image."); return; }
  const rd = new FileReader();
  rd.onerror = () => { if(typeof toast === "function") toast("Image illisible."); };
  rd.onload = () => { const im = new Image();
    im.onerror = () => { if(typeof toast === "function") toast("Image illisible."); };
    im.onload = () => { const url = (typeof shrinkImage === "function") ? shrinkImage(im) : "";
      if(url) cb(url); else if(typeof toast === "function") toast("Image trop lourde, même réduite : choisissez-en une plus simple."); };
    im.src = rd.result; };
  rd.readAsDataURL(file);
}

/* ---------- Pièces jointes (fichiers) d'un scénario ---------- */
function progChoisirRessources(id, i){
  const inp = document.createElement("input");
  inp.type = "file"; inp.multiple = true;
  inp.addEventListener("change", () => { if(inp.files && inp.files.length) progTeleverserFichiers(id, i, inp.files); });
  inp.click();
}
async function progTeleverserFichiers(id, i, fileList){
  if(!progModifiable()) return;
  const it = progItem(plan, id), sc = it.tps && it.tps[i]; if(!sc) return;
  let total = progFichiersTotal(sc), ok = 0, trop = 0, err = 0;
  for(const f of Array.from(fileList)){
    if(f.size > PROG_FICHIER_MAX || total + f.size > PROG_FICHIER_MAX){ trop++; continue; }
    try{
      const url = "api/plans/" + encodeURIComponent(DB.currentId) + "/fichiers?nom="
        + encodeURIComponent(f.name) + "&type=" + encodeURIComponent(f.type || "");
      const r = await fetch(url, { method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/octet-stream" }, body: f });
      const j = await r.json().catch(() => null);
      if(!r.ok || !j || !j.id) throw new Error((j && j.error) || ("erreur " + r.status));
      progScnMaj(id, i, s => { s.fichiers = Array.isArray(s.fichiers) ? s.fichiers : [];
        s.fichiers.push({ id: j.id, nom: j.nom, type: j.type, taille: j.taille }); });
      total += j.taille; ok++;
    }catch(e){ err++; console.warn("téléversement refusé :", f.name, e && e.message); }
  }
  renderProgression();
  if(typeof toast === "function")
    toast((ok ? ok + " fichier" + (ok > 1 ? "s" : "") + " ajouté" + (ok > 1 ? "s" : "") : "Aucun fichier ajouté")
      + (trop ? " · " + trop + " trop volumineux (max 30 Mo / scénario)" : "")
      + (err ? " · " + err + " en erreur" : ""));
}
async function progRetirerFichier(id, i, fid){
  if(!progModifiable()) return;
  try{
    const r = await fetch(progFichierUrl(fid), { method: "DELETE", credentials: "same-origin" });
    if(!r.ok && r.status !== 404){ const j = await r.json().catch(() => null);
      if(typeof toast === "function") toast((j && j.error) || "Suppression impossible."); return; }
  }catch(e){ if(typeof toast === "function") toast("Serveur injoignable."); return; }
  progScnMaj(id, i, s => { s.fichiers = ((s.fichiers) || []).filter(x => x.id !== fid); if(!s.fichiers.length) delete s.fichiers; });
  renderProgression();
}
/* Rubrique « Ressources (fichiers joints) », en lecture comme en édition. */
function progHtmlFichiers(sc, edit, i){
  const list = (sc && sc.fichiers) || [];
  if(!edit && !list.length) return "";
  const items = list.map(f => `<li><a href="${esc(progFichierUrl(f.id))}" download="${esc(f.nom)}" title="Télécharger">${esc(f.nom)}</a>`
    + `<span class="pg-fich-t">${esc(progOctets(f.taille))}</span>`
    + (edit ? `<button type="button" class="pg-fich-x" data-pg-act="retirerFichier" data-i="${i}" data-fid="${esc(f.id)}" title="Retirer ce fichier">✕</button>` : "")
    + `</li>`).join("");
  const total = progFichiersTotal(sc);
  const barre = edit ? `<div class="pg-fich-add"><button type="button" data-pg-act="ajouterFichiers" data-i="${i}">⬆ Ajouter des fichiers</button>`
    + `<span class="pg-fich-tot${total > PROG_FICHIER_MAX ? " plein" : ""}">${esc(progOctets(total))} / 30 Mo</span></div>` : "";
  return `<div class="pg-rub pg-rub-fich"><h5>Ressources (fichiers joints)</h5>`
    + (items ? `<ul class="pg-fich-l">${items}</ul>` : (edit ? `<p class="hint">Aucun fichier joint. Documents, PDF, schémas… — 30 Mo au total par scénario.</p>` : ""))
    + barre + `</div>`;
}

/* Rubrique « Illustration » : image collée/déposée/choisie (éditeur), ou simple
   aperçu (lecture seule). L'image sert aussi de visuel sur la page de garde du sujet. */
function progHtmlIllus(sc, edit, i){
  const url = (typeof imgSrc === "function") ? imgSrc(sc && sc.image) : "";
  if(!edit) return url ? `<div class="pg-rub pg-rub-illus"><img class="pg-illus-img" src="${esc(url)}" alt="Illustration du scénario"></div>` : "";
  return `<div class="pg-rub pg-rub-illus"><h5>Illustration (écran et page de garde)</h5>`
    + `<div class="pg-illus${url ? " rempli" : ""}" data-pg-illus data-scn="${i}" tabindex="0" title="Collez une image (Ctrl + V), déposez un fichier, ou cliquez pour choisir">`
    + (url ? `<img class="pg-illus-img" src="${esc(url)}" alt=""><button type="button" class="pg-illus-x" data-pg-act="retirerImage" data-i="${i}" title="Retirer l'image">✕</button>`
           : `<span class="pg-illus-vide">📋 Collez une image (Ctrl + V), déposez un fichier ou cliquez pour choisir</span>`)
    + `</div></div>`;
}

/* Un scénario en lecture seule (rubriques et intitulés de CPRO). `opts.actions` ajoute
   les boutons de génération (Word/PDF) ; `opts.auteur` montre « par … ». */
function progHtmlTpUn(tp, i, opts){
  opts = opts || {};
  const lignes = s => progLignesHtml(s);
  const rub = (titre, contenu) => contenu ? `<div class="pg-rub"><h5>${titre}</h5><div>${contenu}</div></div>` : "";
  const cs = (tp.comps || []).map(c => `<i class="nv0" title="${esc(compLabel(c))}">${esc(c)}</i>`).join("");
  const cr = Object.entries(tp.criteres || {});
  const secteur = (tp.secteurs || []).map(L => `<span title="${esc(PROG_SECTEURS[L][0])}">${esc(PROG_SECTEURS[L][1])}</span>`).join("<br>");
  const liaison = (cr.length ? `<dl class="pg-tp-cr">${cr.map(([c, ts]) => `<dt title="${esc(compLabel(c))}">${esc(c)}</dt><dd>${ts.map(esc).join("<br>")}</dd>`).join("")}</dl>` : "")
    + (tp.taches && tp.taches.length ? `<p class="pg-tp-t">Tâches : ${tp.taches.map(t => `<span title="${esc(tacheLabel(t))}">${esc(t)}</span>`).join(", ")}</p>` : "");
  const nom = opts.auteur ? progAuteurNom(tp) : "";
  const actions = opts.actions ? `<span class="pg-tp-gen">`
    + `<button type="button" class="pg-scn-gen" data-pg-act="sujetWord" data-i="${i}" title="Générer le sujet en Word">⬇ Word</button>`
    + `<button type="button" class="pg-scn-gen" data-pg-act="sujetPrint" data-i="${i}" title="Aperçu imprimable → PDF">🖨 PDF</button></span>` : "";
  return `<details class="pg-tp" open><summary><span class="pg-tp-ti">${esc(tp.titre || "(sans titre)")}</span>${cs ? `<span class="pg-tp-cs">${cs}</span>` : ""}${nom ? `<span class="pg-tp-auteur" title="Scénario d'un collègue — consultable, non modifiable">par ${esc(nom)}</span>` : ""}${actions}</summary>
      <div class="pg-tp-body">
        ${progHtmlIllus(tp, false, i)}
        ${rub("Secteur(s) d'activité", secteur)}
        ${rub("Description du contexte / Mise en situation professionnelle", lignes(tp.mise))}
        ${rub("Problématique liée au métier / Missions à réaliser", lignes(tp.pb))}
        ${rub("Liaison avec le référentiel", liaison)}
        ${rub("Connaissances associées", lignes(tp.savoirs))}
        ${rub("Matériels et/ou logiciels utilisés", lignes(tp.mat))}
        ${rub("Liens associés au scénario", lignes(tp.liens))}
        ${rub("Espace(s) de formation", lignes(tp.ress))}
        ${progHtmlFichiers(tp, false, i)}
      </div>
    </details>`;
}
/* Bloc « scénarios » en lecture seule (lecteur, ou impression). */
function progHtmlTP(it, edit){
  const tps = (it && it.tps) || []; if(!tps.length) return `<p class="hint">Aucun scénario.</p>`;
  return `<div class="pg-tps"><h4>Scénarios <span>${tps.length}</span></h4>`
    + tps.map((tp, i) => progHtmlTpUn(tp, i, { actions: !progImpr })).join("") + `</div>`;
}

/* ---------- Scénarios éditables (créés dans l'appli ou importés) ---------- */
function progScnVide(){
  return { src: "scn_" + Math.random().toString(36).slice(2, 8), auteur: progMonEmail(), titre: "", secteurs: [],
    mise: "", pb: "", mat: "", liens: "", ress: "", savoirs: "",
    comps: [], criteres: {}, taches: [] };
}
function progScnNouveau(id){
  let i = -1;
  progEcrire(id, it => { it.tps = Array.isArray(it.tps) ? it.tps : []; it.tps.push(progScnVide()); i = it.tps.length - 1; });
  return i;
}
function progScnMaj(id, i, fn){ return progEcrire(id, it => { if(it.tps && it.tps[i]) fn(it.tps[i]); }); }
/* Compétences que le référentiel associe aux tâches choisies (pour les proposer en premier). */
function progTacheComps(taches){
  const s = new Set(), m = (typeof TASK_TO_COMP_MELEC === "object" && TASK_TO_COMP_MELEC) || {};
  (taches || []).forEach(t => (m[t] || []).forEach(c => s.add(c)));
  return s;
}

/* Éditeur de scénarios « façon CPRO ». Chaque scénario n'est éditable que par son
   auteur ; ceux des collègues s'affichent en lecture (consultables, « par … »). */
let progScnModal = null;  // scénario ouvert en fenêtre flottante : { id, i }

/* Éditeur d'UN scénario (bloc complet), affiché dans la fenêtre flottante.
   Auteur → éditable ; scénario d'un collègue → lecture seule. */
function progHtmlScnEdit(sc, i, a){
  if(!progScnEditable(sc, a)) return progHtmlTpUn(sc, i, { actions: true, auteur: true });
  const compsRef = refOf(plan).comps, tachesRef = refOf(plan).taches, ordre = compsRef.map(c => c.code);
  {
    const comps = (sc.comps || []).slice().sort((a, b) => ordre.indexOf(a) - ordre.indexOf(b));
    const taches = sc.taches || [], sugg = progTacheComps(taches);
    const sec = PROG_SECTEUR_LETTRES.split("").map(L =>
      `<label class="pg-sec"><input type="checkbox" data-scn="${i}" data-sec="${L}"${(sc.secteurs || []).includes(L) ? " checked" : ""}><span title="${esc(PROG_SECTEURS[L][1])}">${esc(PROG_SECTEURS[L][0])}</span></label>`).join("");
    const rub = (f, titre, ph) => `<div class="pg-rub"><h5>${titre}</h5><textarea data-scn="${i}" data-f="${f}" rows="2" placeholder="${esc(ph || "")}">${esc(sc[f] || "")}</textarea></div>`;
    const tChips = taches.map(t => `<span class="pg-chip" title="${esc(tacheLabel(t))}">${esc(t)}<button type="button" data-scn="${i}" data-del-tache="${esc(t)}" title="Retirer">✕</button></span>`).join("");
    const tReste = tachesRef.filter(t => !taches.includes(t.code));
    const tAdd = tReste.length ? `<select data-scn="${i}" data-add-tache><option value="">＋ Tâche…</option>${tReste.map(t => `<option value="${esc(t.code)}">${esc(t.code + " – " + t.label)}</option>`).join("")}</select>` : "";
    const cBlocks = comps.map(c => {
      const lib = (compsRef.find(x => x.code === c) || {}).label || "";
      const crit = ((sc.criteres || {})[c] || []).join("\n");
      return `<div class="pg-liaison-c"><div class="pg-liaison-h"><b title="${esc(compLabel(c))}">${esc(c)}</b><span>${esc(lib)}</span><button type="button" data-scn="${i}" data-del-comp="${esc(c)}" title="Retirer">✕</button></div>
        <textarea data-scn="${i}" data-crit="${esc(c)}" rows="2" placeholder="Critères d'évaluation (un par ligne)">${esc(crit)}</textarea></div>`;
    }).join("");
    const cReste = compsRef.filter(c => !comps.includes(c.code))
      .sort((a, b) => (sugg.has(b.code) - sugg.has(a.code)) || ordre.indexOf(a.code) - ordre.indexOf(b.code));
    const cAdd = cReste.length ? `<select data-scn="${i}" data-add-comp><option value="">＋ Compétence…</option>${cReste.map(c => `<option value="${esc(c.code)}">${sugg.has(c.code) ? "★ " : ""}${esc(c.code + " – " + c.label)}</option>`).join("")}</select>` : "";
    const importe = sc.src && !/^scn_/.test(sc.src);
    return `<div class="pg-scn" data-i="${i}">
      <div class="pg-scn-head">
        <input class="pg-scn-ti" data-scn="${i}" data-f="titre" value="${esc(sc.titre || "")}" placeholder="Titre du scénario">
        <span class="pg-scn-src" title="${importe ? "Importé depuis un fichier .scpro" : "Créé dans l'application"}">${importe ? "⬇ importé" : "✎ créé"}</span>
        <button type="button" class="pg-scn-fait${sc.fait ? " on" : ""}" data-pg-act="toggleFait" data-i="${i}" aria-pressed="${sc.fait ? "true" : "false"}" title="${sc.fait ? "Réalisé en classe — cliquer pour revenir à « pas fait »" : "Marquer ce scénario comme réalisé en classe"}">${sc.fait ? "✅ Réalisé" : "⬜ Pas fait"}</button>
        <button type="button" class="pg-scn-gen" data-pg-act="sujetWord" data-i="${i}" title="Générer le sujet de TP en Word (.docx)">⬇ Word</button>
        <button type="button" class="pg-scn-gen" data-pg-act="sujetPrint" data-i="${i}" title="Aperçu imprimable → Enregistrer en PDF">🖨 PDF</button>
        <button type="button" class="pg-scn-gen" data-pg-act="exportScpro" data-i="${i}" title="Exporter ce scénario en .scpro (réimportable dans l'application, pas dans CPRO)">⤓ .scpro</button>
        <button type="button" class="pg-scn-x" data-pg-act="retirerTP" data-i="${i}" title="Supprimer ce scénario">🗑 Supprimer</button>
      </div>
      <div class="pg-scn-body">
        ${progHtmlIllus(sc, true, i)}
        <div class="pg-rub"><h5>Secteur(s) d'activité</h5><div class="pg-secs">${sec}</div></div>
        ${rub("mise", "Description du contexte / Mise en situation professionnelle", "Contexte, lieu, rôle de l'élève…")}
        ${rub("pb", "Problématique liée au métier / Missions à réaliser", "Une mission par ligne")}
        <div class="pg-rub"><h5>Liaison avec le référentiel</h5>
          <div class="pg-liaison-t"><span class="pg-liaison-lab">Tâches</span>${tChips}${tAdd}</div>
          <div class="pg-liaison-cs">${cBlocks}${cAdd ? `<div class="pg-liaison-add">${cAdd}</div>` : ""}</div>
        </div>
        ${rub("savoirs", "Connaissances associées", "")}
        ${rub("mat", "Matériels et/ou logiciels utilisés", "")}
        ${rub("liens", "Liens associés au scénario", "")}
        ${rub("ress", "Espace(s) de formation", "")}
        ${progHtmlFichiers(sc, true, i)}
      </div>
    </div>`;
  }
}

/* Liste compacte des scénarios : une carte par scénario ; un clic l'ouvre en
   fenêtre flottante (plus de dépliage en pleine page). */
function progHtmlScnEditor(it, a){
  const scns = (it && it.tps) || [];
  const cartes = scns.map((sc, i) => {
    const editable = progScnEditable(sc, a);
    const importe = sc.src && !/^scn_/.test(sc.src);
    const nom = editable ? "" : progAuteurNom(sc);
    const cs = (sc.comps || []).map(c => `<i class="nv0" title="${esc(compLabel(c))}">${esc(c)}</i>`).join("");
    return `<div class="pg-scn-carte ${sc.fait ? "fait" : "todo"}" data-scn-ouvrir="${i}" tabindex="0" role="button" title="Ouvrir le scénario dans une fenêtre">
        <span class="pg-scn-etat" title="${sc.fait ? "Réalisé en classe" : "Pas encore réalisé"}">${sc.fait ? "✅" : "⬜"}</span>
        <span class="pg-scn-carte-ti">${esc(sc.titre || "(sans titre)")}</span>
        ${cs ? `<span class="pg-tp-cs">${cs}</span>` : ""}
        <span class="pg-scn-src">${importe ? "⬇ importé" : "✎ créé"}</span>
        ${nom ? `<span class="pg-tp-auteur" title="Scénario d'un collègue — consultable">par ${esc(nom)}</span>` : ""}
        <span class="pg-scn-carte-go">${editable ? "✎ Ouvrir" : "👁 Consulter"}</span>
      </div>`;
  }).join("");
  return `<div class="pg-tps"><div class="pg-scn-bar"><h4>Scénarios <span>${scns.length}</span></h4>
      <div class="pg-scn-actions"><button type="button" data-pg-act="creerScenario">＋ Créer un scénario</button><button type="button" data-pg-act="importTP">⬇ Importer (.scpro)</button></div></div>
    <div class="pg-scn-liste">${cartes || `<p class="hint">Aucun scénario. Créez-en un, ou importez un fichier .scpro de CPRO.</p>`}</div></div>`;
}

/* Fenêtre flottante (modale) pour éditer / consulter un scénario. */
function progHtmlScnFenetre(){
  if(progImpr || !progScnModal) return "";
  const { id, i } = progScnModal;
  const it = progItem(plan, id), sc = it && it.tps && it.tps[i];
  const a = progSequences(plan, activeYear).find(x => x.id === id);
  if(!sc || !a){ progScnModal = null; return ""; }
  return `<div class="pg-modal-overlay" data-scn-overlay>
    <div class="pg-modal" data-seq-id="${esc(id)}" role="dialog" aria-modal="true">
      <div class="pg-modal-tete"><b title="${esc(progTitre(a))}">${esc(sc.titre || "(sans titre)")}</b>
        <button type="button" class="pg-modal-x" data-scn-close title="Fermer (Échap)">✕</button></div>
      <div class="pg-modal-corps">${progHtmlScnEdit(sc, i, a)}</div>
    </div></div>`;
}

/* =========================================================================
   Génération d'un sujet de TP à partir d'un scénario — trame U32 Maintenance.
   Même modèle de contenu (une liste de blocs) pour le Word (.docx) et pour
   l'aperçu d'impression (→ « Enregistrer en PDF »).
   ========================================================================= */

/* Critères d'évaluation par défaut, si le scénario n'en précise pas. */
const PROG_CRIT_DEFAUT = {
  C8: ["Les informations relatives au dysfonctionnement sont analysées",
       "Le fonctionnement de l'installation est analysé",
       "Le diagnostic est posé, pertinent et complet",
       "Les règles de santé et de sécurité au travail sont respectées"],
  C9: ["Le constituant de remplacement est conforme",
       "Le remplacement est réalisé dans les règles de l'art",
       "L'installation est remise en service et vérifiée",
       "Les règles de santé et de sécurité au travail sont respectées"]
};

/* Construit le sujet (titre, nom de fichier, liste de blocs) pour un scénario. */
function progSujetBlocs(sc){
  const titre = (sc.titre || "").trim() || "TP de maintenance";
  const an = (plan.years[activeYear] && plan.years[activeYear].label) || "";
  const secs = (sc.secteurs || []).map(L => PROG_SECTEURS[L] ? PROG_SECTEURS[L][1] : L);
  const missions = progLignes(sc.pb);
  const materiel = progLignes(sc.mat);
  const espaces = progLignes(sc.ress);
  const liens = progLignes(sc.liens);
  const ordre = refOf(plan).comps.map(c => c.code);
  const comps = (sc.comps || []).slice().sort((a, b) => ordre.indexOf(a) - ordre.indexOf(b));
  const compObj = comps.map(c => ({
    code: c, label: compLabel(c),
    criteres: ((sc.criteres || {})[c] || []).filter(Boolean).length ? sc.criteres[c].filter(Boolean)
      : (PROG_CRIT_DEFAUT[c] || ["Critère à préciser"])
  }));
  const aC9 = comps.includes("C9");
  const b = [];
  b.push({ t: "cover", titre, sous: "Épreuve E32 – Maintenance · Unité U32",
    illus: (typeof imgSrc === "function" ? imgSrc(sc.image) : "") || "",
    meta: ["Lycée professionnel Patu de Rosemont", "Baccalauréat professionnel MELEC", an,
           "Nom : ……………………………………    Classe : …………    Date : ……………"] });
  b.push({ t: "pb" });
  b.push({ t: "h2", x: "1. Mise en situation professionnelle" });
  if(secs.length) b.push({ t: "champ", label: "Secteur(s) d'activité", lignes: [secs.join(" · ")] });
  b.push({ t: "p", x: sc.mise ? progLignes(sc.mise).join(" ") : "Contexte à compléter : système, lieu, nature de la panne signalée." });
  b.push({ t: "h2", x: "2. Travail demandé" });
  b.push({ t: "p", x: "Vous intervenez sur l'installation pour localiser le défaut et la remettre en service, dans le respect des règles de sécurité. Renseignez chaque phase ci-dessous." });
  if(missions.length){ b.push({ t: "p", x: "Missions à réaliser :", b: true }); b.push({ t: "ul", items: missions }); }

  b.push({ t: "h2", x: "Phase A — Prise en compte de la demande et sécurité" });
  b.push({ t: "q", x: "Relever la demande d'intervention et les symptômes observés." });
  b.push({ t: "q", x: "Identifier les risques, choisir les EPI et consigner l'installation (procédure)." });
  b.push({ t: "h2", x: "Phase B — Analyse du fonctionnement" });
  b.push({ t: "q", x: "Décrire le fonctionnement attendu du système (partie commande / partie opérative)." });
  b.push({ t: "q", x: "Repérer, sur le dossier technique, les entrées/sorties et les constituants concernés." });
  b.push({ t: "h2", x: "Phase C — Diagnostic du dysfonctionnement" + (comps.length ? " (" + comps.join(", ") + ")" : "") });
  b.push({ t: "q", x: "Émettre des hypothèses de panne à partir des symptômes." });
  b.push({ t: "q", x: "Réaliser les mesures utiles (points de mesure, valeurs attendues, valeurs relevées)." });
  b.push({ t: "q", x: "Localiser l'élément défaillant et poser le diagnostic." });
  if(aC9){
    b.push({ t: "h2", x: "Phase D — Remise en état / remplacement" });
    b.push({ t: "q", x: "Choisir le constituant de remplacement (référence) et justifier." });
    b.push({ t: "q", x: "Remplacer le constituant en sécurité, puis remettre en service." });
    b.push({ t: "q", x: "Vérifier le bon fonctionnement de l'installation après intervention." });
  }
  b.push({ t: "h2", x: "Phase " + (aC9 ? "E" : "D") + " — Compte rendu d'intervention" });
  b.push({ t: "q", x: "Rédiger la fiche d'intervention : symptôme → mesures → diagnostic → action → contrôle." });

  if(materiel.length || espaces.length || liens.length){
    b.push({ t: "pb" });
    b.push({ t: "h2", x: "Ressources" });
    if(materiel.length) b.push({ t: "champ", label: "Matériels et/ou logiciels", lignes: materiel });
    if(espaces.length) b.push({ t: "champ", label: "Espace(s) de formation", lignes: espaces });
    if(liens.length) b.push({ t: "champ", label: "Liens associés", lignes: liens });
  }
  b.push({ t: "pb" });
  b.push({ t: "h2", x: "Grille d'évaluation" });
  b.push({ t: "p", x: "TI : très insuffisant · I : insuffisant · S : satisfaisant · TS : très satisfaisant." });
  b.push({ t: "grille", comps: compObj.length ? compObj : [{ code: "C8", label: compLabel("C8"), criteres: PROG_CRIT_DEFAUT.C8 }] });

  return { titre, nom: (typeof safe === "function" ? safe(titre) : titre.replace(/[^\w-]+/g, "_")) + "_U32", blocs: b };
}

/* ---- Aperçu d'impression (→ Enregistrer en PDF) ---- */
function progBlocsHtml(blocs, logoUrl){
  const li = s => `<div class="li">${esc(s)}</div>`;
  return blocs.map(bl => {
    switch(bl.t){
      case "cover": return `<section class="cover">${logoUrl ? `<img class="logo" src="${esc(logoUrl)}" alt="">` : ""}<h1>${esc(bl.titre)}</h1><p class="sous">${esc(bl.sous)}</p>${bl.illus ? `<img class="illus" src="${esc(bl.illus)}" alt="">` : ""}<div class="meta">${bl.meta.map(m => `<div>${esc(m)}</div>`).join("")}</div></section>`;
      case "h2": return `<h2>${esc(bl.x)}</h2>`;
      case "p": return `<p${bl.b ? ' class="b"' : ""}>${esc(bl.x)}</p>`;
      case "ul": return `<ul>${bl.items.map(i => `<li>${esc(i)}</li>`).join("")}</ul>`;
      case "champ": return `<div class="champ"><div class="lab">${esc(bl.label)}</div>${bl.lignes.map(li).join("")}</div>`;
      case "q": return `<p class="q">▢ ${esc(bl.x)}</p><div class="rep"></div>`;
      case "pb": return `<div class="pb"></div>`;
      case "grille": return bl.comps.map(c => `<h3>${esc(c.label)}</h3><table class="grille"><thead><tr><th>Indicateurs d'évaluation</th><th>TI</th><th>I</th><th>S</th><th>TS</th></tr></thead><tbody>${c.criteres.map(cr => `<tr><td>${esc(cr)}</td><td></td><td></td><td></td><td></td></tr>`).join("")}</tbody></table>`).join("");
      default: return "";
    }
  }).join("");
}
function progSujetImprimer(sc){
  const suj = progSujetBlocs(sc);
  const logoUrl = location.origin + "/logo.png";
  const css = `@page{size:A4 portrait;margin:16mm}
    *{box-sizing:border-box}body{font:12pt/1.45 "Segoe UI",Arial,sans-serif;color:#1e293b;margin:0}
    .cover{height:245mm;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
    .cover .logo{max-width:70mm;max-height:45mm;margin-bottom:14mm}
    .cover h1{font-size:26pt;color:#1f3864;margin:0 0 6mm;max-width:150mm}
    .cover .sous{font-size:14pt;color:#334155;margin:0 0 12mm}
    .cover .illus{max-width:120mm;max-height:85mm;object-fit:contain;margin:0 0 14mm;border:1px solid #e2e8f0;border-radius:4px}
    .cover .meta{font-size:12pt;color:#475569;line-height:2}
    h2{font-size:14pt;color:#1f3864;border-bottom:2px solid #c7d2fe;padding-bottom:2px;margin:9mm 0 3mm;break-after:avoid}
    h3{font-size:12pt;color:#1f3864;margin:6mm 0 2mm;break-after:avoid}
    p{margin:0 0 2.5mm}p.b{font-weight:700}
    ul{margin:0 0 3mm 6mm}li{margin:0 0 1mm}
    .champ{margin:0 0 3mm}.champ .lab{font-weight:700;color:#1f3864;font-size:11pt}.champ .li{margin-left:4mm}
    p.q{font-weight:600;margin:4mm 0 0;break-after:avoid}
    .rep{height:20mm;border:1px solid #cbd5e1;border-radius:3px;margin:2mm 0 0}
    table.grille{width:100%;border-collapse:collapse;margin:0 0 4mm;break-inside:avoid}
    .grille th,.grille td{border:1px solid #94a3b8;padding:3px 6px;font-size:10.5pt}
    .grille th{background:#1f3864;color:#fff;font-weight:600}
    .grille th:not(:first-child),.grille td:not(:first-child){width:12mm;text-align:center}
    .pb{break-after:page}`;
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${esc(suj.titre)}</title><style>${css}</style></head><body>${progBlocsHtml(suj.blocs, logoUrl)}</body></html>`;
  const w = window.open("", "_blank");
  if(!w){ alert("Autorisez les fenêtres pop-up pour générer le PDF."); return; }
  w.document.open(); w.document.write(html); w.document.close();
  const go = () => { try { w.focus(); w.print(); } catch(e){} };
  if(w.document.readyState === "complete") setTimeout(go, 300); else w.onload = () => setTimeout(go, 300);
}

/* ---- Word (.docx) ---- */
function progPngDims(b){
  try { const w = (b[16] << 24 | b[17] << 16 | b[18] << 8 | b[19]) >>> 0, h = (b[20] << 24 | b[21] << 16 | b[22] << 8 | b[23]) >>> 0;
    if(w && h && w < 1e5 && h < 1e5) return { w, h }; } catch(e){}
  return { w: 300, h: 120 };
}
function progBlocsDocx(blocs, logo, illus){
  const run = (s, o) => { o = o || {}; return `<w:r><w:rPr>${o.b ? "<w:b/>" : ""}${o.i ? "<w:i/>" : ""}${o.sz ? `<w:sz w:val="${o.sz}"/><w:szCs w:val="${o.sz}"/>` : ""}${o.color ? `<w:color w:val="${o.color}"/>` : ""}</w:rPr><w:t xml:space="preserve">${esc(s || "")}</w:t></w:r>`; };
  /* Interligne simple (line 240, auto) et « après » nul par défaut, pour un document compact. */
  const para = (inner, o) => { o = o || {};
    const sp = `<w:spacing${o.spB ? ` w:before="${o.spB}"` : ""} w:after="${o.spA != null ? o.spA : 0}" w:line="240" w:lineRule="auto"/>`;
    return `<w:p><w:pPr>${o.align ? `<w:jc w:val="${o.align}"/>` : ""}${sp}</w:pPr>${inner}</w:p>`; };
  const pb = `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;
  /* Un dessin « inline » centré, pour une image embarquée (rId). */
  const dessin = (rId, cx, cy, picId, nom) => `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="240"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${picId}" name="${nom}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${picId}" name="${nom}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  const lcx = 1080000, ldims = logo ? progPngDims(logo) : { w: 3, h: 1 }, lcy = Math.round(lcx * ldims.h / ldims.w);
  const imgLogo = () => dessin("rId1", lcx, lcy, 1, "logo");
  let imgIllus = () => "";
  if(illus && illus.bytes){ const maxW = 3300000, maxH = 2500000;      // ~3,5 × 2,6 pouces
    const k = Math.min(maxW / (illus.w || 4), maxH / (illus.h || 3));
    const cx = Math.max(1, Math.round((illus.w || 4) * k)), cy = Math.max(1, Math.round((illus.h || 3) * k));
    imgIllus = () => dessin("rId2", cx, cy, 2, "illustration"); }
  const bord = `<w:tblBorders><w:top w:val="single" w:sz="4" w:color="94A3B8"/><w:left w:val="single" w:sz="4" w:color="94A3B8"/><w:bottom w:val="single" w:sz="4" w:color="94A3B8"/><w:right w:val="single" w:sz="4" w:color="94A3B8"/><w:insideH w:val="single" w:sz="4" w:color="94A3B8"/><w:insideV w:val="single" w:sz="4" w:color="94A3B8"/></w:tblBorders>`;
  const W0 = 6800, WN = 700, totalW = W0 + WN * 4;
  const cell = (txt, w, o) => { o = o || {}; return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${o.sh ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.sh}"/>` : ""}<w:vAlign w:val="center"/></w:tcPr>${para(run(txt, { b: o.b, sz: o.sz || 18, color: o.color }), { align: o.align, spA: 0 })}</w:tc>`; };
  const grille = comps => comps.map(c => {
    const head = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${cell("Indicateurs d'évaluation", W0, { b: true, sh: "1F3864", color: "FFFFFF" })}${["TI", "I", "S", "TS"].map(h => cell(h, WN, { b: true, sh: "1F3864", color: "FFFFFF", align: "center" })).join("")}</w:tr>`;
    const rows = c.criteres.map(cr => `<w:tr>${cell(cr, W0)}${[0, 0, 0, 0].map(() => cell("", WN)).join("")}</w:tr>`).join("");
    return para(run(c.label, { b: true, sz: 24, color: "1F3864" }), { spB: 160, spA: 60 })
      + `<w:tbl><w:tblPr><w:tblW w:w="${totalW}" w:type="dxa"/>${bord}</w:tblPr><w:tblGrid><w:gridCol w:w="${W0}"/><w:gridCol w:w="${WN}"/><w:gridCol w:w="${WN}"/><w:gridCol w:w="${WN}"/><w:gridCol w:w="${WN}"/></w:tblGrid>${head}${rows}</w:tbl>`;
  }).join("");
  const body = blocs.map(bl => {
    switch(bl.t){
      case "cover": return (logo ? imgLogo() : "") + para(run(bl.titre, { b: true, sz: 48, color: "1F3864" }), { align: "center", spA: 120 })
        + para(run(bl.sous, { sz: 28, color: "334155" }), { align: "center", spA: (illus && illus.bytes) ? 200 : 360 })
        + (illus && illus.bytes ? imgIllus() : "")
        + bl.meta.map(m => para(run(m, { sz: 24 }), { align: "center", spA: 120 })).join("");
      case "pb": return pb;
      case "h2": return para(run(bl.x, { b: true, sz: 28, color: "1F3864" }), { spB: 160, spA: 40 });
      case "p": return para(run(bl.x, { b: bl.b, sz: 22 }), { spA: 40 });
      case "ul": return bl.items.map(i => para(run("•  " + i, { sz: 22 }), { spA: 20 })).join("");
      case "champ": return para(run(bl.label, { b: true, sz: 22, color: "1F3864" }), { spB: 80, spA: 0 })
        + bl.lignes.map(l => para(run("–  " + l, { sz: 22 }), { spA: 0 })).join("");
      case "q": return para(run("▢  " + bl.x, { b: true, sz: 22 }), { spB: 120, spA: 300 });
      case "grille": return grille(bl.comps);
      default: return "";
    }
  }).join("");
  const sect = `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}${sect}</w:body></w:document>`;
}
async function progSujetWord(sc){
  const suj = progSujetBlocs(sc);
  let logo = null;
  try { const r = await fetch("logo.png"); if(r.ok) logo = new Uint8Array(await r.arrayBuffer()); } catch(e){}
  /* Illustration du scénario : décodée en octets JPEG + dimensions, pour la page de garde. */
  let illus = null;
  const iu = (typeof imgSrc === "function") ? imgSrc(sc.image) : "";
  if(iu){ try {
    const bin = atob(iu.slice(iu.indexOf(",") + 1)), arr = new Uint8Array(bin.length);
    for(let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
    const d = await new Promise(res => { const im = new Image();
      im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => res({ w: 4, h: 3 }); im.src = iu; });
    illus = { bytes: arr, w: d.w, h: d.h };
  } catch(e){ illus = null; } }
  const ctypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const drels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${logo ? `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/>` : ""}${illus ? `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/illustration.jpeg"/>` : ""}</Relationships>`;
  const files = {
    "[Content_Types].xml": ctypes,
    "_rels/.rels": rels,
    "word/_rels/document.xml.rels": drels,
    "word/document.xml": progBlocsDocx(suj.blocs, logo, illus)
  };
  if(logo) files["word/media/logo.png"] = logo;
  if(illus) files["word/media/illustration.jpeg"] = illus.bytes;
  download(suj.nom + ".docx", zipStore(files), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
}

/* ---- Export .scpro (réimportable dans l'application) ----
   Inverse de progScproToTP : on reconstruit le JSON au format CPRO et on le
   préfixe d'une empreinte neutre. Le logiciel CPRO ne relira pas ce fichier
   (sa signature est produite par son serveur) ; cette appli, si. */
const PROG_SCPRO_EMPREINTE = "000000000000000000000000000000000000000000000000"; // 48 car., neutre
function progScnVersScpro(sc){
  const bloc = { liste: [] };
  (sc.comps || []).forEach(c => {
    const m = /^C(\d+)$/.exec(c); if(!m) return; const n = +m[1]; if(n < 1 || n > 13) return;
    const code = "AA" + String.fromCharCode(64 + n) + "A";
    if(!bloc.liste.includes(code)){ bloc.liste.push(code); bloc[code] = ((sc.criteres || {})[c] || []).slice(); }
  });
  const taches = (sc.taches || []).map(t => { const m = /^T\s*(\d+)-(\d+)$/.exec(t); return m ? "ZZ" + String.fromCharCode(64 + +m[1]) + String.fromCharCode(64 + +m[2]) : null; }).filter(Boolean);
  return { titre: sc.titre || "", problematique: sc.pb || "", description: sc.mise || "",
    connaissancesassociees: sc.savoirs || "", materielsinuse: sc.mat || "",
    liensassocies: sc.liens || "", ressources: sc.ress || "",
    competences: { competences: bloc, taches, domainechoice: (sc.secteurs || []).slice() } };
}
function progScnExportScpro(sc){
  const payload = PROG_SCPRO_EMPREINTE + JSON.stringify(progScnVersScpro(sc));
  const bytes = new TextEncoder().encode(payload);
  let bin = ""; for(let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const nom = (typeof safe === "function" ? safe(sc.titre || "scenario") : "scenario");
  download(nom + ".scpro", btoa(bin), "application/octet-stream");
}

/* Branchements (une fois, depuis wire()). Tout passe par délégation sur #progView. */
function progWire(){
  const sw = $("#viewSwitch"), v = $("#progView"); if(!sw || !v) return;
  sw.addEventListener("click", e => { const b = e.target.closest("[data-vue]"); if(!b) return;
    if(progVue !== b.dataset.vue){ progVue = b.dataset.vue; closeDrawer(); render(); } });
  const idDe = el => { const m = el.closest("[data-seq-id]"); if(m) return m.dataset.seqId; const s = el.closest(".pg-carte"); return s ? s.dataset.id : null; };
  const fermerFenetre = () => { if(progScnModal){ progScnModal = null; renderProgression(); } };
  const basculer = id => { if(progOuvertes.has(id)) progOuvertes.delete(id); else progOuvertes.add(id); renderProgression(); };
  v.addEventListener("click", e => {
    const t = e.target;
    if(t.closest("[data-scn-close]") || t.hasAttribute("data-scn-overlay")){ fermerFenetre(); return; }
    const ouvrir = t.closest("[data-scn-ouvrir]");
    if(ouvrir){ const id = idDe(ouvrir); if(id != null){ progScnModal = { id, i: +ouvrir.dataset.scnOuvrir }; renderProgression(); } return; }
    const delT = t.closest("[data-del-tache]");
    if(delT){ const id = idDe(delT), i = +delT.dataset.scn, code = delT.dataset.delTache;
      progScnMaj(id, i, sc => { sc.taches = (sc.taches || []).filter(x => x !== code); }); renderProgression(); return; }
    const delC = t.closest("[data-del-comp]");
    if(delC){ const id = idDe(delC), i = +delC.dataset.scn, code = delC.dataset.delComp;
      progScnMaj(id, i, sc => { sc.comps = (sc.comps || []).filter(x => x !== code); if(sc.criteres) delete sc.criteres[code]; }); renderProgression(); return; }
    const act = t.closest("[data-pg-act]");
    if(act){
      const quoi = act.dataset.pgAct, id = idDe(act);
      if(quoi === "imprimer") progImprimer();
      else if(quoi === "pdf") progPdf();
      else if(quoi === "word") progWord();
      else if(quoi === "importTP" && id) progChoisirFichiers(id);
      else if(quoi === "ajouterFichiers" && id) progChoisirRessources(id, +act.dataset.i);
      else if(quoi === "retirerFichier" && id) progRetirerFichier(id, +act.dataset.i, act.dataset.fid);
      else if(quoi === "retirerImage" && id) progDefinirImage(id, +act.dataset.i, null);
      else if(quoi === "creerScenario" && id){ const ni = progScnNouveau(id); progScnModal = { id, i: ni }; renderProgression(); }
      else if(quoi === "toggleFait" && id){ progScnMaj(id, +act.dataset.i, sc => { sc.fait = !sc.fait; }); renderProgression(); }
      else if((quoi === "sujetWord" || quoi === "sujetPrint" || quoi === "exportScpro") && id){
        const it = progItem(plan, id), sc = it && it.tps && it.tps[+act.dataset.i];
        if(sc){ if(quoi === "sujetWord") progSujetWord(sc); else if(quoi === "sujetPrint") progSujetImprimer(sc); else progScnExportScpro(sc); } }
      else if(quoi === "retirerTP" && id){ const i = +act.dataset.i;
        if(window.confirm("Supprimer ce scénario ?")){ progEcrire(id, it => { if(it.tps){ it.tps.splice(i, 1); if(!it.tps.length) delete it.tps; } }); progScnModal = null; renderProgression(); } }
      else if(quoi === "deplier"){ if(progOuvertes.size) progOuvertes.clear(); else progSequences(plan, activeYear).forEach(a => progOuvertes.add(a.id)); renderProgression(); }
      else if(quoi === "reprendre" && id){
        const a = progSequences(plan, activeYear).find(x => x.id === id); if(!a || !progPeutSeq(a)) return;
        const comps = progCompsDe(plan, activeYear, a); let n = 0;
        progEcrire(id, it => { it.niveaux = it.niveaux || {}; comps.forEach(c => { const av = progPrecedent(plan, activeYear, a, c); if(av && !it.niveaux[c]){ it.niveaux[c] = av; n++; } }); });
        renderProgression(); toast(n + " niveau" + (n > 1 ? "x repris" : " repris") + " — ajustez ceux qui doivent monter.");
      }
      return;
    }
    const illus = t.closest("[data-pg-illus]");
    if(illus){ const id = idDe(illus), i = +illus.dataset.scn;
      const sc = (progItem(plan, id).tps || [])[i];
      if(progModifiable() && sc && !(typeof imgSrc === "function" && imgSrc(sc.image))) progChoisirImage(id, i);
      return; }
    const cel = t.closest(".pg-cel");
    if(cel){ const a = progSequences(plan, activeYear).find(x => x.id === cel.dataset.sy); if(!a || !progPeutSeq(a)) return;
      const n = (progItem(plan, a.id).niveaux || {})[cel.dataset.c] || 0;
      if(progFixerNiveau(a.id, cel.dataset.c, n >= 4 ? 0 : n + 1)) renderProgression(); return; }
    const bn = t.closest(".pg-btns button");
    if(bn){ const id = idDe(bn), code = bn.closest(".pg-nv").dataset.c, n = +bn.dataset.n;
      const a = progSequences(plan, activeYear).find(x => x.id === id); if(!progPeutSeq(a)) return;
      const cur = (progItem(plan, id).niveaux || {})[code] || 0;
      if(progFixerNiveau(id, code, cur === n ? 0 : n)) renderProgression(); return; }
    const tete = t.closest("[data-pg-bascule]"); if(tete) basculer(idDe(tete));
  });
  v.addEventListener("keydown", e => {
    if(e.key === "Escape" && progScnModal){ e.preventDefault(); fermerFenetre(); return; }
    const carte = e.target.closest && e.target.closest("[data-scn-ouvrir]");
    if(carte && e.target === carte && (e.key === "Enter" || e.key === " ")){ e.preventDefault(); const id = idDe(carte); if(id != null){ progScnModal = { id, i: +carte.dataset.scnOuvrir }; renderProgression(); } return; }
    const tete = e.target.closest && e.target.closest("[data-pg-bascule]");
    if(tete && e.target === tete && (e.key === "Enter" || e.key === " ")){ e.preventDefault(); basculer(idDe(tete)); } });
  /* Illustration d'un scénario : coller (Ctrl+V sur la zone) ou déposer une image. */
  v.addEventListener("paste", e => {
    const zone = e.target.closest && e.target.closest("[data-pg-illus]"); if(!zone || !progModifiable()) return;
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for(const it of items){ if(it.type && it.type.indexOf("image") === 0){ const f = it.getAsFile();
      if(f){ e.preventDefault(); const id = idDe(zone), i = +zone.dataset.scn; progImageDepuisFichier(f, url => progDefinirImage(id, i, url)); return; } } }
  });
  v.addEventListener("dragover", e => { if(e.target.closest && e.target.closest("[data-pg-illus]")) e.preventDefault(); });
  v.addEventListener("drop", e => {
    const zone = e.target.closest && e.target.closest("[data-pg-illus]"); if(!zone || !progModifiable()) return;
    e.preventDefault();
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if(f){ const id = idDe(zone), i = +zone.dataset.scn; progImageDepuisFichier(f, url => progDefinirImage(id, i, url)); }
  });
  v.addEventListener("input", e => {
    const t = e.target; if(!t.dataset || t.dataset.scn === undefined) return;   // saisie d'un scénario
    const id = idDe(t); if(!id) return; const i = +t.dataset.scn;
    if(t.dataset.f !== undefined) progScnMaj(id, i, sc => { sc[t.dataset.f] = t.value; });
    else if(t.dataset.crit !== undefined) progScnMaj(id, i, sc => { sc.criteres = sc.criteres || {}; sc.criteres[t.dataset.crit] = progLignes(t.value); });
    else return;
    if(t.tagName === "TEXTAREA") progAjusterHauteur(t);
  });
  v.addEventListener("change", e => {
    const t = e.target;
    if(t.matches("[data-pg-ref]")){
      if(refuseContent("la ligne des séquences") || !progModifiable()){ renderProgression(); return; }
      const pr = plan.progression = plan.progression && typeof plan.progression === "object" ? plan.progression : {};
      pr.lignes = pr.lignes || {}; pr.items = pr.items || {}; pr.lignes[activeYear] = t.value;
      persistDebounced(); renderProgression(); return;
    }
    if(t.matches("[data-pg-plus]") && t.value){ const id = idDe(t), code = t.value;
      const a = progSequences(plan, activeYear).find(x => x.id === id); if(!progPeutSeq(a)){ renderProgression(); return; }
      progEcrire(id, it => { it.plus = it.plus || []; if(!it.plus.includes(code)) it.plus.push(code); });
      renderProgression(); return; }
    /* --- scénarios --- */
    if(t.dataset && t.dataset.scn !== undefined){
      const id = idDe(t), i = +t.dataset.scn; if(!id) return;
      if(t.dataset.sec !== undefined){ const L = t.dataset.sec;
        progScnMaj(id, i, sc => { sc.secteurs = sc.secteurs || []; if(t.checked){ if(!sc.secteurs.includes(L)) sc.secteurs.push(L); } else sc.secteurs = sc.secteurs.filter(x => x !== L); });
        return; }
      if(t.dataset.addTache !== undefined && t.value){ const code = t.value;
        progScnMaj(id, i, sc => { sc.taches = sc.taches || []; if(!sc.taches.includes(code)) sc.taches.push(code);
          sc.taches.sort((a, b) => refOf(plan).taches.findIndex(x => x.code === a) - refOf(plan).taches.findIndex(x => x.code === b)); });
        renderProgression(); return; }
      if(t.dataset.addComp !== undefined && t.value){ const code = t.value;
        progScnMaj(id, i, sc => { sc.comps = sc.comps || []; if(!sc.comps.includes(code)) sc.comps.push(code); sc.criteres = sc.criteres || {}; if(!sc.criteres[code]) sc.criteres[code] = []; });
        renderProgression(); return; }
    }
  });
}
