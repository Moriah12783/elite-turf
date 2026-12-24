import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { PLAN_CONFIG } from "@/types";
import { ouvrirAcces, reconductionsEnCours } from "@/lib/abonnements/acces-paiement";
import { accesFixe } from "@/lib/paiement/reabonnement";
import {
  palierDeFormule,
  avertissements,
  estActif,
  estPayant,
  formuleDeTransaction,
  estPaiementCarte,
} from "@/lib/paiement/activation-mobile-money";
import { envoyerConfirmationAbonnement } from "@/lib/abonnements/confirmation";
import { fetchPaystackTransaction } from "@/lib/paystack/activate";
import { ecartMontantPaystack } from "@/lib/paiement/controle-paiement";

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://www.elite-turf.fr");

function redirect(path: string) {
  return NextResponse.redirect(`${APP_URL}${path}`, { status: 302 });
}

const erreur = (code: string) => redirect(`/admin/paiements?error=${code}`);

/**
 * POST /api/admin/paiements/valider — bouton « ✓ Valider » de /admin/paiements.
 *
 * Valide un paiement Mobile Money resté EN_ATTENTE (ancien circuit Paystack)
 * dont l'argent a bien été reçu. Les nouveaux paiements Orange Money / Wave
 * passent par le bouton « Activer » de /admin/utilisateurs (PR #370).
 *
 * Corrigé le 06/10/2026 (GO de Steph) : la formule était lue par
 * `transactions.abonnement_id`, qu'aucune route d'initiation n'écrit — toujours
 * null —, donc « PRO, 30 jours » était appliqué à TOUT paiement (un Starter
 * validé devenait 30 jours de Pro, e-mail « Pro » compris). Désormais :
 *   - formule = celle enregistrée avec le paiement (`metadata.plan_id`) ;
 *     inconnue → refus, on ne devine pas ;
 *   - mêmes règles que le bouton « Activer » (lib/paiement/activation-mobile-money.ts) :
 *     abonné encore actif → jours ajoutés après sa date de fin ; refus si
 *     paiement par carte, renouvellement par carte en cours, accès permanent ;
 *   - référence Paystack (ET-PS-) → refus si Paystack ne confirme pas la somme ;
 *   - même ouverture d'accès que les paiements en ligne (ouvrirAcces) : un double
 *     clic, ou une activation automatique au même moment, ne compte qu'une fois.
 *     En échec, la transaction reste EN_ATTENTE et l'admin peut réessayer ;
 *   - e-mail de confirmation journalisé (lib/abonnements/confirmation.ts).
 */
export async function POST(req: NextRequest) {
  // ── Auth admin ──────────────────────────────────────────────────────────
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return redirect("/connexion?redirect=/admin/paiements");

  const admin = createServiceClient();
  const { data: adminProfile } = await admin.from("profiles").select("role").eq("id", user.id).single();
  if (!adminProfile || adminProfile.role !== "ADMIN") return redirect("/");

  // ── Transaction ─────────────────────────────────────────────────────────
  const formData = await req.formData();
  const txId = formData.get("id") as string | null;
  if (!txId) return erreur("id_manquant");

  const { data: tx, error: txErr } = await admin
    .from("transactions")
    .select("id, user_id, statut, methode, montant_fcfa, reference_operateur, created_at, metadata")
    .eq("id", txId)
    .single();
  if (txErr || !tx) {
    console.error("[Valider] Transaction introuvable:", txErr?.message);
    return erreur("transaction_introuvable");
  }
  if (tx.statut === "SUCCES") return erreur("deja_valide");
  if (tx.statut !== "EN_ATTENTE") return erreur("statut_invalide");
  if (estPaiementCarte(tx)) return erreur("paiement_carte");
  if (tx.reference_operateur?.startsWith("ET-PS-")) {
    const paiement = await fetchPaystackTransaction(tx.reference_operateur);
    if (paiement?.status !== "success" || ecartMontantPaystack(paiement, tx.montant_fcfa)) {
      return erreur("paystack_non_confirme");
    }
  }

  const formule = formuleDeTransaction(tx.metadata);
  const plan = formule ? PLAN_CONFIG.find((p) => p.id === formule) : undefined;
  const palier = formule ? palierDeFormule(formule) : null;
  if (!plan || !palier) return erreur("formule_inconnue");

  // ── Abonné ──────────────────────────────────────────────────────────────
  const { data: profil, error: errProfil } = await admin
    .from("profiles")
    .select("id, email, nom_complet, statut_abonnement, date_expiration_abonnement")
    .eq("id", tx.user_id)
    .single();
  if (errProfil || !profil) return erreur("membre_introuvable");

  const { lignes: aboCarte, error: errCarte } = await reconductionsEnCours(admin, profil.id);
  if (errCarte) return erreur("erreur_controle");
  if (aboCarte.length > 0) return erreur("renouvellement_carte");

  const maintenant = new Date();
  const etat = { statut: profil.statut_abonnement ?? null, expiration: profil.date_expiration_abonnement ?? null };
  // Déjà compté par une activation automatique interrompue : il ne reste qu'à
  // régler la transaction, l'accès ne bouge plus.
  const dejaCompte = !!accesFixe(tx.metadata);
  if (!dejaCompte) {
    if (estPayant(etat.statut) && !etat.expiration) return erreur("acces_permanent");
    // « Valider » agit en un clic, sans aperçu : pas de passage silencieux à une
    // formule inférieure pour un abonné encore actif. « Activer » (Gérer les
    // membres) affiche l'avertissement et laisse l'admin décider.
    if (avertissements(etat, palier, maintenant).length > 0) return erreur("retrogradation");
  }

  // ── 1. L'accès (profil), puis la ligne `abonnements` ────────────────────
  const ouverture = await ouvrirAcces(admin, {
    tx, userId: profil.id, paye: palier, dureeJours: plan.duree_jours, planId: plan.id, plan,
  });
  if ("erreur" in ouverture) {
    console.error("[Valider] Activation impossible:", ouverture.erreur);
    return erreur("erreur_activation");
  }
  const { acces, abonnementId } = ouverture;

  // ── 2. La transaction : EN_ATTENTE → SUCCES, si personne ne l'a déjà fait ─
  const { data: reglee, error: errRegle } = await admin
    .from("transactions")
    .update({ statut: "SUCCES", abonnement_id: abonnementId })
    .eq("id", txId)
    .eq("statut", "EN_ATTENTE")
    .select("id");
  if (errRegle) {
    console.error("[Valider] Erreur update transaction:", errRegle.message);
    return erreur("erreur_transaction");
  }
  if (!reglee?.length) return erreur("deja_valide");

  // ── 3. L'e-mail de confirmation (journalisé) ────────────────────────────
  const envoi = !acces.fin ? { ok: true } : await envoyerConfirmationAbonnement(admin, {
    id:         profil.id,
    email:      profil.email,
    nomComplet: profil.nom_complet ?? null,
    palier:     acces.statut,
    expiration: acces.fin,
  });

  const prolongation = !dejaCompte && estActif(etat, maintenant);
  console.log(
    `[Valider] ✓ Transaction ${txId} validée → user ${profil.id} → ${acces.statut} jusqu'au ${acces.fin}` +
      (prolongation ? " (prolongation)" : ""),
  );

  const params = new URLSearchParams({ success: acces.statut });
  if (acces.fin) params.set("expire", acces.fin.slice(0, 10));
  if (prolongation) params.set("prolonge", "1");
  if (!envoi.ok) params.set("email", "echec");
  if (!abonnementId && acces.fin) params.set("abonnement", "echec");
  return redirect(`/admin/paiements?${params.toString()}`);
}
