/**
 * Accès ouvert par un paiement en ligne (carte, Paystack) et renouvellement
 * automatique par carte. Règles : lib/paiement/reabonnement.ts.
 */
import Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Plan } from "@/types";
import { resolvePlanUuid } from "@/lib/plans/resolve";
import { planDepuisNomTable } from "@/lib/plans/noms";
import {
  RANG, dernierJourAcces, estPayant, palierDeFormule, type EtatAbonne, type Palier,
} from "@/lib/paiement/activation-mobile-money";
import { accesFixe, accesOuvert, refusAchat, type Acces } from "@/lib/paiement/reabonnement";

export function clientStripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || !key.startsWith("sk_")) return null;
  return new Stripe(key, { apiVersion: "2025-03-31.basil", httpClient: Stripe.createFetchHttpClient() });
}

/**
 * Prolonge l'accès pour un paiement, UNE fois. Les jours s'ajoutant à la date de
 * fin en cours, un second passage (webhook, page de succès, nouvel essai après une
 * panne) compterait le même paiement deux fois : la fonction SQL `appliquer_acces`
 * écrit ensemble le profil et la marque `metadata.acces`. Si un autre paiement
 * est passé entre la lecture et l'écriture, on recalcule sur le nouvel état.
 *
 * `repris` = paiement déjà compté : `acces` est alors l'accès du membre aujourd'hui.
 */
export async function appliquerAcces(
  supabase: SupabaseClient,
  o: { txId: string; userId: string; paye: Palier; dureeJours: number; formule: string },
): Promise<{ acces: Acces; metadata: object; repris: boolean } | { erreur: string }> {
  for (let essai = 0; essai < 5; essai++) {
    const [{ data: profil, error: profilErr }, { data: tx, error: txErr }] = await Promise.all([
      supabase.from("profiles").select("statut_abonnement, date_expiration_abonnement").eq("id", o.userId).single(),
      supabase.from("transactions").select("metadata").eq("id", o.txId).single(),
    ]);
    if (profilErr || !profil) return { erreur: `lecture profil: ${profilErr?.message ?? "introuvable"}` };
    if (txErr || !tx) return { erreur: `lecture transaction: ${txErr?.message ?? "introuvable"}` };

    const etat: EtatAbonne = { statut: profil.statut_abonnement ?? null, expiration: profil.date_expiration_abonnement ?? null };
    const deja = accesFixe(tx.metadata);
    if (deja) {
      const acces = estPayant(etat.statut) ? { debut: deja.debut, fin: etat.expiration, statut: etat.statut } : deja;
      return { acces, metadata: tx.metadata, repris: true };
    }

    const acces = accesOuvert(etat, o.paye, o.dureeJours, new Date());
    const { data: applique, error } = await supabase.rpc("appliquer_acces", {
      p_transaction: o.txId,
      p_membre: o.userId,
      p_statut_lu: etat.statut,
      p_expiration_lue: etat.expiration,
      p_acces: acces,
      p_formule: acces.statut === o.paye ? o.formule : null, // niveau supérieur gardé : sa formule aussi
    });
    if (error) return { erreur: `accès non ouvert: ${error.message}` };
    if (applique) return { acces, metadata: { ...tx.metadata, acces }, repris: false };
  }
  return { erreur: "accès modifié pendant l'activation, à réessayer" };
}

/**
 * Ouvre l'accès acheté : le profil d'abord (c'est lui qui ouvre les pronostics),
 * puis la ligne `abonnements`, qui porte l'identifiant de la transaction : un
 * second passage réécrit la même ligne. L'achat remplace les renouvellements
 * précédents, sauf s'il est traité en retard, après un achat plus récent d'un
 * niveau au moins égal (`plusRecent`) : il ajoute alors seulement ses jours.
 */
