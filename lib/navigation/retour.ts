/**
 * Ramener le visiteur là où il était, après une connexion ou une inscription.
 *
 * Parcours d'achat : « Se connecter pour souscrire » → /connexion (ou
 * /inscription, puis /connexion) → la formule choisie sur /abonnements.
 */

/**
 * Adresse demandée si elle reste sur le site, sinon `defaut`. « //site », « /\site »
 * et « /<tabulation>/site » mènent ailleurs dans un navigateur : refusés, comme « @ ».
 */
export function retourSur(demande: string | null | undefined, defaut = "/"): string {
  if (!demande || !/^\/(?!\/)/.test(demande) || /[\\@\u0000-\u001f]/.test(demande)) return defaut;
  return demande;
}

/** Page de connexion ou d'inscription, en gardant l'adresse de retour et la formule choisie. */
export function avecRetour(
  page: "/connexion" | "/inscription",
  retour: string | null | undefined,
  plan?: string | null,
): string {
  const suite = new URLSearchParams();
  if (retourSur(retour) !== "/") suite.set("redirect", retourSur(retour));
  if (plan) suite.set("plan", plan);
  // Pas de « suite.size » : absent des téléphones un peu anciens.
  return `${suite}` ? `${page}?${suite}` : page;
}

/**
 * Charge vraiment la page, sans passer par le routeur de Next : le menu a pu la
 * précharger AVANT la connexion (ou avant l'enregistrement du numéro), et cette
 * copie périmée renverrait le membre à l'étape qu'il vient de finir.
 */
export function allerVers(adresse: string): void {
  const cible = new URL(adresse, window.location.href);
  if (cible.href !== window.location.href) return window.location.assign(cible);
  // Déjà à cette adresse : avec une ancre, « assign » ne rechargerait rien.
  window.history.scrollRestoration = "manual";
  window.location.reload();
}

/** Une formule de la page Abonnements : sa carte porte son identifiant comme ancre. */
export const adresseFormule = (plan: string) => `/abonnements#${plan}`;
