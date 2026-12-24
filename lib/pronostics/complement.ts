/**
 * lib/pronostics/complement.ts — ce qui accompagne la sélection d'un pronostic
 * payant : le 9e cheval (à part), la lisibilité de la course, les heures
 * limites LONACI et, après la course, le vrai score.
 *
 * RÈGLES
 * - Réservé à qui peut lire le pronostic (`canAccess`), jamais sur un GRATUIT ;
 *   le 9e cheval seulement sur un pronostic ELITE.
 * - Le 9e ne compte JAMAIS dans la sélection : deux scores séparés (« dans nos
 *   8 » et « avec le 9e »). Ni `resultat` (GAGNANT / PARTIEL / PERDANT) ni les
 *   statistiques publiques ne changent.
 * - La lisibilité s'écrit en mots, sans pourcentage ni probabilité (décision de
 *   Steph du 16/10/2026) et sans « /4 » : l'échelle de confiance a déjà 4
 *   étoiles, et les deux échelles ne coïncident pas.
 * - Heures LONACI : seulement les courses que la LONACI prend
 *   (`courses.jouable_afrique === true`) et pas encore parties.
 * - Une donnée absente ne s'affiche pas : rien n'est inventé.
 *
 * PUR (aucune I/O), testé. Lecture en base : ./complement-data.ts.
 */
import { canAccess } from "@/lib/auth/access";
import { LIBELLE_INDICE } from "@/lib/brouillons-quinte/composition-argon";
import { limitesLonaci, type LimitesLonaci } from "@/lib/turf/lonaci-fermeture";
import { detailResultat } from "./resultat";

/** Colonnes `pronostics` ajoutées le 24/12/2026 ; absentes tant que la migration n'est pas appliquée. */
export interface ColonnesComplement {
  neuvieme_cheval?: number | null;
  lisibilite?: number | null;
}

export interface CourseComplement {
  date_course?: string | null;
  /** Heure de PARIS, comme en base. */
  heure_depart?: string | null;
  jouable_afrique?: boolean | null;
  /** `courses.statut` ; ANNULE = plus rien à jouer. */
  statut?: string | null;
  arrivee_officielle?: number[] | null;
  arrivee_rangs?: number[] | null;
}

export interface EntreeComplement {
  niveauAcces: string;
  abonnement: string;
  selection: number[] | null | undefined;
  typePari: string | null | undefined;
  /** `pronostics.resultat` ; le score ne s'affiche qu'une fois le résultat connu. */
  resultat?: string | null;
  colonnes?: ColonnesComplement | null;
  course?: CourseComplement | null;
  /** Numéros non partants connus en base. */
  nonPartants?: number[] | null;
  noms?: Record<number, string | null | undefined> | null;
  maintenantMs: number;
}

export interface ScoreSelection {
  /** Places de l'arrivée comparées (5 pour un Quinté+). */
  topN: number;
  /** Parmi elles, combien dans la sélection. */
  trouves: number;
  /** La même chose avec le 9e cheval en plus ; null sans 9e cheval, ou si l'ajout change le nombre de places comparées. */
  trouvesAvecNeuvieme: number | null;
}

export interface ComplementPronostic {
  /** Nombre de chevaux de la sélection publiée : 8 → « 9e cheval ». */
  taille: number;
  /** « course lisible » ; null si inconnue. */
  lisibilite: string | null;
  neuvieme: { numero: number; nom: string | null; nonPartant: boolean } | null;
  /** Départ donné, course annulée ou résultat posé : plus aucun conseil de jeu. */
  partie: boolean;
  /** Chevaux de la sélection déclarés non partants (avant le départ). */
  absents: number[];
  limites: LimitesLonaci | null;
  score: ScoreSelection | null;
}

/** Plus grand numéro de corde plausible : au-delà, la valeur est une erreur de saisie. */
const NUMERO_MAX = 30;

/**
 * PUR : le 9e cheval, ou null s'il n'est pas utilisable : numéro invalide,
 * déjà dans la sélection, ou pronostic d'un autre niveau que ELITE.
 * Utilisé à l'affichage ET à l'enregistrement dans l'admin.
 */
export function neuviemeValide(
  valeur: unknown,
  selection: number[] | null | undefined,
  niveauAcces: string | null | undefined,
): number | null {
  if (niveauAcces !== "ELITE") return null;
  if (typeof valeur !== "number" || !Number.isInteger(valeur) || valeur < 1 || valeur > NUMERO_MAX) return null;
  return (selection ?? []).indexOf(valeur) === -1 ? valeur : null;
}

