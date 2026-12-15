/* ============================================================================
   Rôles d'un collègue sur un plan (table plan_editors, colonne role)
   ----------------------------------------------------------------------------
     lecteur       consulte le plan, même privé ; ne modifie rien
     contributeur  ne modifie que les séquences et bandes où il est le professeur
     editeur       modifie tout le contenu (séquences, bandes, professeurs, police),
                   mais ni les semaines, ni les lignes, ni le nom du plan
     responsable   tout : semaines, lignes, partage, publication, suppression
   Le créateur du plan et les administrateurs sont responsables d'office.

   Le plan voyage en un seul bloc JSON : pour un contributeur ou un éditeur, le
   serveur ne croit donc pas le bloc reçu. Il repart de la version en base et n'y
   reporte que ce que le rôle autorise ; le reste de l'envoi est ignoré.
   ============================================================================ */
'use strict';

const ROLES = ['lecteur', 'contributeur', 'editeur', 'responsable'];
const NIVEAU = { lecteur: 0, contributeur: 1, editeur: 2, responsable: 3 };

const tableau = v => (Array.isArray(v) ? v : []);
const objet = v => !!v && typeof v === 'object' && !Array.isArray(v);

/* Identifiants, dans ce plan, du professeur qui porte cette adresse e-mail. */
function mesIdentifiants(plan, email) {
  const moi = String(email || '').trim().toLowerCase();
  if (!moi) return [];
  return tableau(plan && plan.teachers)
    .filter(t => objet(t) && String(t.email || '').trim().toLowerCase() === moi && t.id)
    .map(t => t.id);
}
/* Progression pédagogique (plan.progression) : document de travail de l'équipe du plan.
   - Qui a un rôle sur le plan (lecteur compris) la lit ; les autres comptes, qui ne
     voient le plan que parce qu'il est publié, ne la reçoivent pas (sansProgression).
   - Contributeur, éditeur et responsable la modifient : elle suit donc l'envoi. */
function sansProgression(data) {
  if (!objet(data) || !('progression' in data)) return data;
  const copie = Object.assign({}, data);
  delete copie.progression;
  return copie;
}
/* Fusion fine de la progression, appliquée à TOUS les rôles (voir le handler PUT) :
   - champs communs d'une séquence (objectif, savoirs, évaluations, niveaux, compétences
     ajoutées) : modifiables par un professeur DÉSIGNÉ sur cette séquence (a.teachers),
     ou par un éditeur / responsable (niveau >= 2) ;
   - scénarios (tps) : chacun appartient à son auteur (sc.auteur = e-mail du créateur).
     Seul l'auteur modifie ou retire le sien ; les scénarios des autres sont intouchables.
     Un scénario sans auteur (donnée ancienne) est traité comme « commun » à la séquence.
   On repart toujours de la version en base : rien de reçu ne peut écraser le bien d'autrui. */
const CHAMPS_SEQ = ['objectif', 'savoirs', 'evalDiag', 'evalForm', 'evalSom', 'remediation', 'ajustements'];

function activitesParId(data) {
  const m = new Map();
  tableau(data && data.years).forEach(y => tableau(y && y.rows).forEach(r =>
    tableau(r && r.activities).forEach(a => { if (objet(a) && a.id && !m.has(a.id)) m.set(a.id, a); })));
  return m;
}
function fusionScenarios(anciens, recus, email, peutSeq) {
  const jeControle = sc => { const a = String((sc && sc.auteur) || '').toLowerCase(); return a ? a === email : peutSeq; };
  // Clé d'un scénario : son src s'il en a un, sinon une signature auteur+titre
  // (données anciennes sans src). Ainsi un scénario sans src n'est jamais perdu
  // lors de la fusion (il était auparavant ignoré, donc supprimé).
  const cle = sc => sc.src ? 's:' + sc.src : 'n:' + String(sc.auteur || '').toLowerCase() + '|' + String(sc.titre || '').trim();
  const parCle = new Map();
  anciens.forEach(sc => { if (objet(sc)) { const k = cle(sc); if (!parCle.has(k)) parCle.set(k, sc); } });
  const res = [], pris = new Set();
  recus.forEach(sc => {
    if (!objet(sc)) return;
    const k = cle(sc); if (pris.has(k)) return;
    const anc = parCle.get(k);
    if (!anc) { if (email && String(sc.auteur || '').toLowerCase() === email) { res.push(sc); pris.add(k); } }  // nouveau : seulement le mien
    else { res.push(jeControle(anc) ? sc : anc); pris.add(k); }
  });
  anciens.forEach(sc => {
    if (!objet(sc)) return;
    const k = cle(sc); if (pris.has(k)) return;
    if (!jeControle(sc)) res.push(sc);          // pas à moi : conservé ; à moi et absent de l'envoi : retiré
    pris.add(k);
  });
  return res;
}
function fusionProgression(ancienData, recuData, email, niveau) {
  const avant = objet(ancienData) && objet(ancienData.progression) ? ancienData.progression : null;
  const recu = objet(recuData) && objet(recuData.progression) ? recuData.progression : null;
  if (!recu) return avant || undefined;               // rien reçu (ou mal formé) : on garde l'existant
  const moi = String(email || '').toLowerCase();
  const ids = mesIdentifiants(ancienData, email);
  const acts = activitesParId(ancienData);
  const peutSeq = id => { if (niveau >= 2) return true; const a = acts.get(id); return !!a && tableau(a.teachers).some(t => ids.includes(t)); };
  const lignes = (niveau >= 2 && objet(recu.lignes)) ? recu.lignes : (avant && objet(avant.lignes) ? avant.lignes : (objet(recu.lignes) ? recu.lignes : {}));
  const avantItems = (avant && objet(avant.items)) ? avant.items : {};
  const recuItems = objet(recu.items) ? recu.items : {};
  const items = {};
  for (const id of new Set([...Object.keys(avantItems), ...Object.keys(recuItems)])) {
    const base = objet(avantItems[id]) ? avantItems[id] : {};
    const rec = objet(recuItems[id]) ? recuItems[id] : {};
    const ok = peutSeq(id), src = ok ? rec : base, out = {};
    CHAMPS_SEQ.forEach(f => { if (src[f] !== undefined) out[f] = src[f]; });
    if (src.niveaux !== undefined) out.niveaux = src.niveaux;
    if (src.plus !== undefined) out.plus = src.plus;
    const tps = fusionScenarios(tableau(base.tps), tableau(rec.tps), moi, ok);
    if (tps.length) out.tps = tps;
    if (Object.keys(out).length) items[id] = out;
  }
  return { lignes, items };
}

