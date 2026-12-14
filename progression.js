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

/* ---------- Droits ---------- */
function progVisible(id){
  id = id || (DB && DB.currentId);
  const m = DB && DB.meta && DB.meta[id];
  return !!(DB && DB.plans[id] && m && (m.canEdit || m.shared));
}
function progModifiable(){ return !!plan && canEditCurrent(); }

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
function progStatut(it, prevues){
  const scn = ((it.tps || []).length);
  const nv = it.niveaux || {};
  const notes = Object.keys(nv).length;
  if(!scn && !notes) return "vide";
  const tout = prevues.length ? prevues.every(c => nv[c]) : notes > 0;
  return scn && tout ? "complete" : "encours";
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
  const completes = seqs.filter(a => progStatut(progItem(p, a.id), progPrevues(p, yi, a)) === "complete").length;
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
    <div class="tabs"><button class="tab${progOnglet === "seq" ? " active" : ""}" data-pg-onglet="seq">Séquences</button><button class="tab${progOnglet === "synth" ? " active" : ""}" data-pg-onglet="synth">Synthèse des compétences</button></div>
    <div class="pg-avance" title="Une séquence est complète quand elle a au moins un scénario et un niveau pour chaque compétence prévue au plan"><span class="pg-jauge"><i style="width:${pct}%"></i></span><span id="pgAvanceTxt">${progTexteAvance(b)}</span></div>
    <div class="spacer"></div>${choix}
    ${progOnglet === "seq" && b.total ? `<button data-pg-act="deplier">${progOuvertes.size ? "Tout replier" : "Tout déplier"}</button>` : ""}
    <button data-pg-act="imprimer" title="Imprimer ou enregistrer en PDF">🖨 Imprimer</button>
  </div>
  <div class="pg-legende"><span>Niveau attendu en fin de séquence :</span>${
    PROG_NIVEAUX.map(n => `<span class="pg-lg" title="${esc(n.aide)}"><b class="nv${n.n}">${n.n}</b>${esc(n.nom)}</span>`).join("")}
    ${progModifiable() ? "" : `<span class="pg-lecture">🔒 Lecture seule</span>`}</div>`;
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

function progHtmlCarte(a, y){
  const it = progItem(plan, a.id), comps = progCompsDe(plan, activeYear, a), prevues = progPrevues(plan, activeYear, a);
  const st = progStatut(it, prevues), s = progSemaines(y, a), ouverte = progOuvertes.has(a.id), edit = progModifiable() && !progImpr;
  const mini = comps.filter(c => (it.niveaux || {})[c]).map(c => `<b class="nv${it.niveaux[c]}" title="${esc(compLabel(c))}">${esc(c)} ${it.niveaux[c]}</b>`).join("");
  const profs = (a.teachers || []).map(id => teacherById(id)).filter(Boolean)
    .map(t => `<span class="pg-prof" style="background:${esc(t.color || "#64748b")}" title="${esc(t.name)}">${esc(teacherInitials(t.name))}</span>`).join("");
  let corps = "";
  if(ouverte){
    const ctx = progContexte(plan, activeYear, a);
    corps = `<div class="pg-corps">
      ${ctx.length ? `<details class="pg-contexte"><summary>Ce que le plan prévoit sur ces semaines (${ctx.length} ligne${ctx.length > 1 ? "s" : ""})</summary><dl>${
        ctx.map(c => `<dt>${esc(c.label)}</dt><dd>${c.textes.map(esc).join("<br>")}</dd>`).join("")}</dl></details>` : ""}
      <div class="pg-cols">
        <div class="pg-main">${edit ? progHtmlScnEditor(it) : progHtmlTP(it, false)}</div>
        ${progHtmlNiveaux(a, comps, it, edit)}
      </div></div>`;
  }
  const sous = (it.tps && it.tps[0] && it.tps[0].titre) || "";
  return `<section class="pg-carte st-${st}${ouverte ? " ouverte" : ""}" data-id="${esc(a.id)}" style="--c:${esc(a.color || "#94a3b8")}">
    <header data-pg-bascule tabindex="0" role="button" aria-expanded="${ouverte}">
      <span class="pg-chevron">${ouverte ? "▾" : "▸"}</span>
      <span class="pg-sem">${esc(s.sem)}<small>${esc(s.dates)}</small></span>
      <span class="pg-titre">${esc(progTitre(a))}${!ouverte && sous ? `<small>${esc(sous)}</small>` : ""}</span>
      ${profs ? `<span class="pg-profs">${profs}</span>` : ""}
      ${!ouverte && mini ? `<span class="pg-mini">${mini}</span>` : ""}
      <span class="pg-etat">${PROG_ETATS[st]}</span>
    </header>${corps}</section>`;
}

