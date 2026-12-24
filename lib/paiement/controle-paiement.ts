/**
 * Contrôles faits AVANT d'ouvrir un accès payant. PURS (aucune I/O), appelés par
 * lib/paystack/activate.ts, lib/stripe/activate.ts et le bouton « Valider ».
 *
 * Chez Stripe, le montant n'est pas recontrôlé : il est fixé par le serveur à la
 * création de la session, le client ne peut pas le changer.
 */

/** Une transaction réglée ou remboursée n'ouvre plus jamais d'accès. */
export function transactionDejaTraitee(statut: string | null | undefined): boolean {
  return statut === "SUCCES" || statut === "REMBOURSE";
}

/**
 * Paystack : null si la somme reçue couvre le prix demandé, sinon la raison du
 * refus (affichée dans /admin/paiements). Paystack exprime le XOF × 100 :
 * 1 FCFA payé le 13/06/2026 est arrivé comme `amount: 100, currency: "XOF"`.
 */
export function ecartMontantPaystack(
  paiement: { amount?: number | null; currency?: string | null },
  prixFcfa: number,
): string | null {
  const recu = Number(paiement.amount ?? NaN) / 100;
  if (prixFcfa > 0 && recu >= prixFcfa && paiement.currency?.toUpperCase() === "XOF") return null;
  return `Montant reçu : ${Number.isFinite(recu) ? recu : "inconnu"} ${paiement.currency ?? "(devise inconnue)"}, attendu : ${prixFcfa} XOF. Accès non ouvert.`;
}

/**
 * Somme encaissée mais refusée (montant ou devise). La relance « aucun montant
 * n'a été débité » serait fausse : ce paiement se complète ou se rembourse.
 * Idem pour un renouvellement par carte en attente : il n'est enregistré qu'une
 * fois prélevé.
 */
export function encaisseMaisRefuse(tx: { statut?: string | null; metadata?: unknown }): boolean {
  const m = tx.metadata as { paystack_status?: string; renouvellement?: boolean } | null;
  return (tx.statut === "ECHEC" && m?.paystack_status === "success") || (tx.statut === "EN_ATTENTE" && !!m?.renouvellement);
}
