import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * Cron job — Expiration automatique des abonnements
 * Planifié : chaque nuit à 01h00 UTC
 * Vercel Cron : "0 1 * * *"
 *
 * 1. Ferme les lignes `abonnements` ACTIF dont la date de fin est passée.
 * 2. Passe en EXPIRE les profils payants dont la date d'expiration est passée.
 *
 * Le profil est jugé sur SA date, jamais sur les lignes : un paiement prolonge le
 * profil avant sa ligne, et une panne entre les deux coupait la période payée. Un
 * accès sans date de fin (permanent) n'est jamais coupé.
 */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;
  const PLACEHOLDER_VALUES = ["your_cron_secret_here", "dev_cron_secret_change_in_production"];
  const isSecretConfigured = cronSecret && !PLACEHOLDER_VALUES.includes(cronSecret);

  if (isSecretConfigured && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Non autorisé." }, { status: 401 });
  }

  const supabase = createServiceClient();
  const now = new Date().toISOString();

  const { data: abos, error: aboErr } = await supabase
    .from("abonnements")
    .update({ statut: "EXPIRE" })
    .eq("statut", "ACTIF")
    .lt("date_fin", now)
    .select("id");

  const { data: profils, error: profilErr } = await supabase
    .from("profiles")
    .update({ statut_abonnement: "EXPIRE", date_expiration_abonnement: null })
    .in("statut_abonnement", ["STARTER", "PRO", "ELITE"])
    .lt("date_expiration_abonnement", now)
    .select("id");

  if (aboErr || profilErr) {
    console.error("[cron/expire]", aboErr ?? profilErr);
    return NextResponse.json({ error: (aboErr ?? profilErr)?.message }, { status: 500 });
  }

  const result = {
    success: true,
    timestamp: now,
    abonnementsExpires: abos.length,
    profilesMisAJour: profils.length,
  };

  console.log("[cron/expire-abonnements]", result);
  return NextResponse.json(result);
}
