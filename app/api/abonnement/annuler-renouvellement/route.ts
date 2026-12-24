/**
 * POST /api/abonnement/annuler-renouvellement
 *
 * Arrête le RENOUVELLEMENT automatique par carte de l'utilisateur connecté :
 * aucun remboursement, aucune coupure, l'accès reste actif jusqu'à sa date de
 * fin. Possible même si l'accès a expiré pendant que Stripe réessaie une carte.
 *
 * Sécurité : on n'agit QUE sur les abonnements du user authentifié (jamais un id
 * fourni par le client → pas d'annulation arbitraire d'un autre abonné).
 */

import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { arreterReconduction, reconductionsEnCours } from "@/lib/abonnements/acces-paiement";

export const dynamic = "force-dynamic";

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });

  const service = createServiceClient();
  const { lignes, error } = await reconductionsEnCours(service, user.id);
  if (!error && lignes.length === 0) {
    return NextResponse.json({ error: "Aucun renouvellement automatique actif sur votre compte." }, { status: 404 });
  }

  let echec = error?.message ?? null;
  for (const l of lignes) echec = (await arreterReconduction(service, l.stripe_subscription_id)) ?? echec;
  if (echec) {
    console.error("[annuler-renouvellement]", echec);
    return NextResponse.json(
      { error: "Erreur lors de l'annulation. Réessayez ou contactez le support." },
      { status: 500 },
    );
  }
  return NextResponse.json({ ok: true });
}
