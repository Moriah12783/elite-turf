import type { NextRequest } from "next/server";
import { requireAdminAuth } from "@/lib/auth/checkAdminAuth";
import type { Plan } from "@/types";

/**
 * Formules de test (« test » à 1 €, « test-paystack » à 1 FCFA).
 *
 * Elles servent à vérifier le paiement réel de bout en bout, et ouvrent donc un
 * vrai accès payant pendant un jour. La page /abonnements ne les montre qu'à
 * l'administrateur, mais masquer un bouton ne protège rien : chaque route qui
 * DÉMARRE un paiement appelle `formuleAutorisee` avant toute écriture.
 */
export function estFormuleDeTest(plan: Pick<Plan, "nom">): boolean {
  return plan.nom === "Test";
}

/**
 * Vrai si l'appelant peut acheter cette formule. L'administrateur est reconnu à
 * sa session, jamais au `userId` envoyé dans la requête. Une vraie formule est
 * toujours permise, sans lecture en base.
 */
export async function formuleAutorisee(req: NextRequest, plan: Pick<Plan, "nom">): Promise<boolean> {
  return !estFormuleDeTest(plan) || (await requireAdminAuth(req)) === null;
}
