/**
 * lib/brouillons-quinte/argon.ts — lecture du moteur Argon (spec
 * docs/superpowers/specs/2026-10-16-brouillons-argon-design.md, §5 et §7).
 *
 * Lecture STRICTE : un champ attendu absent ou mal typé = échec, jamais un
 * brouillon approximatif. Seule la course du Quinté+ est lue en détail : une
 * autre course mal formée dans la réponse ne bloque rien.
 */
import { memeNom, nomCheval } from "@/lib/pmu-cotes";
import type { ParticipantPmu } from "./pmu";

export interface CoureurArgon {
  numero: number;
  nom: string;
  /** `edge_pts` d'Argon au moment de la lecture (non figé dans l'édition T-90) ; null si absent. */
  avantage: number | null;
}

export interface CourseArgon {
  date: string;
  reunion: number;
  course: number;
  hippodrome: string;
  /**
   * `statut` (depuis le 19/10/2026) : SCELLEE, PROVISOIRE, MANQUEE, NON_VERIFIEE,
   * EN_ATTENTE_COTES, PARTIELLE (depuis le 19/10 au soir) ; null pour l'ancien format.
   * `argon8` n'a ses 8 chevaux garantis que si `sealed`.
   */
  t90: {
    argon8: number[]; sealed: boolean; lockGmt: string | null; statut: string | null; prono: PronoArgon | null; indice: IndiceArgon | null;
    /** 9e cheval scellé (`regret_quinte`), jamais dans argon8 ; null si absent ou inexploitable (lecture souple). */
    neuvieme: number | null;
  };
  coureurs: CoureurArgon[];
  /** 1 à 5. */
  etoiles: number;
  /** `is_no_bet` : Argon déconseille de jouer la course. */
  deconseillee: boolean;
  /** Avis d'Argon (couplé maître, sniper), recopié tel quel dans l'e-mail. */
  decision: string | null;
  sniper: { numero: number; cote: number | null } | null;
}

/**
 * Pronostic complet scellé avec l'édition T-90 (Argon, depuis le 20/10/2026) :
 * couplé maître et sniper repris dans le plan de jeu Elite. Lecture SOUPLE :
 * absent ou mal formé = null, sans jamais bloquer les brouillons.
 */
export interface PronoArgon {
  bases: number[];
  coupleMaitre: boolean;
  sniper: number | null;
  sniperCote: number | null;
}

/**
 * Indice de confiance scellé avec l'édition T-90 (Argon V4.6, depuis le 14/11/2026) :
 * part des chances du marché tenue par les 8 chevaux, rangée en 4 niveaux
 * (1 = course très ouverte … 4 = très lisible). Lecture SOUPLE : absent ou mal
 * formé = null (Argon ne le calcule pas sous 9 partants), jamais bloquant.
 */
export interface IndiceArgon {
  niveau: 1 | 2 | 3 | 4;
  /** Part des chances du marché tenue par les 8, en % ; null si absente. */
  masse8Pct: number | null;
}

export type RaisonArgon =
  | "argon_injoignable"
  | "argon_format_inattendu"
  | "argon_course_introuvable"
  | "argon_non_scelle"
  | "argon_partants_incoherents"
  | "argon_partants_insuffisants"
  | "argon_t90_manquee"
  | "argon_t90_partielle";

export interface CibleArgon {
  /** Date de la course (Paris), AAAA-MM-JJ. */
  dateISO: string;
  reunion: number;
  course: number;
  /** Nom de l'hippodrome en base. */
  hippodrome: string;
}

const TAILLE_ARGON = 8;
const STATUT_SCELLEE = "SCELLEE";
const STATUT_MANQUEE = "MANQUEE";
/**
 * Édition figée avec seulement 50 à 90 % des partants cotés au PMU pendant sa
 * fenêtre (règle d'Argon du 19/10/2026, comme prono.elite-turf.fr). Définitive :
 * elle ne deviendra jamais SCELLEE, et Argon l'exclut de sa sélection affichée.
 */
const STATUT_PARTIELLE = "PARTIELLE";

function entierPositif(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v > 0;
}

function texteNonVide(v: unknown): v is string {
  return typeof v === "string" && v.trim() !== "";
}