export async function ouvrirAcces(
  supabase: SupabaseClient,
  o: {
    tx: { id: string; created_at: string };
    userId: string;
    paye: Palier;
    dureeJours: number;
    planId: string;
    plan?: Plan;
    abonnementStripe?: string | null;
    clientStripe?: string | null;
  },
) {
  const { abonnementStripe = null } = o;
  // Lus avant d'écrire, et dans cet ordre : un achat fait au même moment et absent
  // d'ici ne sera ni clos ni arrêté.
  const anciennes = await reconductionsEnCours(supabase, o.userId);
  if (anciennes.error) return { erreur: `lecture renouvellements: ${anciennes.error.message}` };
  const { data: actives, error: activesErr } = await supabase
    .from("abonnements")
    .select("id, created_at, stripe_subscription_id, auto_renouvellement, plan:plan_id(nom)")
    .eq("user_id", o.userId)
    .eq("statut", "ACTIF");
  if (activesErr) return { erreur: `lecture abonnements: ${activesErr.message}` };
  const plusRecent = actives.find((a) => {
    if (abonnementStripe && a.stripe_subscription_id === abonnementStripe) return false; // le même, déjà renouvelé
    const palier = palierDeFormule(planDepuisNomTable((a.plan as { nom?: string } | null)?.nom)?.id ?? "");
    return Date.parse(a.created_at) > Date.parse(o.tx.created_at) && !!palier && RANG[palier] >= RANG[o.paye];
  });

  const ouvert = await appliquerAcces(supabase, {
    txId: o.tx.id, userId: o.userId, paye: o.paye, dureeJours: o.dureeJours, formule: o.planId,
  });
  if ("erreur" in ouvert) return ouvert;
  const { acces } = ouvert;

  let renouvellement: Stripe.Subscription | null = null;
  if (abonnementStripe && (plusRecent || !acces.fin)) {
    const erreur = await arreterReconduction(supabase, abonnementStripe);
    if (erreur) return { erreur: `renouvellement ${abonnementStripe} non arrêté: ${erreur}` };
  } else if (abonnementStripe) {
    // Il a pu être annulé depuis l'achat (activation reprise après une panne) : ne pas l'annoncer actif.
    const sub = await clientStripe()?.subscriptions.retrieve(abonnementStripe).catch(() => null);
    if (!sub) return { erreur: `renouvellement ${abonnementStripe} illisible` };
    if (sub.status !== "canceled") renouvellement = sub;
  }

  const resultat = { ...ouvert, renouvellement, plusRecent, abonnementId: null as string | null };
  if (plusRecent) {
    if (!acces.fin) return resultat;
    const { error } = await supabase
      .from("abonnements")
      .update({ date_fin: dernierJourAcces(acces.fin) })
      .eq("id", plusRecent.id);
    return error ? { erreur: `prolongation abonnement: ${error.message}` } : { ...resultat, abonnementId: plusRecent.id as string };
  }

  if (acces.fin) {
    // Seulement les lignes vues au départ : celle d'un achat simultané reste ouverte.
    const { error: clotureErr } = await supabase
      .from("abonnements")
      .update({ statut: "EXPIRE" })
      .in("id", actives.map((a) => a.id));
    if (clotureErr) return { erreur: `clôture abonnements: ${clotureErr.message}` };

    const erreur = await enregistrerAbonnement(supabase, {
      ...o, debut: acces.debut, fin: acces.fin, reconduit: !!renouvellement, abonnementStripe,
    });
    if (erreur) {
      console.error(`[acces-paiement] ligne abonnements ${o.tx.id}: ${erreur}`);
      // Sans cette ligne, le membre ne pourrait pas annuler son renouvellement.
      if (renouvellement) return { erreur: `abonnement non enregistré: ${erreur}` };
    } else {
      resultat.abonnementId = o.tx.id;
    }
  }
  // Non bloquant : en cas d'échec, le membre voit toujours le bouton d'annulation
  // et le prélèvement suivant réessaie l'arrêt.
  for (const { stripe_subscription_id: id } of anciennes.lignes) {
    if (id === abonnementStripe) continue;
    const erreur = await arreterReconduction(supabase, id);
    if (erreur) console.error(`[acces-paiement] renouvellement ${id} NON arrêté pour ${o.userId}: ${erreur}`);
  }
  return resultat;
}

/**
 * Écrit la ligne `abonnements` d'un paiement (dates et bouton d'annulation), sous
 * l'identifiant de la transaction. Rend la raison d'un échec, ou null.
 */
