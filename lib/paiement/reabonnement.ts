/**
 * Réabonnement et renouvellement par carte ou Paystack — règles PURES.
 *
 * Même règle que le bouton « Activer » (décision de Steph du 06/10/2026) : un
 * abonné encore actif qui repaie ne perd pas ses jours restants. En plus, comme
 * aucun humain ne relit ces paiements :
 *   - un paiement ne fait jamais baisser le niveau d'un accès encore actif ;
 *   - un accès sans date de fin (offert à vie, administrateur) n'en reçoit pas une.
 */
import type { Plan } from "@/types";
import {
  RANG, calculerPeriode, dateLongue, dernierJourAcces, estActif, estPayant, palierDeFormule,
  type EtatAbonne, type Palier,
} from "./activation-mobile-money";

/**
 * Stripe prélève environ 1 h après l'échéance. Sans cette marge, l'accès d'un
 * abonné en renouvellement automatique couperait pendant ce temps.
 */
export const MARGE_RECONDUCTION_JOURS = 3 / 24;

/** Accès ouvert par un paiement. `fin` null = accès sans date de fin, laissé tel quel. */
export interface Acces {
  debut: string;
  fin: string | null;
  statut: Palier;
}

export function accesOuvert(etat: EtatAbonne, paye: Palier, dureeJours: number, maintenant: Date): Acces {
  const periode = calculerPeriode(etat, dureeJours, maintenant);
  if ("erreur" in periode) return { debut: maintenant.toISOString(), fin: null, statut: etat.statut as Palier };
  const garde = periode.prolongation && RANG[etat.statut as Palier] > RANG[paye];
  return { debut: periode.debut, fin: periode.fin, statut: garde ? (etat.statut as Palier) : paye };
}

/** Accès déjà fixé pour cette transaction par un passage précédent, ou null. */
export function accesFixe(metadata: unknown): Acces | null {
  return (metadata as { acces?: Acces } | null)?.acces ?? null;
}

const NOMS: Record<Palier, string> = { STARTER: "Starter", PRO: "Pro", ELITE: "Elite" };

/**
 * Raison de ne pas vendre cette formule à ce membre, ou null. `reconduction` =
 * son abonnement en cours se renouvelle déjà par carte. Les formules de test,
 * réservées à l'administrateur, ne sont jamais refusées ici.
 */
export function refusAchat(etat: EtatAbonne, reconduction: boolean, plan: Plan, maintenant: Date): string | null {
  const palier = palierDeFormule(plan.id);
  if (!palier || !estPayant(etat.statut)) return null;
  if (!etat.expiration) return "Votre accès n'a pas de date de fin : vous n'avez rien à payer.";
  if (!estActif(etat, maintenant)) return null;
  if (RANG[palier] < RANG[etat.statut]) {
    if (reconduction) {
      return `Votre Pack ${NOMS[etat.statut]} se renouvelle automatiquement. Annulez d'abord ce renouvellement dans votre espace membre : vous pourrez prendre le Pack ${plan.nom} après le ${dateLongue(etat.expiration)}.`;
    }
    return `Votre accès ${NOMS[etat.statut]} est actif jusqu'au ${dateLongue(etat.expiration)}. Vous pourrez prendre le Pack ${plan.nom} ensuite.`;
  }
  if (reconduction && palier === etat.statut) {
    return `Votre Pack ${plan.nom} se renouvelle déjà automatiquement : vous n'avez rien à payer.`;
  }
  return null;
}

/** L'accès va plus loin que cette ligne `abonnements` (ou n'a pas de fin) : pas de rappel à envoyer pour elle. */
export function accesContinue(etat: EtatAbonne, dateFin: string): boolean {
  return estPayant(etat.statut) && (!etat.expiration || dernierJourAcces(etat.expiration) > dateFin);
}
