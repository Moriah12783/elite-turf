/**
 * lib/seo/textes-pronostic.ts
 *
 * Ce que les titres et descriptions Google disent du pronostic. Règle : le mot
 * « gratuit » n'accompagne que ce qu'un visiteur lit vraiment sans abonnement.
 *
 * Avant le 24/12/2026, toutes les fiches de courses à venir finissaient par
 * « pronostic Elite Turf gratuit » et la page du Quinté+ s'intitulait
 * « Pronostic Quinté+ du jour gratuit », alors que le pronostic y est réservé
 * aux abonnés. Ce qui est gratuit sur une fiche, c'est la Sélection stats.
 *
 * PUR, testé.
 */
import { cotesPlausibles } from "@/lib/cotes/fiabilite";
import { assezDeCotes } from "@/lib/courses/notre-selection";
import { aPronosticGratuit, aPronosticReserve, type PronosticNiveau } from "@/lib/pronostics/niveau";

interface PartantCote {
  cote?: number | null;
  non_partant?: boolean | null;
}

/**
 * Fin de la description d'une course à venir : ce que la fiche contient au
 * moment où Google la lit. Souvent la veille, avant les cotes : en France la
 * Sélection stats arrive avec elles, la fiche le dit et la description aussi.
 * Hors de France, pas de cote fiable, donc rien de promis. Chaîne vide si la
 * course n'a ni pronostic ni sélection.
 */
export function offreFicheCourse(
  pronostics: PronosticNiveau[] | null | undefined,
  partants: PartantCote[] | null | undefined,
  pays: string | null | undefined,
): string {
  if (aPronosticGratuit(pronostics)) return "pronostic Elite Turf gratuit";
  // Mêmes conditions que la page (lib/selection/preparer.ts) : cotes factices écartées.
  const actifs = (partants ?? []).filter((p) => !p.non_partant);
  const selection = cotesPlausibles(actifs.map((p) => p.cote)) && assezDeCotes(actifs);
  const offre: string[] = [];
  if (selection) offre.push("Sélection stats gratuite");
  else if (actifs.length > 0 && (!pays || pays === "France")) offre.push("Sélection stats gratuite dès les premières cotes");
  if (aPronosticReserve(pronostics)) offre.push("pronostic Elite Turf");
  return offre.join(" et ");
}

/**
 * Fin du titre d'une page Quinté+ datée. `ouvert` : la sélection publiée se lit
 * sans abonnement (quinteOuvertATous). Date passée sans pronostic publié : la
 * page montre les partants et l'arrivée, pas de pronostic.
 */
export function finTitreQuinte(ouvert: boolean, datePassee: boolean): string {
  if (ouvert) return "pronostic gratuit";
  return datePassee ? "partants et arrivée" : "pronostic";
}