export async function enregistrerAbonnement(
  supabase: SupabaseClient,
  o: {
    tx: { id: string; created_at: string };
    userId: string;
    plan?: Plan;
    debut: string;
    fin: string;
    reconduit: boolean;
    abonnementStripe: string | null;
    clientStripe?: string | null;
  },
): Promise<string | null> {
  // Pas de ligne pour les formules de test, absentes de la table `plans`.
  const planUuid = o.plan ? await resolvePlanUuid(o.plan) : null;
  if (!planUuid) return "formule absente de la table plans";
  const { error } = await supabase.from("abonnements").upsert({
    id: o.tx.id,
    user_id: o.userId,
    plan_id: planUuid,
    date_debut: o.debut.slice(0, 10),
    date_fin: dernierJourAcces(o.fin),
    statut: "ACTIF",
    auto_renouvellement: o.reconduit,
    stripe_subscription_id: o.abonnementStripe,
    stripe_customer_id: o.clientStripe ?? null,
    created_at: o.tx.created_at, // date de l'achat, pas du traitement : elle départage deux achats
  });
  return error?.message ?? null;
}

/** Texte de l'e-mail quand un paiement ajoute ses jours à l'accès ouvert par un autre pack. */
export function noteAjout(enCours: { auto_renouvellement: boolean }): string {
  return "Ces jours s'ajoutent à votre accès en cours." + (enCours.auto_renouvellement
    ? " Votre pack actuel continue de se renouveler automatiquement ; vous pouvez l'arrêter dans votre espace membre."
    : " Vous recevrez un rappel 3 jours avant expiration.");
}

/**
 * Renouvellements par carte encore en cours chez Stripe. Le statut de la ligne ne
 * compte pas : après une carte refusée, l'accès a expiré mais Stripe réessaie.
 */
export async function reconductionsEnCours(supabase: SupabaseClient, userId: string) {
  const { data, error } = await supabase
    .from("abonnements")
    .select("stripe_subscription_id, statut")
    .eq("user_id", userId)
    .eq("auto_renouvellement", true)
    .not("stripe_subscription_id", "is", null);
  return { lignes: (data ?? []) as { stripe_subscription_id: string; statut: string }[], error };
}

/**
 * Arrête un renouvellement chez Stripe, tout de suite : `cancel_at_period_end`
 * laisserait partir un prélèvement déjà lancé ou en cours de nouvel essai. L'accès
 * payé n'est pas touché, il dépend de nos dates. Rend la raison d'un échec, ou null.
 */
export async function arreterReconduction(supabase: SupabaseClient, abonnementStripe: string): Promise<string | null> {
  const stripe = clientStripe();
  if (!stripe) return "Stripe non configuré";
  try {
    await stripe.subscriptions.cancel(abonnementStripe);
  } catch (e) {
    const etat = await stripe.subscriptions.retrieve(abonnementStripe).catch(() => null);
    if (etat?.status !== "canceled") return (e as Error)?.message || "arrêt refusé";
  }
  const { error } = await supabase
    .from("abonnements")
    .update({ auto_renouvellement: false })
    .eq("stripe_subscription_id", abonnementStripe);
  return error?.message ?? null;
}

/** Contrôle avant d'ouvrir une page de paiement : null si l'achat est possible. */
export async function controlerAchat(
  supabase: SupabaseClient,
  userId: string,
  plan: Plan,
): Promise<{ status: number; error: string } | null> {
  if (!palierDeFormule(plan.id)) return null;
  const { data: profil, error } = await supabase
    .from("profiles")
    .select("statut_abonnement, date_expiration_abonnement")
    .eq("id", userId)
    .single();
  const reconductions = await reconductionsEnCours(supabase, userId);
  if (error || !profil || reconductions.error) {
    console.error("[controlerAchat]", error?.message ?? reconductions.error?.message ?? "profil introuvable");
    return { status: 500, error: "Paiement indisponible pour le moment. Réessayez." };
  }
  const refus = refusAchat(
    { statut: profil.statut_abonnement ?? null, expiration: profil.date_expiration_abonnement ?? null },
    reconductions.lignes.some((l) => l.statut === "ACTIF"),
    plan,
    new Date(),
  );
  return refus ? { status: 409, error: refus } : null;
}