/** Nombre fini, ou null quand le champ est absent ou null ; undefined = mal typé. */
function nombreOuNul(v: unknown): number | null | undefined {
  if (v === undefined || v === null) return null;
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** Texte, ou null quand le champ est absent ou null ; undefined = mal typé. */
function texteOuNul(v: unknown): string | null | undefined {
  if (v === undefined || v === null) return null;
  return typeof v === "string" ? v : undefined;
}

/** PUR : pronostic scellé de l'édition, lu souplement ; null si absent ou inexploitable. */
function lirePronoArgon(p: any): PronoArgon | null {
  if (!p || typeof p !== "object") return null;
  const bases = Array.isArray(p.bases) ? (p.bases as unknown[]).filter(entierPositif) : [];
  const sniper = entierPositif(p.sniper_num) ? p.sniper_num : null;
  const cote = nombreOuNul(p.sniper_odds);
  if (bases.length === 0 && sniper === null) return null;
  return { bases: bases.slice(0, 2), coupleMaitre: p.is_master === true && bases.length >= 2, sniper, sniperCote: cote === undefined ? null : cote };
}

/** PUR : indice de confiance scellé, lu souplement ; null si absent ou inexploitable. */
export function lireIndiceArgon(i: any): IndiceArgon | null {
  if (!i || typeof i !== "object") return null;
  const niveau = i.niveau;
  if (niveau !== 1 && niveau !== 2 && niveau !== 3 && niveau !== 4) return null;
  const masse = nombreOuNul(i.masse8_pct);
  return { niveau, masse8Pct: masse === undefined || masse === null || masse <= 0 || masse > 100 ? null : masse };
}

/** PUR : 9e cheval scellé, lu souplement ; null s'il est absent, déjà dans les 8 ou inconnu d'Argon. */
function lireNeuviemeArgon(v: unknown, argon8: number[], coureurs: CoureurArgon[]): number | null {
  return entierPositif(v) && argon8.indexOf(v) === -1 && coureurs.some((c) => c.numero === v) ? v : null;
}

/** PUR : la course retenue, lue strictement ; null si un champ n'a pas le format attendu. */
function lireCourse(r: any): CourseArgon | null {
  const t90 = r?.editions_schedule?.T90;
  if (!t90 || typeof t90 !== "object") return null;
  if (typeof t90.sealed !== "boolean") return null;
  const statut = texteOuNul(t90.statut);
  if (statut === undefined) return null;
  // Scellée ⇔ statut SCELLEE : un désaccord des deux champs est une réponse anormale.
  if (statut !== null && t90.sealed !== (statut === STATUT_SCELLEE)) return null;
  // Les 8 chevaux ne sont exigés qu'une fois l'édition scellée : avant (PROVISOIRE)
  // ou si Argon l'a manquée (MANQUEE), la liste peut être vide ou incomplète.
  const argon8 = t90.argon8;
  if (!Array.isArray(argon8) || !argon8.every(entierPositif)) return null;
  if (argon8.some((n: number, i: number) => argon8.indexOf(n) !== i)) return null;
  if (t90.sealed && argon8.length !== TAILLE_ARGON) return null;
  const lockGmt = texteOuNul(t90.lock_gmt);
  if (lockGmt === undefined) return null;

  if (!Array.isArray(r.runners)) return null;
  const coureurs: CoureurArgon[] = [];
  for (const x of r.runners as any[]) {
    const avantage = nombreOuNul(x?.edge_pts);
    if (!entierPositif(x?.num) || !texteNonVide(x?.name) || avantage === undefined) return null;
    coureurs.push({ numero: x.num, nom: x.name.trim(), avantage });
  }

  const etoiles = r.confidence_stars;
  if (!Number.isInteger(etoiles) || etoiles < 1 || etoiles > 5) return null;
  if (typeof r.is_no_bet !== "boolean") return null;
  const decision = texteOuNul(r.decision);
  if (decision === undefined) return null;

  const sniperNum = r.sniper_num;
  const sniperCote = nombreOuNul(r.sniper_odds);
  if (sniperCote === undefined || (sniperNum !== undefined && sniperNum !== null && !entierPositif(sniperNum))) return null;

  return {
    date: r.date,
    reunion: r.reunion,
    course: r.course_num,
    hippodrome: r.hippodrome,
    t90: {
      argon8: argon8.slice(), sealed: t90.sealed, lockGmt, statut,
      prono: t90.sealed ? lirePronoArgon(t90.prono) : null,
      indice: t90.sealed ? lireIndiceArgon(t90.indice) : null,
      neuvieme: t90.sealed ? lireNeuviemeArgon(t90.regret_quinte, argon8, coureurs) : null,
    },
    coureurs,
    etoiles,
    deconseillee: r.is_no_bet,
    decision,
    sniper: entierPositif(sniperNum) ? { numero: sniperNum, cote: sniperCote } : null,
  };
}

/**
 * PUR : la course du Quinté+ chez Argon (même date, même R/C, même hippodrome).
 * L'historique d'Argon contient d'autres jours aux mêmes numéros : la date fait
 * partie de l'identité. Plusieurs candidates = réponse anormale.
 */
export function trouverCourseArgon(
  json: unknown,
  cible: CibleArgon,
): { ok: true; course: CourseArgon } | { ok: false; raison: "argon_format_inattendu" | "argon_course_introuvable" } {
  const racine = json && typeof json === "object" ? (json as { status?: unknown; races?: unknown }) : null;
  if (!racine || racine.status !== "ok" || !Array.isArray(racine.races)) return { ok: false, raison: "argon_format_inattendu" };
  const hippodromeCible = nomCheval(cible.hippodrome);
  const candidates = (racine.races as any[]).filter((r) =>
    r && r.date === cible.dateISO && r.reunion === cible.reunion && r.course_num === cible.course
    && typeof r.hippodrome === "string" && memeNom(nomCheval(r.hippodrome), hippodromeCible));
  if (candidates.length === 0) return { ok: false, raison: "argon_course_introuvable" };
  if (candidates.length > 1) return { ok: false, raison: "argon_format_inattendu" };
  const course = lireCourse(candidates[0]);
  return course ? { ok: true, course } : { ok: false, raison: "argon_format_inattendu" };
}

/**
 * PUR : l'édition T-90 est-elle utilisable ? null = scellée ;
 * `argon_t90_manquee` = Argon a raté sa capture (elle ne viendra plus) ;
 * `argon_t90_partielle` = figée avec trop peu de cotes PMU (elle ne viendra plus) ;
 * `argon_non_scelle` = pas encore scellée, nouvel essai au passage suivant.
 */
export function raisonT90(course: CourseArgon): "argon_t90_manquee" | "argon_t90_partielle" | "argon_non_scelle" | null {
  if (course.t90.sealed) return null;
  if (course.t90.statut === STATUT_MANQUEE) return "argon_t90_manquee";
  if (course.t90.statut === STATUT_PARTIELLE) return "argon_t90_partielle";
  return "argon_non_scelle";
}

/** PUR : l'attente ne se réparera pas d'elle-même → e-mail d'échec immédiat. */
export function t90Definitive(raison: "argon_t90_manquee" | "argon_t90_partielle" | "argon_non_scelle"): boolean {
  return raison !== "argon_non_scelle";
}

/**
 * PUR : les 8 chevaux d'Argon sont-ils les nôtres ? Chaque numéro doit avoir un
 * coureur Argon et un participant PMU (partant ou non) qui désignent le même
 * cheval. Sinon on ne prépare rien : ce serait la sélection d'une autre course.
 */
export function controlerChevauxArgon(course: CourseArgon, participants: ParticipantPmu[]): "argon_partants_incoherents" | null {
  for (const n of course.t90.argon8) {
    const coureur = course.coureurs.find((c) => c.numero === n);
    const pmu = participants.find((p) => p.numero === n);
    if (!coureur || !pmu || !memeNom(nomCheval(coureur.nom), nomCheval(pmu.nom))) return "argon_partants_incoherents";
  }
  return null;
}

const URL_ARGON_PAR_DEFAUT = "https://argon.elite-turf.fr/api/races";

/**
 * Lecture réseau d'Argon (`ARGON_API_URL`, par défaut l'API publique). Si
 * `ARGON_ACCESS_CLIENT_ID` et `ARGON_ACCESS_CLIENT_SECRET` sont définis (jeton
 * de service Cloudflare Access, posés par Steph comme secrets du Worker), ils
 * partent dans les en-têtes CF-Access-*. `null` = Argon injoignable : erreur
 * réseau, délai dépassé, statut d'erreur, ou réponse qui n'est pas du JSON
 * (la page de connexion Access, par exemple, arrive en 200 text/html).
 */
export async function chargerArgon(timeoutMs = 15000): Promise<unknown | null> {
  const url = process.env.ARGON_API_URL || URL_ARGON_PAR_DEFAUT;
  const headers: Record<string, string> = { Accept: "application/json" };
  const id = process.env.ARGON_ACCESS_CLIENT_ID;
  const secret = process.env.ARGON_ACCESS_CLIENT_SECRET;
  if (id && secret) {
    headers["CF-Access-Client-Id"] = id;
    headers["CF-Access-Client-Secret"] = secret;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, cache: "no-store", signal: ctrl.signal });
    if (!res.ok || (res.headers.get("content-type") || "").indexOf("application/json") === -1) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