const estAMoi = (bloc, ids) => objet(bloc) && tableau(bloc.teachers).some(id => ids.includes(id));

/* Éditeur : le contenu vient de l'envoi, la structure reste celle de la base. */
const LIBRE_EDITEUR = ['teachers', 'font', 'fontSize', 'colWidth'];
function fusionEditeur(ancien, recu) {
  const res = Object.assign({}, ancien);
  for (const k of LIBRE_EDITEUR) if (recu[k] !== undefined) res[k] = recu[k];
  const anneesRecues = tableau(recu.years);
  res.years = tableau(ancien.years).map((y, i) => {
    const yr = objet(anneesRecues[i]) ? anneesRecues[i] : null;
    if (!yr) return y;
    const parId = new Map();
    tableau(yr.rows).forEach(r => { if (objet(r) && r.id) parId.set(r.id, r); });
    return Object.assign({}, y, {
      rows: tableau(y.rows).map(r => {
        const rr = parId.get(r.id);
        return rr && Array.isArray(rr.activities) ? Object.assign({}, r, { activities: rr.activities.filter(objet) }) : r;
      }),
      bands: Array.isArray(yr.bands) ? yr.bands.filter(objet) : tableau(y.bands)
    });
  });
  return res;                 // progression traitée à part (fusionProgression)
}

/* Fusionne une liste de blocs rangés dans des « cases » (les lignes d'une année,
   ou la case unique des bandes). Un bloc de la base qui n'est pas à moi reste tel
   quel ; un bloc à moi suit l'envoi (modifié, déplacé, supprimé) ; un bloc nouveau
   n'est accepté que si j'en suis le professeur. */
function fusionBlocs(casesAnciennes, casesRecues, ids) {
  const vieux = new Map();                       // id -> { bloc, c }
  casesAnciennes.forEach((blocs, c) => blocs.forEach(b => { if (objet(b) && b.id && !vieux.has(b.id)) vieux.set(b.id, { bloc: b, c }); }));
  const neufs = new Map();
  casesRecues.forEach((blocs, c) => blocs.forEach(b => { if (objet(b) && b.id && !neufs.has(b.id)) neufs.set(b.id, { bloc: b, c }); }));

  const fin = new Map();                         // id -> { bloc, c } retenu
  for (const [id, v] of vieux) {
    if (!estAMoi(v.bloc, ids)) { fin.set(id, v); continue; }
    const n = neufs.get(id);
    if (!n) continue;                                            // supprimé par son professeur
    fin.set(id, estAMoi(n.bloc, ids) && n.c < casesAnciennes.length ? n : v);
  }
  for (const [id, n] of neufs)
    if (!vieux.has(id) && estAMoi(n.bloc, ids) && n.c < casesAnciennes.length) fin.set(id, n);

  /* Ordre : celui de l'envoi d'abord, puis ce qui reste dans l'ordre de la base. */
  return casesAnciennes.map((blocs, c) => {
    const sortie = [], pris = new Set();
    const pousser = id => { const f = fin.get(id); if (f && f.c === c && !pris.has(id)) { pris.add(id); sortie.push(f.bloc); } };
    (casesRecues[c] || []).forEach(b => { if (objet(b) && b.id) pousser(b.id); });
    blocs.forEach(b => { if (objet(b) && b.id) pousser(b.id); else sortie.push(b); });   // bloc sans identifiant : intouchable
    return sortie;
  });
}

/* Contributeur : tout vient de la base, sauf ses propres séquences et bandes. */
function fusionContributeur(ancien, recu, email) {
  const ids = mesIdentifiants(ancien, email);
  if (!ids.length) return null;
  const anneesRecues = tableau(recu.years);
  const res = Object.assign({}, ancien);
  res.years = tableau(ancien.years).map((y, i) => {
    const yr = objet(anneesRecues[i]) ? anneesRecues[i] : null;
    if (!yr) return y;
    const lignes = tableau(y.rows);
    const recuesParId = new Map();
    tableau(yr.rows).forEach(r => { if (objet(r) && r.id) recuesParId.set(r.id, r); });
    /* Les lignes sont appariées par identifiant : la case n° c est la ligne n° c de la base. */
    const casesA = lignes.map(r => tableau(r.activities));
    const casesR = lignes.map(r => tableau((recuesParId.get(r.id) || {}).activities));
    const acts = fusionBlocs(casesA, casesR, ids);
    const bandes = fusionBlocs([tableau(y.bands)], [tableau(yr.bands)], ids)[0];
    return Object.assign({}, y, {
      rows: lignes.map((r, c) => Object.assign({}, r, { activities: acts[c] })),
      bands: bandes
    });
  });
  return res;                 // progression traitée à part (fusionProgression)
}

module.exports = { ROLES, NIVEAU, mesIdentifiants, fusionEditeur, fusionContributeur, fusionProgression, sansProgression };
