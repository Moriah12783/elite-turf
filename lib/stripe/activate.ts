import type Stripe from "stripe";
import { createServiceClient } from "@/lib/supabase/server";
import { PLAN_CONFIG } from "@/types";
import { extractSubscriptionId, renewalTxId, renewalTxRef, unixToISO } from "@/lib/stripe/renewal";
import { transactionDejaTraitee } from "@/lib/paiement/controle-paiement";
import { MARGE_RECONDUCTION_JOURS } from "@/lib/paiement/reabonnement";
import { dernierJourAcces } from "@/lib/paiement/activation-mobile-money";
import { appliquerAcces, arreterReconduction, clientStripe, enregistrerAbonnement, noteAjout, ouvrirAcces } from "@/lib/abonnements/acces-paiement";
import { sendEmailDetailed } from "@/lib/email";
import { journaliserEmail, TYPES_JOURNAL } from "@/lib/email/journal";
import { templateConfirmationPaiement } from "@/lib/email/templates/confirmation-paiement";

export interface StripeActivationResult {
  ok: boolean;
  reason?: string;
  alreadyActivated?: boolean;
}

function getSubscriptionStatus(planNom: string): "STARTER" | "PRO" | "ELITE" {
  if (planNom === "Elite") return "ELITE";
  if (planNom === "Pro" || planNom === "Performance") return "PRO";
  return "STARTER";
}

/** Date lue chez Stripe : l'activation peut passer bien après le paiement. */
function prochainPrelevement(sub: Stripe.Subscription, jours: number): string {
  return unixToISO(sub.items?.data?.[0]?.current_period_end) ?? new Date(Date.now() + jours * 86_400_000).toISOString();
}

/**
 * Active un abonnement à partir d'une Checkout Session Stripe PAYÉE.
 *
 * Réutilisé par le webhook Stripe ET par le filet de la page de succès
 * (defense-in-depth : l'activation ne doit pas dépendre uniquement du webhook).
 *
 * Principes (audit 2026-06-13) :
 *  - L'ACCÈS (`profiles`) est prolongé une fois par transaction (jours restants
 *    ajoutés), puis la ligne `abonnements` : lib/abonnements/acces-paiement.
 *  - Idempotent : si la transaction liée est réglée ou remboursée, on ne refait
 *    rien. Sans transaction, pas d'accès : le checkout l'enregistre AVANT
 *    d'ouvrir la page Stripe.
 *  - On n'écrase PAS `reference_operateur` (référence stable ET-STRIPE-…).
 */
