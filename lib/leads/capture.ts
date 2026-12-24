/**
 * Règles communes aux encarts qui demandent un e-mail en échange du guide
 * (popup du site, pages Quinté+, articles du blog).
 */

/** Mémoire du navigateur : « ce visiteur nous a déjà laissé son e-mail ». */
export const CLE_CAPTURE = "lead-popup-captured";

/** Longueur gardée par /api/guide/telechargement pour `leads.source`. */
export const LONGUEUR_SOURCE = 40;

/** Origine d'un contact venu d'un article : dit quel article fait laisser un e-mail. */
export function sourceArticle(slug: string): string {
  return `blog-${slug}`.slice(0, LONGUEUR_SOURCE);
}

type Memoire = Pick<Storage, "getItem" | "setItem">;

/** `false` si le navigateur refuse l'accès (mode privé strict). */
export function dejaCapture(memoire: () => Memoire): boolean {
  try {
    return memoire().getItem(CLE_CAPTURE) === "1";
  } catch {
    return false;
  }
}

/** Ne lève jamais : un navigateur qui refuse l'écriture ne casse pas l'envoi. */
export function marquerCapture(memoire: () => Memoire): void {
  try {
    memoire().setItem(CLE_CAPTURE, "1");
  } catch {
    /* mode privé strict */
  }
}
