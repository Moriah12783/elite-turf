import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { sendEmailBatch, type BulkEmailRequest } from "@/lib/email";
import { templateRappelExpiration } from "@/lib/email/templates/rappel-expiration";
import { journaliserEmail, typeRappelExpiration, type TypeRappelExpiration } from "@/lib/email/journal";
import { planDepuisNomTable } from "@/lib/plans/noms";
import { estAdresseTechnique } from "@/lib/abonnements/sans-email";
import { accesContinue } from "@/lib/paiement/reabonnement";

/**
 * Cron job — Rappels d'expiration d'abonnement
 * Planifié : chaque jour à 09h00 UTC (11h heure de Paris)
 * Vercel Cron : "0 9 * * *"
 *
 * Sécurisé par CRON_SECRET — Vercel l'envoie dans le header Authorization.
 */
export async function GET(req: NextRequest) {
  // Vérification du secret cron
  // On ignore la vérification si le secret est absent ou encore au placeholder
  const authHeader = req.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;
  const PLACEHOLDER_VALUES = ["your_cron_secret_here", "dev_cron_secret_change_in_production"];
  const isSecretConfigured = cronSecret && !PLACEHOLDER_VALUES.includes(cronSecret);

  if (isSecretConfigured && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Non autorisé." }, { status: 401 });
  }

  const supabase = createServiceClient();
  const now = new Date();
  let skipped = 0;

  // ── Étape 1 : collecter tous les payloads (rendering + lookup email) ─────
  // On rassemble J-3, J-2, J-1 dans un SEUL batch envoyé d'un coup avec
  // throttling unifié — au lieu de 3 boucles avec sendEmail séquentiel zéro
  // pause qui pouvaient burst au-delà du rate-limit Resend.
  const payloads: BulkEmailRequest[] = [];

  for (const joursRestants of [3, 2, 1]) {
    const targetDate = new Date(now);
    targetDate.setDate(targetDate.getDate() + joursRestants);

    const dateDebut = new Date(targetDate);
    dateDebut.setHours(0, 0, 0, 0);
    const dateFin = new Date(targetDate);
    dateFin.setHours(23, 59, 59, 999);

    const { data: abonnements, error } = await supabase
      .from("abonnements")
      .select(`
        id,
        plan_id,
        date_fin,
        user_id,
        plans:plan_id ( nom ),
        profiles:user_id (
          nom_complet,
          statut_abonnement,
          date_expiration_abonnement,
          email:id
        )
      `)
      .eq("statut", "ACTIF")
      // Renouvellement automatique : rien à payer, « vous perdrez l'accès » serait faux.
      .eq("auto_renouvellement", false)
      .gte("date_fin", dateDebut.toISOString())
      .lte("date_fin", dateFin.toISOString());

    if (error) {
      console.error(`[cron/rappel] Erreur requête J-${joursRestants}:`, error);
      continue;
    }
    if (!abonnements?.length) continue;

    // Idempotence : un rappel (abonnement, J-n) déjà parti n'est jamais renvoyé.
    const types = abonnements.map((a) => typeRappelExpiration(a.id, joursRestants));
    const { data: dejaEnvoyes } = await supabase
      .from("email_sent_log")
      .select("type")
      .in("type", types)
      .eq("status", "SENT");
    const deja = new Set((dejaEnvoyes ?? []).map((l: { type: string }) => l.type));

    for (const abo of abonnements) {
      const type = typeRappelExpiration(abo.id, joursRestants);
      if (deja.has(type)) {
        skipped++;
        continue;
      }
      try {
        const profile = abo.profiles as unknown as
          | { nom_complet?: string; statut_abonnement: string | null; date_expiration_abonnement: string | null }
          | null;
        if (profile && accesContinue({ statut: profile.statut_abonnement, expiration: profile.date_expiration_abonnement }, abo.date_fin)) {
          skipped++;
          continue;
        }
        const { data: userData } = await supabase.auth.admin.getUserById(abo.user_id);
        const email = userData?.user?.email;
        const nomComplet = profile?.nom_complet || "Champion";

        // Abonné sans e-mail (adresse technique) : Steph le relance sur WhatsApp.
        if (!email || estAdresseTechnique(email)) {
          skipped++;
          continue;
        }

        // `abonnements.plan_id` est l'UUID de la table `plans` : on passe par son nom
        // (« Performance » → Pro). Formule inconnue : ni nom ni prix dans l'e-mail.
        const planTable = (Array.isArray(abo.plans) ? abo.plans[0] : abo.plans) as { nom?: string } | null;
        const plan = planDepuisNomTable(planTable?.nom);
        const { subject, html } = templateRappelExpiration({
          nomComplet,
          email,
          plan,
          dateFin: abo.date_fin,
          joursRestants,
        });

        payloads.push({ to: email, subject, html, meta: { joursRestants, user_id: abo.user_id, type } });
      } catch (err) {
        console.error(`[cron/rappel] Prep J-${joursRestants} échouée pour ${abo.user_id}:`, err);
        skipped++;
      }
    }
  }

  // ── Étape 2 : envoi en batch avec throttling unifié ──────────────────────
  const result = await sendEmailBatch(payloads);

  // Journal (email_sent_log) : chaque rappel parti ou refusé laisse une trace.
  for (const d of result.details) {
    const userId = d.meta?.user_id;
    const type = d.meta?.type;
    if (typeof userId !== "string" || typeof type !== "string" || !type.startsWith("RAPPEL_EXPIRATION_J")) continue;
    const erreur = await journaliserEmail(supabase, {
      userId, email: d.email, type: type as TypeRappelExpiration, ok: d.ok, erreur: d.error ?? null,
    });
    if (erreur) console.error(`[cron/rappel] journal ${type} :`, erreur);
  }

  // Log des échecs pour debug
  const echecs = result.details.filter((d) => !d.ok);
  if (echecs.length > 0) {
    console.error(`[cron/rappel] ${echecs.length} échecs Resend :`, echecs.slice(0, 5));
  }

  console.log(`[cron/rappel-expiration] Résultat: sent=${result.sent} errors=${result.failed} skipped=${skipped} duration_ms=${result.duration_ms}`);

  return NextResponse.json({
    success:     true,
    timestamp:   now.toISOString(),
    sent:        result.sent,
    errors:      result.failed,
    skipped,
    duration_ms: result.duration_ms,
  });
}
