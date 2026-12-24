import { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { redirect } from "next/navigation";
import {
  Crown, Star, Zap, Calendar, Clock, TrendingUp,
  Eye, Heart, Bell, Shield, ChevronRight, ArrowRight,
  Trophy, Target, BarChart3, User, RefreshCw,
} from "lucide-react";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { PLAN_CONFIG, CONFIDENCE_CONFIG, BET_TYPE_LABELS } from "@/types";
import type { Pronostic } from "@/types";
import { whatsappUrl } from "@/lib/constants/whatsapp";
import PageHero from "@/components/layout/PageHero";
import ProfileEditForm from "@/components/membre/ProfileEditForm";
import TransactionsHistory from "@/components/membre/TransactionsHistory";
import { chargerHistoriquePaiements, idFormuleAbonne } from "@/lib/membre/historique-paiements";
import { reconductionsEnCours } from "@/lib/abonnements/acces-paiement";
import { effectiveSubscription } from "@/lib/auth/subscription";
import AnnulerRenouvellement from "@/components/membre/AnnulerRenouvellement";
import GuideUtilisation from "@/components/membre/GuideUtilisation";

export const metadata: Metadata = {
  title: "Mon Espace Membre",
  description: "Gérez votre abonnement, consultez vos pronostics et suivez vos statistiques.",
  // Page privée — ne pas indexer sur Google
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const STATUS_CONFIG = {
  GRATUIT: {
    label: "Gratuit",
    color: "text-text-secondary",
    bg: "bg-bg-elevated",
    border: "border-border",
    Icon: Zap,
  },
  STARTER: {
    label: "Starter",
    color: "text-blue-400",
    bg: "bg-blue-500/10",
    border: "border-blue-500/30",
    Icon: Zap,
  },
  PRO: {
    label: "Pro",
    color: "text-gold-primary",
    bg: "bg-gold-faint",
    border: "border-gold-primary/40",
    Icon: Star,
  },
  ELITE: {
    label: "Elite",
    color: "text-purple-400",
    bg: "bg-purple-500/10",
    border: "border-purple-500/30",
    Icon: Crown,
  },
  EXPIRE: {
    label: "Expiré",
    color: "text-status-loss",
    bg: "bg-status-loss/10",
    border: "border-status-loss/30",
    Icon: Shield,
  },
};

const RESULTAT_STYLES = {
  GAGNANT: "text-status-win bg-status-win/10 border-status-win/20",
  PERDANT: "text-status-loss bg-status-loss/10 border-status-loss/20",
  PARTIEL: "text-status-partial bg-status-partial/10 border-status-partial/20",
  EN_ATTENTE: "text-status-pending bg-status-pending/10 border-status-pending/20",
};

const RESULTAT_LABELS = {
  GAGNANT:    "✓ Gagnant",
  PERDANT:    "✗ Perdant",
  PARTIEL:    "~ Partiel",
  EN_ATTENTE: "En attente",
};

export default async function EspaceMembrePage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  // Non connecté → rediriger vers la connexion
  if (!user) {
    redirect("/auth/connexion?redirect=/espace-membre");
  }

  const serviceClient = createServiceClient();

  // Fetch en parallèle : profil + abonnement actif + pronostics récents + paiements
  // + renouvellements par carte
  const [profileRes, abonnementRes, pronosticsRes, historiquePaiements, reconductions] = await Promise.all([
    serviceClient
      .from("profiles")
      .select("nom_complet, email, phone, pays, ville, statut_abonnement, date_inscription, date_expiration_abonnement, avatar_url")
      .eq("id", user.id)
      .single(),

    serviceClient
      .from("abonnements")
      .select(`
        id, stripe_subscription_id,
        plan:plan_id(id, nom, prix_fcfa, duree_jours, acces_performance, acces_elite)
      `)
      .eq("user_id", user.id)
      .eq("statut", "ACTIF")
      .order("date_debut", { ascending: false })
      .limit(1)
      .maybeSingle(),

    serviceClient
      .from("pronostics")
      .select(`
        id, type_pari, confiance, analyse_courte, resultat, nb_vues,
        date_publication, niveau_acces,
        course:course_id(
          libelle, date_course,
          hippodrome:hippodrome_id(nom)
        )
      `)
      // Publiés seulement : un brouillon (date de publication vide) passait en tête.
      .eq("publie", true)
      .order("date_publication", { ascending: false })
      .limit(8),

    // Côté serveur (CLAUDE.md, règle 3) : null si la lecture échoue.
    chargerHistoriquePaiements(serviceClient, user.id),

    reconductionsEnCours(serviceClient, user.id),
  ]);

  const profile = profileRes.data;
  const abonnement = abonnementRes.data;
  // Affiché et annulable même accès expiré : Stripe peut encore réessayer la carte.
  const autoRenewActif = reconductions.lignes.length > 0;
  // Renouvellements illisibles : ne rien affirmer plutôt que « désactivé ».
  const hasStripeSub   = !reconductions.error && !!(abonnement as any)?.stripe_subscription_id;
  const recentPronostics = ((pronosticsRes.data as any[]) || []) as Pronostic[];

  // Calculer les stats personnelles (simplifiées)
  const statusKey = effectiveSubscription(
    profile?.statut_abonnement, profile?.date_expiration_abonnement,
  ) as keyof typeof STATUS_CONFIG;
  const statusCfg = STATUS_CONFIG[statusKey] || STATUS_CONFIG.GRATUIT;
  const StatusIcon = statusCfg.Icon;

  // Plan actif : la table `plans` dit Découverte / Performance / Elite, PLAN_CONFIG
  // Starter / Pro / Elite (la comparaison directe des noms laissait Starter et
  // Pro sans prix ni alertes). À défaut de ligne d'abonnement : statut du profil.
  const plan = (abonnement?.plan as any) as { nom: string; prix_fcfa: number; duree_jours: number } | null;
  const idFormule = idFormuleAbonne(plan?.nom, profile?.statut_abonnement);
  const planConfig = idFormule ? PLAN_CONFIG.find((p) => p.id === idFormule) ?? null : null;

  const dateExpiration = profile?.date_expiration_abonnement
    ? new Date(profile.date_expiration_abonnement)
    : null;
  const joursRestants = dateExpiration
    ? Math.max(0, Math.ceil((dateExpiration.getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
    : 0;

  const dateInscription = profile?.date_inscription
    ? new Date(profile.date_inscription).toLocaleDateString("fr-CI", {
        month: "long",
        year: "numeric",
      })
    : null;

  // Stats pronostics
  const gagnants = recentPronostics.filter((p) => p.resultat === "GAGNANT").length;
  const termines = recentPronostics.filter((p) => p.resultat !== "EN_ATTENTE").length;
  const tauxReussite = termines > 0 ? Math.round((gagnants / termines) * 100) : 0;
  // Fix 1 — prénom avec fallback sur métadonnées auth puis email
  const prenom =
    profile?.nom_complet?.split(" ")[0] ||
    (user.user_metadata?.nom_complet as string | undefined)?.split(" ")[0] ||
    user.email?.split("@")[0]?.replace(/[._\d]/g, " ").trim().split(" ")[0] ||
    "Membre";

  // Indicateur rentabilité sur les 10 derniers pronostics terminés
  const dix_derniers = recentPronostics.filter((p) => p.resultat !== "EN_ATTENTE").slice(0, 10);
  const dix_gagnants = dix_derniers.filter((p) => p.resultat === "GAGNANT").length;

  // Fix 2 — accès selon niveau abonnement
  const userCanAccess = (niveau: string) => {
    if (niveau === "GRATUIT") return true;
    if (niveau === "PRO") return statusKey === "STARTER" || statusKey === "PRO" || statusKey === "ELITE";
    if (niveau === "ELITE") return statusKey === "ELITE";
    return true;
  };

  return (
    <div className="min-h-screen bg-bg-primary">

      {/* Fix 5 — Hero page espace membre */}
      <PageHero
        image="/images/heroes/hero-performances.jpg"
        titre="Mon Espace Membre"
        sousTitre="Vos pronostics, statistiques et abonnement en un coup d'œil"
      />

      {/* ── HEADER MEMBRE ─────────────────────────────────────────── */}
      <div className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-b from-bg-elevated to-bg-primary" />
        <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-gold-primary/40 to-transparent" />

        <div className="relative max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5">
            {/* Avatar */}
            <div className="w-16 h-16 rounded-2xl bg-bg-card border-2 border-border flex items-center justify-center flex-shrink-0">
              {profile?.avatar_url ? (
                <Image
                  src={profile.avatar_url}
                  alt={prenom}
                  fill
                  sizes="80px"
                  className="object-cover rounded-2xl"
                />
              ) : (
                <User className="w-8 h-8 text-text-muted" />
              )}
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap mb-1">
                <h1 className="font-serif text-2xl font-bold text-text-primary">
                  Bonjour, {prenom} !
                </h1>
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${statusCfg.bg} ${statusCfg.border} ${statusCfg.color}`}
                >
                  <StatusIcon className="w-3.5 h-3.5" />
                  {statusCfg.label}
                </span>
              </div>
              <p className="text-text-muted text-sm">
                {user.email}
                {dateInscription && (
                  <span className="ml-2 text-text-muted">· Membre depuis {dateInscription}</span>
                )}
              </p>
              {/* Fix 6 — Bouton modifier profil */}
              <ProfileEditForm
                userId={user.id}
                nomComplet={profile?.nom_complet || ""}
                phone={profile?.phone || ""}
                pays={profile?.pays || "Côte d'Ivoire"}
              />
            </div>

            <Link
              href="/pronostics"
              className="btn-primary flex items-center gap-2 whitespace-nowrap"
            >
              <Star className="w-4 h-4" />
              Voir les pronostics
            </Link>
          </div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pb-16 space-y-8">

        {/* ── ALERTE EXPIRATION IMMINENTE ───────────────────────────── */}
        {!reconductions.error && !autoRenewActif && joursRestants > 0 && joursRestants <= 5 && (
          <div className="flex items-start gap-3 p-4 rounded-xl bg-status-partial/10 border border-status-partial/30">
            <Bell className="w-5 h-5 text-status-partial flex-shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="text-text-primary font-semibold text-sm">
                Votre abonnement expire dans {joursRestants} jour{joursRestants > 1 ? "s" : ""}
              </p>
              <p className="text-text-secondary text-xs mt-0.5">
                Renouvelez maintenant pour ne pas perdre votre accès.
              </p>
            </div>
            <Link href="/abonnements" className="btn-primary text-xs px-3 py-1.5 whitespace-nowrap">
              Renouveler
            </Link>
          </div>
        )}

        {/* ── ABONNEMENT ACTUEL ─────────────────────────────────────── */}
        <div>
          <h2 className="font-serif font-bold text-text-primary text-lg mb-4">
            Mon abonnement
          </h2>

          {statusKey === "GRATUIT" || statusKey === "EXPIRE" ? (
            /* Pas d'abonnement actif */
            <div className="card-base p-6 text-center">
              <Shield className="w-10 h-10 text-text-muted mx-auto mb-3" />
              <p className="text-text-primary font-semibold mb-1">
                {statusKey === "EXPIRE" ? "Abonnement expiré" : "Aucun abonnement actif"}
              </p>
              <p className="text-text-secondary text-sm mb-4">
                Accédez à tous les pronostics Pro et Elite dès aujourd&apos;hui.
              </p>
              <Link href="/abonnements" className="btn-primary inline-flex items-center gap-2">
                <Crown className="w-4 h-4" />
                Voir les offres
              </Link>
            </div>
          ) : (
            /* Abonnement actif */
            <div className={`card-base border-2 p-6 ${statusCfg.border}`}>
              <div className="flex items-start justify-between gap-4 mb-5">
                <div className="flex items-center gap-3">
                  <div className={`w-12 h-12 rounded-2xl border flex items-center justify-center ${statusCfg.bg} ${statusCfg.border}`}>
                    <StatusIcon className={`w-6 h-6 ${statusCfg.color}`} />
                  </div>
                  <div>
                    <p className="font-bold text-text-primary text-lg">
                      Plan {planConfig?.nom || statusCfg.label}
                    </p>
                    {planConfig && (
                      <p className="text-text-muted text-sm">
                        {planConfig.prix_eur.toLocaleString("fr-FR")} € · {planConfig.duree_jours} jours
                      </p>
                    )}
                  </div>
                </div>
                <span className="px-3 py-1.5 bg-status-win/10 text-status-win text-xs font-bold rounded-full border border-status-win/20">
                  ✓ ACTIF
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 mb-5">
                <div className="p-3 bg-bg-elevated rounded-xl">
                  <p className="text-text-muted text-xs mb-1">Expire le</p>
                  <p className="text-text-primary font-semibold text-sm">
                    {dateExpiration?.toLocaleDateString("fr-CI", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    }) || "—"}
                  </p>
                </div>
                <div className="p-3 bg-bg-elevated rounded-xl">
                  <p className="text-text-muted text-xs mb-1">Jours restants</p>
                  <p className={`font-semibold text-sm ${joursRestants <= 5 ? "text-status-partial" : "text-status-win"}`}>
                    {joursRestants} jour{joursRestants > 1 ? "s" : ""}
                  </p>
                </div>
                <div className="p-3 bg-bg-elevated rounded-xl">
                  <p className="text-text-muted text-xs mb-1">Alertes incluses</p>
                  <p className="text-text-primary font-semibold text-sm">
                    {!planConfig ? "—" : planConfig.nb_alertes === -1 ? "Illimitées" : planConfig.nb_alertes}
                  </p>
                </div>
              </div>

              {/* Features incluses */}
              {planConfig?.features && (
                <div className="border-t border-border/50 pt-4">
                  <p className="text-text-muted text-xs uppercase tracking-wider font-semibold mb-3">
                    Inclus dans votre plan
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {planConfig.features.map((f, i) => (
                      <div key={i} className="flex items-center gap-2 text-sm">
                        <div className="w-1.5 h-1.5 rounded-full bg-status-win flex-shrink-0" />
                        <span className="text-text-secondary">{f}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {hasStripeSub && !autoRenewActif && joursRestants > 0 && (
                <div className="mt-4 p-3 rounded-xl bg-bg-elevated border border-border">
                  <p className="text-text-secondary text-xs">
                    Renouvellement automatique <span className="font-semibold">désactivé</span>.
                    Votre accès s&apos;arrêtera à l&apos;échéance.
                  </p>
                </div>
              )}

              <div className="mt-4 flex gap-2">
                <Link
                  href="/abonnements"
                  className="btn-secondary text-sm flex items-center gap-2"
                >
                  Changer de plan
                  <ChevronRight className="w-4 h-4" />
                </Link>
              </div>
            </div>
          )}
        </div>

        {/* ── RENOUVELLEMENT AUTOMATIQUE ────────────────────────────── */}
        {autoRenewActif && (
          <AnnulerRenouvellement
            dateFin={joursRestants > 0 ? profile?.date_expiration_abonnement ?? null : null}
            situation={
              joursRestants > 0
                ? "Votre carte est débitée à chaque période, et chaque paiement prolonge votre accès."
                : statusKey === "GRATUIT" || statusKey === "EXPIRE"
                  ? "Votre accès a expiré, mais votre carte peut encore être débitée pour le reconduire."
                  : "Votre accès n'a pas de date de fin : ce renouvellement est inutile, vous pouvez l'annuler."
            }
          />
        )}

        {/* ── INDICATEUR RENTABILITÉ ────────────────────────────────── */}
        {dix_derniers.length > 0 && (
          <div className={`p-4 rounded-xl border flex items-center gap-4 ${
            dix_gagnants >= 7
              ? "bg-status-win/8 border-status-win/25"
              : dix_gagnants >= 5
              ? "bg-gold-faint border-gold-primary/30"
              : "bg-bg-elevated border-border"
          }`}>
            <div className="w-12 h-12 rounded-2xl bg-bg-card border border-border flex items-center justify-center flex-shrink-0">
              <Trophy className={`w-6 h-6 ${dix_gagnants >= 7 ? "text-status-win" : dix_gagnants >= 5 ? "text-gold-primary" : "text-text-muted"}`} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-text-primary font-bold text-sm">
                Sur vos {dix_derniers.length} derniers pronostics :{" "}
                <span className={dix_gagnants >= 7 ? "text-status-win" : dix_gagnants >= 5 ? "text-gold-primary" : "text-text-secondary"}>
                  {dix_gagnants} gagnant{dix_gagnants > 1 ? "s" : ""}
                </span>
              </p>
              <div className="mt-1.5 h-2 bg-bg-card rounded-full overflow-hidden max-w-xs">
                <div
                  className={`h-full rounded-full transition-all ${dix_gagnants >= 7 ? "bg-status-win" : dix_gagnants >= 5 ? "bg-gold-primary" : "bg-text-muted"}`}
                  style={{ width: `${(dix_gagnants / Math.max(dix_derniers.length, 1)) * 100}%` }}
                />
              </div>
              <p className="text-text-muted text-xs mt-1">
                {dix_gagnants >= 7 ? "🔥 Excellent score !" : dix_gagnants >= 5 ? "👍 Bon score" : "Continuez à suivre nos analyses"}
              </p>
            </div>
            <div className="text-right flex-shrink-0">
              <p className={`text-3xl font-bold font-serif ${dix_gagnants >= 7 ? "text-status-win" : dix_gagnants >= 5 ? "text-gold-primary" : "text-text-secondary"}`}>
                {Math.round((dix_gagnants / Math.max(dix_derniers.length, 1)) * 100)}%
              </p>
              <p className="text-text-muted text-xs">de réussite</p>
            </div>
          </div>
        )}

        {/* ── STATS RAPIDES ─────────────────────────────────────────── */}
        <div>
          <h2 className="font-serif font-bold text-text-primary text-lg mb-4">
            Mes statistiques
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              {
                Icon: Eye,
                label: "Pronostics récents",
                value: recentPronostics.length.toString(),
                sub: "8 derniers publiés",
                color: "text-gold-primary",
              },
              {
                Icon: Trophy,
                label: "Pronostics gagnants",
                value: gagnants.toString(),
                sub: "sur les 8 derniers",
                color: "text-status-win",
              },
              {
                Icon: Target,
                label: "Taux de réussite",
                value: `${tauxReussite}%`,
                sub: "pronostics terminés",
                color: "text-gold-primary",
              },
              {
                Icon: BarChart3,
                label: statusKey === "GRATUIT" ? "Abonnement" : "Jours restants",
                value: statusKey === "GRATUIT" ? "Gratuit" : joursRestants > 0 ? joursRestants.toString() : "—",
                sub: statusKey === "GRATUIT" ? "Passer Pro →" : "avant expiration",
                color: statusKey === "GRATUIT" ? "text-text-muted" : joursRestants <= 5 ? "text-status-partial" : "text-status-win",
              },
            ].map(({ Icon, label, value, sub, color }) => (
              <div key={label} className="card-base p-4">
                <Icon className={`w-5 h-5 ${color} mb-2`} />
                <p className={`text-2xl font-bold font-serif ${color}`}>{value}</p>
                <p className="text-text-primary text-xs font-semibold mt-1">{label}</p>
                <p className="text-text-muted text-xs">{sub}</p>
              </div>
            ))}
          </div>
        </div>

        {/* ── GUIDE « EXPLOITER VOS PRONOSTICS » ────────────────────── */}
        {/* Placé juste avant les pronostics : on explique comment lire la
            sélection, puis on la montre. Repliable (details natif) pour ne pas
            allonger la page de ceux qui connaissent déjà la méthode. */}
        <GuideUtilisation />

        {/* ── PRONOSTICS RÉCENTS ────────────────────────────────────── */}
        <div>
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-serif font-bold text-text-primary text-lg">
              Derniers pronostics
            </h2>
            <Link
              href="/pronostics"
              className="flex items-center gap-1.5 text-gold-primary text-sm font-semibold hover:text-gold-light transition-colors"
            >
              Voir tout
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          {recentPronostics.length === 0 ? (
            <div className="card-base p-8 text-center">
              <TrendingUp className="w-10 h-10 text-text-muted mx-auto mb-3" />
              <p className="text-text-secondary text-sm">
                Aucun pronostic disponible pour le moment.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {(() => {
                const todayDateStr = new Date().toISOString().split("T")[0];
                return recentPronostics.map((p) => {
                const course = p.course as {
                  libelle?: string;
                  date_course?: string;
                  hippodrome?: { nom: string };
                } | undefined;
                const confCfg = CONFIDENCE_CONFIG[p.confiance];
                const raceDatePast = p.resultat === "EN_ATTENTE" && course?.date_course && course.date_course < todayDateStr;
                const resultClass = raceDatePast
                  ? "text-orange-400 bg-orange-500/10 border-orange-500/20"
                  : (RESULTAT_STYLES[p.resultat] || RESULTAT_STYLES.EN_ATTENTE);
                const resultLabel = raceDatePast ? "Non actualisé" : (RESULTAT_LABELS[p.resultat] || "En attente");
                const locked = !userCanAccess(p.niveau_acces);

                // Fix 2 — carte verrouillée pour niveaux non accessibles
                if (locked) {
                  return (
                    <Link
                      key={p.id}
                      href="/abonnements"
                      className="card-base p-4 flex items-start gap-4 border-dashed hover:border-gold-primary/40 transition-colors group relative overflow-hidden"
                    >
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 ${
                        p.niveau_acces === "ELITE"
                          ? "bg-purple-500/10 border border-purple-500/30"
                          : "bg-gold-faint border border-gold-primary/30"
                      }`}>
                        {p.niveau_acces === "ELITE"
                          ? <Crown className="w-4 h-4 text-purple-400" />
                          : <Star className="w-4 h-4 text-gold-primary" />}
                      </div>
                      <div className="flex-1 min-w-0 blur-sm select-none">
                        <p className="text-text-primary font-semibold text-sm">
                          Pronostic {p.niveau_acces} — ••••••••
                        </p>
                        <p className="text-text-muted text-xs mt-0.5">
                          {BET_TYPE_LABELS[p.type_pari]} · ••• •••
                        </p>
                        <p className="text-text-secondary text-xs mt-2">
                          ••••••••••••••••••••••••••••
                        </p>
                      </div>
                      <span className={`flex-shrink-0 px-2.5 py-1 rounded-full text-xs font-bold border ${
                        p.niveau_acces === "ELITE"
                          ? "text-purple-400 bg-purple-500/10 border-purple-500/30"
                          : "text-gold-primary bg-gold-faint border-gold-primary/30"
                      }`}>
                        🔒 {p.niveau_acces}
                      </span>
                    </Link>
                  );
                }

                return (
                  <Link
                    key={p.id}
                    href={`/pronostics/${p.id}`}
                    className="card-base p-4 flex items-start gap-4 hover:border-gold-primary/30 transition-colors group"
                  >
                    {/* Niveau */}
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 ${
                      p.niveau_acces === "ELITE"
                        ? "bg-purple-500/10 border border-purple-500/30"
                        : p.niveau_acces === "PRO"
                        ? "bg-gold-faint border border-gold-primary/30"
                        : "bg-bg-elevated border border-border"
                    }`}>
                      {p.niveau_acces === "ELITE" ? (
                        <Crown className="w-4 h-4 text-purple-400" />
                      ) : p.niveau_acces === "PRO" ? (
                        <Star className="w-4 h-4 text-gold-primary" />
                      ) : (
                        <Zap className="w-4 h-4 text-text-muted" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-text-primary font-semibold text-sm truncate group-hover:text-gold-light transition-colors">
                            {course?.libelle || "Pronostic"} — {course?.hippodrome?.nom || "—"}
                          </p>
                          <p className="text-text-muted text-xs mt-0.5">
                            {BET_TYPE_LABELS[p.type_pari]} ·{" "}
                            {p.date_publication
                              ? new Date(p.date_publication).toLocaleDateString("fr-CI", {
                                  day: "numeric",
                                  month: "short",
                                })
                              : "—"}
                          </p>
                        </div>
                        <span className={`flex-shrink-0 px-2.5 py-1 rounded-full text-xs font-bold border ${resultClass}`}>
                          {resultLabel}
                        </span>
                      </div>
                      <p className="text-text-secondary text-xs mt-2 line-clamp-1">
                        {p.analyse_courte}
                      </p>
                    </div>

                    {/* Confiance */}
                    <div className="flex-shrink-0 flex gap-px">
                      {[...Array(4)].map((_, i) => (
                        <div
                          key={i}
                          className={`w-1 h-4 rounded-sm ${
                            i < confCfg.stars ? "bg-gold-primary" : "bg-bg-elevated"
                          }`}
                        />
                      ))}
                    </div>
                  </Link>
                );
              }); })()}
            </div>
          )}
        </div>

        {/* ── HISTORIQUE DES TRANSACTIONS ───────────────────────────── */}
        <div>
          <h2 className="font-serif font-bold text-text-primary text-lg mb-4">
            Historique des paiements
          </h2>
          <TransactionsHistory lignes={historiquePaiements} />
        </div>

        {/* ── ACCÈS RAPIDES ─────────────────────────────────────────── */}
        <div>
          <h2 className="font-serif font-bold text-text-primary text-lg mb-4">
            Accès rapide
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { href: "/pronostics", Icon: Star, label: "Pronostics", desc: "Toutes les sélections" },
              { href: "/courses", Icon: Calendar, label: "Courses", desc: "Programme du jour" },
              { href: "/performances", Icon: TrendingUp, label: "Performances", desc: "Nos statistiques" },
              { href: "/abonnements", Icon: Crown, label: "Abonnements", desc: "Changer de plan" },
            ].map(({ href, Icon, label, desc }) => (
              <Link
                key={href}
                href={href}
                className="card-base p-4 hover:border-gold-primary/30 transition-colors group text-left"
              >
                <Icon className="w-6 h-6 text-gold-primary mb-2 group-hover:scale-110 transition-transform" />
                <p className="text-text-primary font-semibold text-sm">{label}</p>
                <p className="text-text-muted text-xs mt-0.5">{desc}</p>
              </Link>
            ))}
          </div>
        </div>

        {/* ── BESOIN D'AIDE ─────────────────────────────────────────── */}
        <div className="p-5 rounded-2xl bg-bg-card border border-border flex items-center gap-4">
          <div className="w-10 h-10 rounded-xl bg-[#25D366]/10 border border-[#25D366]/30 flex items-center justify-center flex-shrink-0">
            <Heart className="w-5 h-5 text-[#25D366]" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-text-primary font-semibold text-sm">Support prioritaire</p>
            <p className="text-text-muted text-xs">Réponse sous 2h en moyenne sur WhatsApp</p>
          </div>
          <a
            href={whatsappUrl()}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 px-4 py-2 bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs font-bold rounded-xl transition-colors whitespace-nowrap flex-shrink-0"
          >
            Nous écrire
          </a>
        </div>

      </div>
    </div>
  );
}
