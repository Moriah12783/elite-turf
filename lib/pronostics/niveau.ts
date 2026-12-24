/**
 * lib/pronostics/niveau.ts
 *
 * Un pronostic GRATUIT se lit sans abonnement : une page ne doit ni l'annoncer
 * « réservé aux abonnés », ni masquer des informations à cause de lui.
 *
 * Avant le 24/12/2026, l'accueil, le bandeau, /courses et la fiche course
 * demandaient seulement « un pronostic est-il publié ? ». Un gratuit suffisait
 * donc à verrouiller le tableau des partants pour les visiteurs. Personne ne
 * l'avait vu : aucun gratuit n'était paru depuis le 1er juin 2026.
 *
 * PUR, testé.
 */

export interface PronosticNiveau {
  niveau_acces?: string | null;
  publie?: boolean | null;
}

/** Réservé à une formule payante. Niveau absent ou inconnu → réservé (prudence). */
export function estReserve(p: PronosticNiveau | null | undefined): boolean {
  return !!p && p.niveau_acces !== "GRATUIT";
}

/** Au moins un pronostic PUBLIÉ et réservé aux abonnés sur la course. */
export function aPronosticReserve(pronostics: PronosticNiveau[] | null | undefined): boolean {
  return (pronostics ?? []).some((p) => !!p.publie && estReserve(p));
}

/** Au moins un pronostic PUBLIÉ en accès libre sur la course. */
export function aPronosticGratuit(pronostics: PronosticNiveau[] | null | undefined): boolean {
  return (pronostics ?? []).some((p) => !!p.publie && !estReserve(p));
}

/**
 * La sélection du Quinté+ se lit-elle sans abonnement ? Oui si la course est
 * courue ou la date passée (preuve a posteriori), ou si le pronostic est
 * GRATUIT. Règle partagée par la page et par son titre Google : le titre ne
 * peut plus promettre un « pronostic gratuit » que la page verrouille.
 */
export function quinteOuvertATous(
  pronostic: PronosticNiveau | null | undefined,
  course: { courue: boolean; datePassee: boolean },
): boolean {
  return !!pronostic && (course.courue || course.datePassee || !estReserve(pronostic));
}

/**
 * Pastille du programme : « 2 pronostics Elite · 1 gratuit ». Compte des
 * COURSES. Avant : le gratuit était compté comme un pronostic Elite.
 */
export function libelleNbPronostics(nbReserves: number, nbGratuits: number): string {
  const elite = `${nbReserves} pronostic${nbReserves > 1 ? "s" : ""} Elite`;
  if (nbGratuits <= 0) return elite;
  const gratuits = `${nbGratuits} gratuit${nbGratuits > 1 ? "s" : ""}`;
  return nbReserves > 0 ? `${elite} · ${gratuits}` : `${nbGratuits} pronostic${nbGratuits > 1 ? "s" : ""} gratuit${nbGratuits > 1 ? "s" : ""}`;
}