function progHtmlSequences(){
  const y = plan.years[activeYear];
  return `<div class="pg-fil">${progFil(plan, activeYear).map(e => {
    if(e.type === "periode") return `<div class="pg-periode" style="background:${esc(e.couleur || "#e2e8f0")};color:${textOn(e.couleur || "#e2e8f0")}">${esc(progTitre(e.a))}</div>`;
    if(e.type === "jalon"){ const s = progSemaines(y, e.a); return `<div class="pg-jalon"><span class="pg-sem">${esc(s.sem)}<small>${esc(s.dates)}</small></span><span>${esc(progTitre(e.a))}</span></div>`; }
    return progHtmlCarte(e.a, y);
  }).join("")}</div>`;
}

function progHtmlSynthese(){
  const y = plan.years[activeYear], seqs = progSequences(plan, activeYear), edit = progModifiable();
  const parSeq = seqs.map(a => ({ a, comps: new Set(progCompsDe(plan, activeYear, a)), prevues: new Set(progPrevues(plan, activeYear, a)), it: progItem(plan, a.id) }));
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
      return `<td><button type="button" class="pg-cel${n ? " nv" + n : ""}${prevue ? " prevue" : ""}${baisse ? " baisse" : ""}" data-sy="${esc(s.a.id)}" data-c="${esc(c.code)}" title="${esc(titre)}"${edit ? "" : " disabled"}>${n || ""}${baisse ? "<i>▼</i>" : ""}</button></td>`;
    }).join("");
    return `<tr><th class="c0" title="${esc(compLabel(c.code))}"><b>${esc(c.code)}</b><span>${esc(c.label)}</span>${c.ep && !/TNE/.test(c.ep) ? `<i>${esc(c.ep)}</i>` : ""}</th>${cases}<td class="vise">${max ? `<b class="nv${max}">${max}</b>` : "—"}${manque ? `<small title="Séquences où la compétence est prévue au plan sans niveau">${manque} à renseigner</small>` : ""}</td></tr>`;
  }).join("");
  return `<p class="pg-aide">${edit ? "Cliquez une case pour faire défiler le niveau : vide → 1 → 2 → 3 → 4 → vide. " : ""}Contour pointillé : compétence prévue au plan pour cette séquence. ▼ : niveau plus bas qu'à la séquence précédente.</p>
    <div class="pg-synth-cadre"><table class="pg-synth"><thead><tr><th class="c0">Compétence</th>${tete}<th>Visé en fin d'année</th></tr></thead><tbody>${corps}</tbody></table></div>`;
}

