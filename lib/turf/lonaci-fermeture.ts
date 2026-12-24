/**
 * lib/turf/lonaci-fermeture.ts — heures limites pour jouer à la LONACI
 * (Côte d'Ivoire). SOURCE UNIQUE des deux délais : pages abonnés, e-mail des
 * brouillons et guide lisent ces constantes.
 *
 * Délais donnés par Steph (23 et 24/12/2026) :
 * - en ligne : 3 min avant le départ ;
 * - en kiosque : 30 min avant le départ, vu dans un point de vente et NON
 *   officiel. Toujours l'écrire « environ » : un autre kiosque peut fermer plus tôt.
 *
 * Heures en GMT (= heure d'Abidjan) : la base stocke `courses.heure_depart` à
 * l'heure de Paris.
 *
 * PUR (l'heure courante est un argument), testé.
 */
import { parisVersUtc } from "@/lib/paris-date";

export const LONACI_KIOSQUE_MIN = 30;
export const LONACI_EN_LIGNE_MIN = 3;

/** Heures limites d'une course ; les `…Ms` sont des instants (ms UTC), sérialisables vers un composant client. */
export interface LimitesLonaci {
  departMs: number;
  kiosqueMs: number;
  enLigneMs: number;
  /** « 12:55 », GMT. */
  departGmt: string;
  kiosqueGmt: string;
  enLigneGmt: string;
}

/** `ouvert` : kiosque et en ligne ; `en_ligne` : kiosque fermé ; `ferme` : plus rien. */
export type EtatLonaci = "ouvert" | "en_ligne" | "ferme";

const MINUTE = 60000;

function gmt(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16);
}

/** PUR : heures limites d'une course ; null si la date ou l'heure est illisible. */
export function limitesLonaci(
  dateISO: string | null | undefined,
  heureParis: string | null | undefined,
): LimitesLonaci | null {
  const depart = parisVersUtc(dateISO ?? "", heureParis ?? "");
  if (!depart || !Number.isFinite(depart.getTime())) return null;
  const departMs = depart.getTime();
  const kiosqueMs = departMs - LONACI_KIOSQUE_MIN * MINUTE;
  const enLigneMs = departMs - LONACI_EN_LIGNE_MIN * MINUTE;
  return { departMs, kiosqueMs, enLigneMs, departGmt: gmt(departMs), kiosqueGmt: gmt(kiosqueMs), enLigneGmt: gmt(enLigneMs) };
}

/** PUR : où peut-on encore jouer à cet instant ? À l'heure limite pile, c'est fermé. */
export function etatLonaci(limites: Pick<LimitesLonaci, "kiosqueMs" | "enLigneMs">, maintenantMs: number): EtatLonaci {
  if (maintenantMs < limites.kiosqueMs) return "ouvert";
  if (maintenantMs < limites.enLigneMs) return "en_ligne";
  return "ferme";
}