/** PUR : « course très lisible »… ou null hors des niveaux 1 à 4. */
export function libelleLisibilite(niveau: unknown): string | null {
  return niveau === 1 || niveau === 2 || niveau === 3 || niveau === 4 ? LIBELLE_INDICE[niveau] : null;
}

/**
 * PUR : score de la sélection publiée contre l'arrivée, avec et sans le 9e
 * cheval. null tant que l'arrivée ne couvre pas toutes les places comparées.
 */
export function scoreSelection(
  selection: number[],
  neuvieme: number | null,
  arrivee: number[] | null | undefined,
  typePari: string | null | undefined,
  rangs?: number[] | null,
): ScoreSelection | null {
  if (selection.length === 0 || !Array.isArray(arrivee)) return null;
  const seule = detailResultat(selection, arrivee, typePari, rangs);
  if (arrivee.length < seule.topN) return null;
  // En Simple et en Couplé, le nombre de places comparées dépend du nombre de
  // chevaux : un cheval de plus élargirait la fenêtre et fausserait le second score.
  const avec = neuvieme === null ? null : detailResultat(selection.concat([neuvieme]), arrivee, typePari, rangs);
  return {
    topN: seule.topN,
    trouves: seule.trouves,
    trouvesAvecNeuvieme: avec && avec.topN === seule.topN ? avec.trouves : null,
  };
}

/** PUR : tout ce qui s'affiche en plus de la sélection ; null = rien à montrer. */
export function complementAbonne(e: EntreeComplement): ComplementPronostic | null {
  if (e.niveauAcces === "GRATUIT" || !canAccess(e.niveauAcces, e.abonnement)) return null;
  const selection = Array.isArray(e.selection) ? e.selection : [];
  if (selection.length === 0) return null;

  const colonnes = e.colonnes ?? {};
  const course = e.course ?? null;
  const nonPartants = e.nonPartants ?? [];
  const numero = neuviemeValide(colonnes.neuvieme_cheval, selection, e.niveauAcces);
  const neuviemeAbsent = numero !== null && nonPartants.indexOf(numero) !== -1;

  const couru = !!e.resultat && e.resultat !== "EN_ATTENTE";
  const score = couru && course
    ? scoreSelection(selection, neuviemeAbsent ? null : numero, course.arrivee_officielle, e.typePari, course.arrivee_rangs)
    : null;

  const limites = course ? limitesLonaci(course.date_course, course.heure_depart) : null;
  const partie = couru || course?.statut === "ANNULE" || (limites !== null && e.maintenantMs >= limites.departMs);

  const complement: ComplementPronostic = {
    taille: selection.length,
    lisibilite: libelleLisibilite(colonnes.lisibilite),
    neuvieme: numero === null ? null : { numero, nom: (e.noms ?? {})[numero] || null, nonPartant: neuviemeAbsent },
    partie,
    absents: partie ? [] : selection.filter((n) => nonPartants.indexOf(n) !== -1),
    limites: !partie && course?.jouable_afrique === true ? limites : null,
    score,
  };
  const vide = !complement.lisibilite && !complement.neuvieme && complement.absents.length === 0
    && !complement.limites && !complement.score;
  return vide ? null : complement;
}

/** PUR : « 9e » pour une sélection de 8 chevaux. */
export function rangEnPlus(taille: number): string {
  return taille === 0 ? "1er" : `${taille + 1}e`;
}

/** PUR : « n°6 » ; « n°6 et n°7 ». */
function numeros(liste: number[]): string {
  const n = liste.map((x) => `n°${x}`);
  return n.length <= 1 ? n.join("") : `${n.slice(0, -1).join(", ")} et ${n[n.length - 1]}`;
}

/** PUR : phrase des non-partants de la sélection ; null s'il n'y en a pas. */
export function phraseAbsents(c: ComplementPronostic): string | null {
  if (c.absents.length === 0) return null;
  const pluriel = c.absents.length > 1;
  const debut = `${pluriel ? "Les" : "Le"} ${numeros(c.absents)} ${pluriel ? "sont non partants" : "est non partant"}`;
  if (!c.neuvieme || c.neuvieme.nonPartant) return `${debut}.`;
  return `${debut} : le n°${c.neuvieme.numero} peut prendre ${pluriel ? "une des places" : "sa place"}.`;
}

/** PUR : « 4 des 5 premiers dans nos 8 chevaux ». */
export function phraseScore(s: ScoreSelection, taille: number): string {
  const ou = taille === 1 ? "avec notre cheval" : `dans nos ${taille} chevaux`;
  if (s.trouves === s.topN) return `Les ${s.topN} premiers sont ${ou}`;
  if (s.trouves === 0) return `Aucun des ${s.topN} premiers ${ou}`;
  return `${s.trouves} des ${s.topN} premiers ${ou}`;
}