export async function activateSubscriptionFromStripeSession(
  session: Stripe.Checkout.Session,
): Promise<StripeActivationResult> {
  const meta = session.metadata ?? {};
  const userId = meta.user_id;
  const planId = meta.plan_id;
  const planNom = meta.plan_nom || "";
  const duree = Number(meta.duree_jours) || 30;
  const txId = meta.transaction_id;
  const email = session.customer_email || meta.user_email || undefined;

  // Renouvellement automatique : en mode "subscription", Stripe rattache une
  // Subscription (sub_…) + un Customer (cus_…) à la session. On les mémorise
  // pour pouvoir annuler le renouvellement plus tard (espace membre).
  const stripeSubscriptionId =
    typeof session.subscription === "string" ? session.subscription : null;
  const stripeCustomerId =
    typeof session.customer === "string" ? session.customer : null;
  const isAutoRenew = session.mode === "subscription" || !!stripeSubscriptionId;

  if (!userId || !planId) {
    return { ok: false, reason: "Métadonnées manquantes (user_id/plan_id)" };
  }

  if (session.payment_status !== "paid") {
    return { ok: false, reason: `payment_status=${session.payment_status}` };
  }

  const supabase = createServiceClient();
  const plan = PLAN_CONFIG.find((p) => p.id === planId);

  // Idempotence : un paiement déjà traité (ou remboursé) n'ouvre plus d'accès.
  // Lecture en échec → on n'active pas à l'aveugle : Stripe renvoie le webhook.
  const { data: tx, error: txErr } = await supabase
    .from("transactions")
    .select("id, statut, created_at")
    .eq("reference_operateur", txId ?? "")
    .maybeSingle();
  if (txErr || !tx) {
    return { ok: false, reason: `transaction ${txId} (session ${session.id}): ${txErr?.message ?? "introuvable"}` };
  }
  if (transactionDejaTraitee(tx.statut)) {
    return { ok: true, alreadyActivated: true };
  }

  const statut = getSubscriptionStatus(planNom);
  const ouverture = await ouvrirAcces(supabase, {
    tx, userId, planId, plan,
    paye: statut,
    dureeJours: duree + (isAutoRenew ? MARGE_RECONDUCTION_JOURS : 0),
    abonnementStripe: stripeSubscriptionId,
    clientStripe: stripeCustomerId,
  });
  if ("erreur" in ouverture) return { ok: false, reason: ouverture.erreur };
  const { acces, renouvellement, plusRecent } = ouverture;

  // Transaction SUCCES (sans écraser reference_operateur). Webhook et page de
  // succès peuvent arriver ensemble : seul celui qui la règle envoie l'e-mail.
  const { data: reglee, error: marqueErr } = await supabase
    .from("transactions")
    .update({
      statut: "SUCCES",
      abonnement_id: ouverture.abonnementId,
      metadata: {
        ...ouverture.metadata,
        provider: "stripe",
        stripe_session: session.id,
        stripe_payment_intent: (session.payment_intent as string) ?? null,
      },
    })
    .eq("id", tx.id)
    .neq("statut", "SUCCES")
    .select("id");
  if (marqueErr) return { ok: false, reason: `transaction ${txId} non marquée: ${marqueErr.message}` };
  if (!reglee?.length) return { ok: true, alreadyActivated: true };

  // Email de confirmation (best-effort).
  try {
    if (email) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("nom_complet")
        .eq("id", userId)
        .single();

      const planNomAffiche: "Starter" | "Pro" | "Elite" =
        statut === "ELITE" ? "Elite" : statut === "PRO" ? "Pro" : "Starter";
      const montantEur = session.amount_total ? session.amount_total / 100 : plan?.prix_eur ?? 0;

      const { subject, html } = templateConfirmationPaiement({
        nomComplet: (profile?.nom_complet as string) || email,
        email,
        planNom: planNomAffiche,
        montantEur,
        dateDebut: acces.debut,
        dateFin: acces.fin,
        statutAbonnement: acces.statut,
        reconduction: renouvellement
          ? { montantEur, jours: duree, prochain: prochainPrelevement(renouvellement, duree) }
          : undefined,
        note: plusRecent && noteAjout(plusRecent),
      });
      // Envoi + trace dans email_sent_log (06/10/2026) : avant, un échec ne
      // laissait qu'un console.error. Toujours non bloquant pour l'activation.
      const envoi = await sendEmailDetailed({ to: email, subject, html });
      if (!envoi.ok) console.error(`[stripe/activate] confirmation NON envoyée à ${email} :`, envoi.error);
      const erreurJournal = await journaliserEmail(supabase, {
        userId,
        email,
        type: TYPES_JOURNAL.CONFIRMATION_PAIEMENT_CARTE,
        ok: envoi.ok,
        erreur: envoi.error,
      });
      if (erreurJournal) console.error("[stripe/activate] confirmation non journalisée :", erreurJournal);
    }
  } catch (e) {
    console.error("[stripe/activate] email non bloquant:", e);
  }

  console.log(`[stripe/activate] ✅ Activé userId=${userId} plan=${planNom} expire=${acces.fin}`);
  return { ok: true, alreadyActivated: false };
}

/**
 * Récupère une Checkout Session par id et l'active si `payment_status === "paid"`.
 * Filet appelé par la page de succès au cas où le webhook ne passe pas.
 */
export async function verifyAndActivateStripe(
  sessionId: string,
): Promise<StripeActivationResult> {
  const stripe = clientStripe();
  if (!stripe) return { ok: false, reason: "Stripe non configuré" };

  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.payment_status !== "paid") {
      return { ok: false, reason: `payment_status=${session.payment_status}` };
    }
    return await activateSubscriptionFromStripeSession(session);
  } catch (e) {
    return { ok: false, reason: (e as Error)?.message || "retrieve session échoué" };
  }
}