function renderProgression(){
  const v = $("#progView"); if(!v || !plan) return;
  const haut = v.scrollTop, seqs = progSequences(plan, activeYear);
  let h = progHtmlBarre();
  if(!seqs.length) h += `<div class="pg-vide"><h3>Aucune séquence pour cette année</h3><p class="hint">Une séquence correspond à une case d'une ligne du plan (par exemple « Thématiques » ou « Séquence »). ${canContent() ? "Choisissez cette ligne en haut à droite, ou créez d'abord des cases dans le plan." : "Demandez au responsable du plan de choisir cette ligne."}</p></div>`;
  else h += progOnglet === "synth" ? progHtmlSynthese() : progHtmlSequences();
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
  const avant = new Set(progOuvertes), onglet = progOnglet;
  if(onglet === "seq") progSequences(plan, activeYear).forEach(a => progOuvertes.add(a.id));
  progImpr = true; renderProgression();
  const t = $("#progTitreImpr"); if(t) t.textContent = "Progression — " + plan.name + " — " + plan.years[activeYear].label;
  document.body.classList.add("print-prog");
  const fin = () => { document.body.classList.remove("print-prog"); progImpr = false; progOuvertes.clear(); avant.forEach(id => progOuvertes.add(id)); renderProgression(); window.removeEventListener("afterprint", fin); };
  window.addEventListener("afterprint", fin);
  window.print();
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
  return { src: String(src || "").slice(0, 120), titre: String(j.titre || "").trim(),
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
/* Bloc d'un scénario en lecture seule : reprend les rubriques et les intitulés de CPRO. */
function progHtmlTP(it, edit){
  const tps = (it && it.tps) || []; if(!tps.length) return `<p class="hint">Aucun scénario.</p>`;
  const lignes = s => progLignesHtml(s);
  const rub = (titre, contenu) => contenu ? `<div class="pg-rub"><h5>${titre}</h5><div>${contenu}</div></div>` : "";
  return `<div class="pg-tps"><h4>Scénarios <span>${tps.length}</span></h4>` + tps.map((tp, i) => {
    const cs = (tp.comps || []).map(c => `<i class="nv0" title="${esc(compLabel(c))}">${esc(c)}</i>`).join("");
    const cr = Object.entries(tp.criteres || {});
    const secteur = (tp.secteurs || []).map(L => `<span title="${esc(PROG_SECTEURS[L][0])}">${esc(PROG_SECTEURS[L][1])}</span>`).join("<br>");
    const liaison = (cr.length ? `<dl class="pg-tp-cr">${cr.map(([c, ts]) => `<dt title="${esc(compLabel(c))}">${esc(c)}</dt><dd>${ts.map(esc).join("<br>")}</dd>`).join("")}</dl>` : "")
      + (tp.taches && tp.taches.length ? `<p class="pg-tp-t">Tâches : ${tp.taches.map(t => `<span title="${esc(tacheLabel(t))}">${esc(t)}</span>`).join(", ")}</p>` : "");
    return `<details class="pg-tp" open><summary><span class="pg-tp-ti">${esc(tp.titre || "(sans titre)")}</span>${cs ? `<span class="pg-tp-cs">${cs}</span>` : ""}${edit ? `<button type="button" class="pg-tp-x" data-pg-act="retirerTP" data-i="${i}" title="Retirer ce TP de la séquence">✕</button>` : ""}</summary>
      <div class="pg-tp-body">
        ${rub("Secteur(s) d'activité", secteur)}
        ${rub("Description du contexte / Mise en situation professionnelle", lignes(tp.mise))}
        ${rub("Problématique liée au métier / Missions à réaliser", lignes(tp.pb))}
        ${rub("Liaison avec le référentiel", liaison)}
        ${rub("Connaissances associées", lignes(tp.savoirs))}
        ${rub("Matériels et/ou logiciels utilisés", lignes(tp.mat))}
        ${rub("Liens associés au scénario", lignes(tp.liens))}
        ${rub("Espace(s) de formation", lignes(tp.ress))}
      </div>
    </details>`;
  }).join("") + `</div>`;
}

/* ---------- Scénarios éditables (créés dans l'appli ou importés) ---------- */
function progScnVide(){
  return { src: "scn_" + Math.random().toString(36).slice(2, 8), titre: "", secteurs: [],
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

/* Éditeur de scénarios « façon CPRO » (mode édition). */
function progHtmlScnEditor(it){
  const scns = (it && it.tps) || [];
  const compsRef = refOf(plan).comps, tachesRef = refOf(plan).taches, ordre = compsRef.map(c => c.code);
  const body = scns.map((sc, i) => {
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
        <button type="button" class="pg-scn-x" data-pg-act="retirerTP" data-i="${i}" title="Supprimer ce scénario">🗑</button>
      </div>
      <div class="pg-scn-body">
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
      </div>
    </div>`;
  }).join("");
  return `<div class="pg-tps"><div class="pg-scn-bar"><h4>Scénarios <span>${scns.length}</span></h4>
      <div class="pg-scn-actions"><button type="button" data-pg-act="creerScenario">＋ Créer un scénario</button><button type="button" data-pg-act="importTP">⬇ Importer (.scpro)</button></div></div>
    ${body || `<p class="hint">Aucun scénario. Créez-en un, ou importez un fichier .scpro de CPRO.</p>`}</div>`;
}

/* Branchements (une fois, depuis wire()). Tout passe par délégation sur #progView. */
function progWire(){
  const sw = $("#viewSwitch"), v = $("#progView"); if(!sw || !v) return;
  sw.addEventListener("click", e => { const b = e.target.closest("[data-vue]"); if(!b) return;
    if(progVue !== b.dataset.vue){ progVue = b.dataset.vue; closeDrawer(); render(); } });
  const idDe = el => { const s = el.closest(".pg-carte"); return s ? s.dataset.id : null; };
  const basculer = id => { if(progOuvertes.has(id)) progOuvertes.delete(id); else progOuvertes.add(id); renderProgression(); };
  v.addEventListener("click", e => {
    const t = e.target;
    const og = t.closest("[data-pg-onglet]"); if(og){ progOnglet = og.dataset.pgOnglet; renderProgression(); return; }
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
      else if(quoi === "importTP" && id) progChoisirFichiers(id);
      else if(quoi === "creerScenario" && id){ progScnNouveau(id); renderProgression(); }
      else if(quoi === "retirerTP" && id){ const i = +act.dataset.i; progEcrire(id, it => { if(it.tps){ it.tps.splice(i, 1); if(!it.tps.length) delete it.tps; } }); renderProgression(); }
      else if(quoi === "deplier"){ if(progOuvertes.size) progOuvertes.clear(); else progSequences(plan, activeYear).forEach(a => progOuvertes.add(a.id)); renderProgression(); }
      else if(quoi === "reprendre" && id){
        const a = progSequences(plan, activeYear).find(x => x.id === id); if(!a) return;
        const comps = progCompsDe(plan, activeYear, a); let n = 0;
        progEcrire(id, it => { it.niveaux = it.niveaux || {}; comps.forEach(c => { const av = progPrecedent(plan, activeYear, a, c); if(av && !it.niveaux[c]){ it.niveaux[c] = av; n++; } }); });
        renderProgression(); toast(n + " niveau" + (n > 1 ? "x repris" : " repris") + " — ajustez ceux qui doivent monter.");
      }
      return;
    }
    const cel = t.closest(".pg-cel");
    if(cel){ const a = progSequences(plan, activeYear).find(x => x.id === cel.dataset.sy); if(!a) return;
      const n = (progItem(plan, a.id).niveaux || {})[cel.dataset.c] || 0;
      if(progFixerNiveau(a.id, cel.dataset.c, n >= 4 ? 0 : n + 1)) renderProgression(); return; }
    const bn = t.closest(".pg-btns button");
    if(bn){ const id = idDe(bn), code = bn.closest(".pg-nv").dataset.c, n = +bn.dataset.n;
      const cur = (progItem(plan, id).niveaux || {})[code] || 0;
      if(progFixerNiveau(id, code, cur === n ? 0 : n)) renderProgression(); return; }
    const tete = t.closest("[data-pg-bascule]"); if(tete) basculer(idDe(tete));
  });
  v.addEventListener("keydown", e => { const tete = e.target.closest && e.target.closest("[data-pg-bascule]");
    if(tete && e.target === tete && (e.key === "Enter" || e.key === " ")){ e.preventDefault(); basculer(idDe(tete)); } });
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