/**
 * Prolonge l'accès lors d'un RENOUVELLEMENT automatique
 * (webhook `invoice.paid`, billing_reason = `subscription_cycle`).
 *
 * Principes (cohérents avec l'activation initiale) :
 *  - Idempotent par `invoice.id` (référence de transaction stable) → un webhook
 *    rejoué ne double pas l'accès ni l'audit.
 *  - Les métadonnées (user_id, plan, durée) sont portées par la Subscription
 *    (posées au checkout) → on les relit en récupérant la subscription.
 *  - La transaction est créée EN_ATTENTE, puis l'ACCÈS (`profiles`), la ligne
 *    `abonnements`, la transaction SUCCES et l'e-mail.
 *  - Formule remplacée entre-temps par un autre achat : les jours payés
 *    s'ajoutent, le niveau en cours est gardé, et ce renouvellement est arrêté.
 */
export async function activateRenewalFromInvoice(
  invoice: Stripe.Invoice,
): Promise<StripeActivationResult> {
  const subId = extractSubscriptionId(invoice as never);
  if (!subId) return { ok: true, alreadyActivated: true }; // facture hors abonnement

  const supabase = createServiceClient();
  const txRef = renewalTxRef(invoice.id ?? subId);

  // Idempotence : facture déjà comptabilisée (ou remboursée) → ne rien refaire.
  const { data: existing, error: existingErr } = await supabase
    .from("transactions")
    .select("id, statut, created_at")
    .eq("reference_operateur", txRef)
    .maybeSingle();
  if (existingErr) return { ok: false, reason: `lecture transaction: ${existingErr.message}` };
  if (transactionDejaTraitee(existing?.statut)) return { ok: true, alreadyActivated: true };

  const stripe = clientStripe();
  if (!stripe) return { ok: false, reason: "Stripe non configuré" };

  // Métadonnées portées par la Subscription (posées au checkout via subscription_data).
  const sub = await stripe.subscriptions.retrieve(subId);
  const meta = sub.metadata ?? {};
  const userId = meta.user_id;
  const planId = meta.plan_id;
  const planNom = meta.plan_nom || "";
  const duree = Number(meta.duree_jours) || 30;
  const email =
    meta.user_email ||
    (typeof invoice.customer_email === "string" ? invoice.customer_email : undefined);

  if (!userId || !planId) {
    return { ok: false, reason: "Métadonnées subscription manquantes (user_id/plan_id)" };
  }

  const statut = getSubscriptionStatus(planNom);
  const plan = PLAN_CONFIG.find((p) => p.id === planId);

  // Ligne d'audit du renouvellement, reprise telle quelle après une panne.
  let tx = existing;
  if (!tx) {
    const { data, error } = await supabase
      .from("transactions")
      .insert({
        id: renewalTxId(invoice.id ?? subId),
        user_id: userId,
        montant_fcfa: plan?.prix_fcfa ?? Math.round(((invoice.amount_paid || 0) / 100) * 655.957),
        devise: "EUR",
        methode: "STRIPE",
        statut: "EN_ATTENTE",
        reference_operateur: txRef,
        date_transaction: new Date().toISOString(),
        metadata: { provider: "stripe", renouvellement: true, stripe_invoice: invoice.id, stripe_subscription: subId },
      })
      .select("id, statut, created_at")
      .single();
    if (error || !data) return { ok: false, reason: `transaction ${txRef} non enregistrée: ${error?.message}` };
    tx = data;
  }

  // La ligne ACTIF la plus récente n'est pas la sienne = le membre a acheté autre chose depuis.
  const { data: actives, error: activesErr } = await supabase
    .from("abonnements")
    .select("id, created_at, stripe_subscription_id, auto_renouvellement")
    .eq("user_id", userId)
    .eq("statut", "ACTIF");
  if (activesErr) return { ok: false, reason: `lecture abonnements: ${activesErr.message}` };
  const [derniere] = [...actives].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const remplacant = derniere?.stripe_subscription_id === subId ? undefined : derniere;

  const ouvert = await appliquerAcces(supabase, {
    txId: tx.id, userId, paye: statut, dureeJours: duree, formule: planId,
  });
  if ("erreur" in ouvert) return { ok: false, reason: ouvert.erreur };
  const { acces } = ouvert;

  let abonnementId: string | null = null;
  if (acces.fin) {
    // La ligne peut être EXPIRE (carte refusée, puis acceptée) : elle redevient ACTIF.
    const prolonge = supabase.from("abonnements").update({ date_fin: dernierJourAcces(acces.fin), statut: "ACTIF" });
    const { data: ab, error: abErr } = await (remplacant
      ? prolonge.eq("id", remplacant.id)
      : prolonge.eq("stripe_subscription_id", subId)
    ).select("id");
    if (abErr) return { ok: false, reason: `prolongation abonnement: ${abErr.message}` };
    abonnementId = ab?.[0]?.id ?? null;
    if (!abonnementId && sub.status !== "canceled") {
      // Ligne jamais enregistrée à l'achat : sans elle, le membre ne pourrait pas annuler.
      const erreur = await enregistrerAbonnement(supabase, {
        tx, userId, plan, debut: acces.debut, fin: acces.fin, reconduit: true,
        abonnementStripe: subId, clientStripe: typeof sub.customer === "string" ? sub.customer : null,
      });
      if (erreur) return { ok: false, reason: `renouvellement ${subId} sans ligne abonnements: ${erreur}` };
      abonnementId = tx.id;
    }
  }

  const { data: reglee, error: marqueErr } = await supabase
    .from("transactions")
    .update({ statut: "SUCCES", abonnement_id: abonnementId })
    .eq("id", tx.id)
    .neq("statut", "SUCCES")
    .select("id");
  if (marqueErr) return { ok: false, reason: `transaction ${txRef} non marquée: ${marqueErr.message}` };
  if (!reglee?.length) return { ok: true, alreadyActivated: true };

  let reconduit = sub.status !== "canceled";
  if (remplacant || !acces.fin) {
    const erreur = await arreterReconduction(supabase, subId);
    if (erreur) console.error(`[stripe/renewal] ${subId} inutile mais NON arrêté: ${erreur}`);
    reconduit = false;
  }

  // E-mail de confirmation de renouvellement (best-effort).
  try {
    if (email) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("nom_complet")
        .eq("id", userId)
        .single();

      const planNomAffiche: "Starter" | "Pro" | "Elite" =
        statut === "ELITE" ? "Elite" : statut === "PRO" ? "Pro" : "Starter";

      const montantEur = invoice.amount_paid ? invoice.amount_paid / 100 : plan?.prix_eur ?? 0;

      const { subject, html } = templateConfirmationPaiement({
        nomComplet: (profile?.nom_complet as string) || email,
        email,
        planNom: planNomAffiche,
        montantEur,
        dateDebut: acces.debut,
        dateFin: acces.fin,
        statutAbonnement: acces.statut,
        reconduction: reconduit ? { montantEur, jours: duree, prochain: prochainPrelevement(sub, duree) } : undefined,
        note: remplacant && noteAjout(remplacant),
      });
      // Envoi + trace dans email_sent_log (06/10/2026), non bloquant.
      const envoi = await sendEmailDetailed({ to: email, subject, html });
      if (!envoi.ok) console.error(`[stripe/renewal] confirmation NON envoyée à ${email} :`, envoi.error);
      const erreurJournal = await journaliserEmail(supabase, {
        userId,
        email,
        type: TYPES_JOURNAL.CONFIRMATION_RENOUVELLEMENT_CARTE,
        ok: envoi.ok,
        erreur: envoi.error,
      });
      if (erreurJournal) console.error("[stripe/renewal] confirmation non journalisée :", erreurJournal);
    }
  } catch (e) {
    console.error("[stripe/renewal] email non bloquant:", e);
  }

  console.log(`[stripe/renewal] ✅ Renouvelé userId=${userId} plan=${planNom} expire=${acces.fin}`);
  return { ok: true, alreadyActivated: false };
}
