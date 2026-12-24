import type { ElementType } from "react";
import { notFound } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { Metadata } from "next";
import {
  Star, Lock, Eye, MapPin, Clock, Users, ArrowLeft,
  TrendingUp, CheckCircle2, XCircle, Clock3, Minus,
  ChevronRight, Zap, BarChart3
} from "lucide-react";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { BET_TYPE_LABELS, CONFIDENCE_CONFIG } from "@/types";
import type { SubscriptionStatus, PronosticResult } from "@/types";
import PaywallBanner from "@/components/pronostics/PaywallBanner";
import { canAccess } from "@/lib/auth/access";
import { resolveUserSubscription } from "@/lib/auth/subscription";
import { buildSportsEventJsonLd } from "@/lib/seo/sportsevent-jsonld";
import { ElitePlanBlock } from "@/components/pronostics/ElitePlanBlock";
import PlanRadarListe, { type ChevalAffiche } from "@/components/pronostics/PlanRadarListe";
import { planRadarAbonne, type SelectionDetailLike } from "@/lib/pronostics/plan-radar";
import { LimitesPari, NeuviemeCheval, ScoreReel } from "@/components/pronostics/ComplementPronostic";
import { complementAbonne } from "@/lib/pronostics/complement";
import { idsLisibles, lireComplements } from "@/lib/pronostics/complement-data";
import { libelleDateCourse } from "@/lib/pronostics/date-affichage";
import { heureGmtDepuisParis } from "@/lib/seo/dates";
import { estPlace } from "@/lib/courses/arrivee";
import { couperParRang, estExAequo, libelleRang, rangsEffectifs } from "@/lib/courses/rangs";
import { ConsensusPresseSection } from "@/components/pronostics/ConsensusPresseSection";
import type { PartantConsensus } from "@/lib/consensus/engine";
import type { ElitePlanDeJeu } from "@/lib/ai-pronostics/types";

interface PageProps {
  params: { id: string };
}

export const dynamic = "force-dynamic";

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://www.elite-turf.fr");

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const supabase = createServiceClient();
  const { data } = await supabase
    .from("pronostics")
    .select("analyse_courte, niveau_acces, type_pari, selection, confiance, resultat, course:courses(libelle, date_course, heure_depart, hippodrome:hippodromes(nom))")
    .eq("id", params.id)
    // Un brouillon n'a pas de métadonnées : la page renvoie 404 et son titre ne doit rien révéler.
    .eq("publie", true)
    .single();

  if (!data) return { title: "Pronostic" };
  const course = data.course as any;
  const hippoName = course?.hippodrome?.nom || "";
  const libelle   = course?.libelle || "Pronostic";
  const heure     = course?.heure_depart ? course.heure_depart.slice(0, 5) : "";

  // ── Boost CTR : enrichir titre + description avec données du pronostic ──
  // Ajouter niveau d'accès (Elite/Pro/Gratuit), type de pari, nb chevaux
  // sélectionnés, et confiance → signaux d'autorité + curiosité.
  const niveauEmoji = data.niveau_acces === "ELITE" ? "🏆"
                   : data.niveau_acces === "PRO"   ? "⭐"
                   : "🏇";
  const typePari = (data.type_pari || "").replace("_PLUS", "+").replace("_", " ");
  const nbChevaux = Array.isArray(data.selection) ? data.selection.length : 0;

  // Si la course est terminée, signaler le résultat (effet de preuve sociale)
  const resultLabel = data.resultat === "GAGNANT"  ? "✅ GAGNANT"
                    : data.resultat === "PARTIEL"  ? "🎯 PARTIEL"
                    : "";

  // Titre : reste court, met le résultat en évidence si terminé
  const title = resultLabel
    ? `${resultLabel} — ${libelle} ${hippoName} · Pronostic${typePari ? ` ${typePari}` : ""}`
    : `${niveauEmoji} Pronostic ${typePari} ${libelle} — ${hippoName}`;

  // Description : utiliser analyse_courte mais préfixer avec contexte chiffré
  const prefix = nbChevaux > 0
    ? `${niveauEmoji} ${typePari} en ${nbChevaux} chevaux · ${hippoName}${heure ? ` ${heure}` : ""}. `
    : "";
  // Anti-fuite : ne pas exposer l'analyse premium dans la meta description
  // (lisible dans le <head> et les aperçus). Réservée au niveau GRATUIT.
  const metaAnalyse = data.niveau_acces === "GRATUIT"
    ? (data.analyse_courte || "")
    : "Pronostic réservé aux abonnés — sélection détaillée et analyse de l'expert sur Elite Turf.";
  const description = `${prefix}${metaAnalyse}`.slice(0, 160);

  return {
    title,
    description,
    alternates: { canonical: `${APP_URL}/pronostics/${params.id}` },
  };
}

const RESULTAT_CONFIG: Record<PronosticResult, { label: string; icon: ElementType; classes: string; bg: string }> = {
  GAGNANT:    { label: "GAGNANT",   icon: CheckCircle2, classes: "text-status-win",     bg: "bg-status-win/10 border-status-win/30" },
  PERDANT:    { label: "PERDANT",   icon: XCircle,      classes: "text-status-loss",    bg: "bg-status-loss/10 border-status-loss/30" },
  PARTIEL:    { label: "PARTIEL",   icon: Minus,        classes: "text-status-partial", bg: "bg-status-partial/10 border-status-partial/30" },
  EN_ATTENTE: { label: "EN COURS",  icon: Clock3,       classes: "text-text-muted",     bg: "bg-bg-elevated border-border" },
};

// canAccess() : source unique dans "@/lib/auth/access" (importée en tête).

export default async function PronosticDetailPage({ params }: PageProps) {
  // ── Session ──────────────────────────────────────────────────────
  const supabaseClient = await createClient();
  const { data: { user } } = await supabaseClient.auth.getUser();

  // ── Data ──────────────────────────────────────────────────────────
  const supabase = createServiceClient();

  let userSubscription: SubscriptionStatus = "GRATUIT";
  if (user) {
    userSubscription = (await resolveUserSubscription(supabase, user.id)) as SubscriptionStatus;
  }
  const { data: p } = await supabase
    .from("pronostics")
    .select(`
      id, niveau_acces, type_pari, selection, confiance,
      analyse_courte, analyse_texte, plan_de_jeu, selection_detail, suggested_ticket, resultat, nb_vues, nb_likes,
      publie, date_publication,
      course:courses(
        id, libelle, date_course, heure_depart,
        distance_metres, categorie, terrain, nb_partants,
        arrivee_officielle, arrivee_rangs, jouable_afrique, statut,
        hippodrome:hippodromes(nom, pays, ville),
        partants(id, numero, nom_cheval, jockey, cote, musique, non_partant)
      )
    `)
    .eq("id", params.id)
    .eq("publie", true)
    .single();

  if (!p) notFound();

  const hasAccess = canAccess(p.niveau_acces, userSubscription);
  // CTA « S'abonner » réservé aux visiteurs GRATUIT — redondant pour un abonné.
  // Formule ACTIVE : un compte EXPIRE voyait le consensus réservé aux abonnés et
  // perdait le bouton « S'abonner ».
  const isSubscriber = ["STARTER", "PRO", "ELITE"].includes(userSubscription);
  const conf = CONFIDENCE_CONFIG[p.confiance as keyof typeof CONFIDENCE_CONFIG];
  const resultatConf = RESULTAT_CONFIG[p.resultat as PronosticResult];
  const ResultatIcon = resultatConf.icon;
  const course = p.course as any;
  const plan = ((p as { plan_de_jeu?: unknown }).plan_de_jeu ?? null) as ElitePlanDeJeu | null;
  const selectionDetail = ((p as { selection_detail?: unknown }).selection_detail ?? null) as
    Array<SelectionDetailLike & { name?: string | null }> | null;
  // Plan de jeu par rôles (couplé, base + pivot, associés, value, coup, champ) :
  // abonné ayant accès à un pronostic payant. Même règle, mêmes niveaux et mêmes
  // couleurs que la carte de /pronostics. null → liste par ordre de mérite.
  const planRadar = planRadarAbonne(p.niveau_acces, userSubscription, {
    selection:       p.selection,
    planDeJeu:       plan,
    selectionDetail,
  });
  const partants: any[] = (course?.partants || [])
    .filter((pt: any) => !pt.non_partant)
    .sort((a: any, b: any) => a.numero - b.numero);
  // Nom, cote et jockey par numéro pour le plan de jeu. Partant introuvable
  // (non-partant, partants pas encore en base) → le nom gardé dans
  // selection_detail, s'il existe.
  const chevaux: Record<number, ChevalAffiche> = {};
  for (const it of selectionDetail ?? []) {
    if (it?.number != null && it.name) chevaux[it.number] = { nom: it.name };
  }
  for (const pt of partants) {
    chevaux[pt.numero] = { nom: pt.nom_cheval, cote: pt.cote, jockey: pt.jockey };
  }

  // 9e cheval, lisibilité, heures limites LONACI et score réel : null sans accès
  // ou sur un pronostic gratuit (lib/pronostics/complement.ts).
  const maintenantMs = Date.now();
  const colonnes = await lireComplements(supabase, idsLisibles([p], userSubscription));
  const noms: Record<number, string> = {};
  for (const pt of course?.partants ?? []) noms[pt.numero] = pt.nom_cheval;
  const complement = complementAbonne({
    niveauAcces: p.niveau_acces,
    abonnement:  userSubscription,
    selection:   p.selection,
    typePari:    p.type_pari,
    resultat:    p.resultat,
    colonnes:    colonnes[p.id],
    course,
    nonPartants: (course?.partants ?? []).filter((pt: any) => pt.non_partant).map((pt: any) => pt.numero),
    noms,
    maintenantMs,
  });
  const departGmt = course ? heureGmtDepuisParis(course.date_course, course.heure_depart) : null;

  // Consensus presse lié à cette course (RLS service-role → lu côté serveur).
  // Gaté sur l'abonnement réel (isSubscriber) ET l'accès au pronostic (hasAccess) :
  // un visiteur GRATUIT ne reçoit jamais le consensus, même dans le HTML.
  let consensusData: { partants: PartantConsensus[]; nbSources: number } | null = null;
  if (hasAccess && isSubscriber && course?.id) {
    const { data: cons } = await supabase
      .from("consensus_presse")
      .select("partants, nb_sources, created_at")
      .eq("course_id", course.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const n = Number(cons?.nb_sources);
    if (cons && Array.isArray(cons.partants) && cons.partants.length > 0 && n > 0) {
      consensusData = { partants: cons.partants as PartantConsensus[], nbSources: n };
    }
  }
  const nomsParNumero: Record<number, string> = {};
  partants.forEach((pt: any) => { if (pt?.numero != null) nomsParNumero[pt.numero] = pt.nom_cheval; });

  // Incrémenter les vues (best effort)
  supabase
    .from("pronostics")
    .update({ nb_vues: (p.nb_vues || 0) + 1 })
    .eq("id", p.id)
    .then(() => {});

  // JSON-LD — Article de pronostic, relié au graphe d'entités (auteur Person +
  // éditeur Organization par @id). isAccessibleForFree = false pour le premium
  // (contenu paywallé mais page crawlable) → l'IA comprend le sujet + l'accès.
  const typePariLabel = BET_TYPE_LABELS[p.type_pari as keyof typeof BET_TYPE_LABELS] ?? p.type_pari;
  // `about` = SportsEvent COMPLET via le helper (eventStatus + description +
  // location.address) → évite les warnings GSC « Événements ». On retire le
  // @context (entité imbriquée, pas racine du document JSON-LD).
  const aboutEvent = course?.libelle
    ? buildSportsEventJsonLd({
        id:              course.id ?? p.id,
        libelle:         course.libelle,
        date_course:     course.date_course,
        heure_depart:    course.heure_depart,
        distance_metres: course.distance_metres,
        categorie:       course.categorie,
        nb_partants:     course.nb_partants,
        statut:          Array.isArray(course.arrivee_officielle) && course.arrivee_officielle.length ? "TERMINE" : "PROGRAMME",
        hippodrome:      course.hippodrome,
      })
    : null;
  if (aboutEvent) delete (aboutEvent as Record<string, unknown>)["@context"];
  const pronosticJsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    "@id": `${APP_URL}/pronostics/${p.id}#article`,
    mainEntityOfPage: { "@type": "WebPage", "@id": `${APP_URL}/pronostics/${p.id}` },
    headline: `Pronostic ${typePariLabel} — ${course?.libelle ?? "course PMU"}${course?.hippodrome?.nom ? ` (${course.hippodrome.nom})` : ""}`.slice(0, 110),
    ...(p.date_publication ? { datePublished: p.date_publication, dateModified: p.date_publication } : {}),
    inLanguage: "fr-FR",
    isAccessibleForFree: p.niveau_acces === "GRATUIT",
    author: {
      "@type": "Person",
      "@id":   `${APP_URL}/equipe-redactionnelle#person`,
      name:    "Stéphane Y.",
      url:     `${APP_URL}/equipe-redactionnelle`,
    },
    publisher: { "@id": `${APP_URL}/#organization` },
    articleSection: "Pronostics hippiques",
    ...(aboutEvent ? { about: aboutEvent } : {}),
  };

  return (
    <div className="min-h-screen bg-bg-primary">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(pronosticJsonLd) }} />
      {/* ── HERO BANNER ─────────────────────────────────────────────── */}
      <div className="relative overflow-hidden h-40 sm:h-52">
        <Image
          src="/images/heroes/hero-pronostics.jpg"
          alt={course?.libelle ? `Pronostic PMU — ${course.libelle}${course?.hippodrome?.nom ? ` (${course.hippodrome.nom})` : ""}` : "Pronostic hippique PMU"}
          fill
          sizes="100vw"
          priority
          className="object-cover object-center"
        />
        <div className="absolute inset-0 bg-bg-primary/75" />
        <div className="absolute inset-0 bg-gradient-to-b from-transparent to-bg-primary" />
      </div>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 -mt-10 relative z-10 pb-16">

        {/* Back */}
        <Link
          href="/pronostics"
          className="inline-flex items-center gap-1.5 text-text-secondary hover:text-gold-light text-sm font-medium transition-colors mb-6"
        >
          <ArrowLeft className="w-4 h-4" />
          Retour aux pronostics
        </Link>

        {/* ── MAIN CARD ── */}
        <div className="card-base overflow-hidden mb-6">
          {/* Color accent top */}
          <div className={`h-1 w-full ${
            p.niveau_acces === "ELITE" ? "bg-purple-500" :
            p.niveau_acces === "PRO" ? "bg-gradient-to-r from-gold-primary to-gold-light" :
            "bg-status-win"
          }`} />

          <div className="p-6 sm:p-8">
            {/* Badges row */}
            <div className="flex flex-wrap items-center gap-2 mb-5">
              <span className={`inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-full font-bold border ${
                p.niveau_acces === "GRATUIT"
                  ? "bg-status-win/10 text-status-win border-status-win/20"
                  : p.niveau_acces === "ELITE"
                  ? "bg-purple-500/10 text-purple-400 border-purple-500/20"
                  : "bg-gold-faint text-gold-light border-gold-primary/30"
              }`}>
                {p.niveau_acces === "GRATUIT" ? "✓ GRATUIT" : p.niveau_acces === "ELITE" ? "★ ELITE" : "⭐ PRO"}
              </span>
              <span className="text-xs px-3 py-1.5 rounded-full bg-bg-elevated border border-border text-text-secondary font-medium">
                {BET_TYPE_LABELS[p.type_pari as keyof typeof BET_TYPE_LABELS]}
              </span>
              <span className={`ml-auto inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full font-bold border ${resultatConf.bg} ${resultatConf.classes}`}>
                <ResultatIcon className="w-3.5 h-3.5" />
                {resultatConf.label}
              </span>
            </div>

            {/* Course title */}
            <h1 className="font-serif text-xl sm:text-2xl font-bold text-text-primary mb-4 leading-snug">
              {course?.libelle || "Course hippique"}
            </h1>

            {/* Course details grid */}
            {course && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6 p-4 bg-bg-elevated rounded-xl border border-border/50">
                <div className="flex flex-col gap-1">
                  <span className="text-text-muted text-xs uppercase tracking-wider">Hippodrome</span>
                  <div className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-gold-primary flex-shrink-0" />
                    <span className="text-text-primary text-sm font-semibold">
                      {course.hippodrome?.nom || "—"}
                    </span>
                  </div>
                  <span className="text-text-muted text-xs">{course.hippodrome?.pays}</span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-text-muted text-xs uppercase tracking-wider">Départ</span>
                  <div className="flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-gold-primary flex-shrink-0" />
                    <span className="text-gold-light text-sm font-bold">
                      {course.heure_depart?.slice(0, 5)}
                    </span>
                    <span className="text-text-muted text-xs">Paris</span>
                  </div>
                  {departGmt && <span className="text-text-secondary text-xs">{departGmt} GMT</span>}
                  {/* La date, comme sur les cartes : l'heure seule laisse croire
                      qu'un pronostic d'hier est celui du jour. */}
                  {course.date_course && (
                    <span className="text-text-secondary text-xs">{libelleDateCourse(course.date_course)}</span>
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-text-muted text-xs uppercase tracking-wider">Distance</span>
                  <div className="flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-gold-primary flex-shrink-0" />
                    <span className="text-text-primary text-sm font-semibold">
                      {course.distance_metres ? `${course.distance_metres}m` : "—"}
                    </span>
                  </div>
                  <span className="text-text-muted text-xs">{course.categorie}</span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-text-muted text-xs uppercase tracking-wider">Partants</span>
                  <div className="flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-gold-primary flex-shrink-0" />
                    <span className="text-text-primary text-sm font-semibold">
                      {course.nb_partants}
                    </span>
                  </div>
                  {course.terrain && (
                    <span className="text-text-muted text-xs">{course.terrain}</span>
                  )}
                </div>
              </div>
            )}

            {/* Confidence */}
            <div className="flex items-center gap-3 mb-6 p-3 bg-bg-elevated rounded-xl border border-border/50">
              <div className="flex items-center gap-0.5">
                {[...Array(4)].map((_, i) => (
                  <Star
                    key={i}
                    className="w-4 h-4"
                    fill={i < conf.stars ? "#C9A84C" : "transparent"}
                    color={i < conf.stars ? "#C9A84C" : "#3A3A50"}
                  />
                ))}
              </div>
              <span className={`text-sm font-semibold ${conf.color}`}>
                Confiance {conf.label}
                {complement?.lisibilite && (
                  <span className="text-text-secondary font-normal"> · {complement.lisibilite}</span>
                )}
              </span>
              <div className="ml-auto flex items-center gap-1 text-text-muted text-xs">
                <Eye className="w-3.5 h-3.5" />
                {(p.nb_vues || 0).toLocaleString("fr-CI")} vues
              </div>
            </div>

            {complement && <LimitesPari complement={complement} maintenantMs={maintenantMs} />}

            {/* ── SELECTION ── */}
            <div className="mb-6">
              <h2 className="text-text-muted text-xs uppercase tracking-wider font-semibold mb-3 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-gold-primary" />
                Sélection conseillée
              </h2>
              {hasAccess ? (
                <div className="space-y-2">
                  {/* Chevaux sélectionnés — pronostic payant avec rôles : groupés
                      par niveau du plan de jeu + ticket ; sinon liste par mérite. */}
                  {planRadar ? (
                    <PlanRadarListe
                      plan={planRadar}
                      chevaux={chevaux}
                      ticket={(p as { suggested_ticket?: string | null }).suggested_ticket ?? null}
                    />
                  ) : (
                  <div className="space-y-1.5">
                    {p.selection.map((n: number, idx: number) => {
                      const horse = partants.find((pt: any) => pt.numero === n);
                      // « Placé » = dans les 3 premiers (lib/courses/arrivee.ts),
                      // une fois le résultat connu. Avant le 06/10/2026 : tout
                      // cheval de l'arrivée enregistrée, 6e et 7e compris.
                      const place = p.resultat !== "EN_ATTENTE" && estPlace(n, course?.arrivee_officielle, course?.arrivee_rangs);
                      return (
                        <div
                          key={idx}
                          className={`flex items-center gap-3 p-2.5 rounded-xl border transition-colors ${
                            place
                              ? "bg-status-win/10 border-status-win/30"
                              : "bg-bg-elevated border-border/50"
                          }`}
                        >
                          <span className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-base flex-shrink-0 ${
                            place
                              ? "bg-status-win/20 border-2 border-status-win/50 text-status-win"
                              : "bg-gold-faint border-2 border-gold-primary/50 text-gold-light"
                          }`}>
                            {n}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-text-primary text-sm font-semibold leading-tight">
                              {horse ? horse.nom_cheval : `Cheval n°${n}`}
                            </p>
                            <div className="flex items-center gap-2 mt-0.5">
                              <span className="text-text-muted text-xs">
                                {idx === 0 ? "1er choix" : idx === 1 ? "2e choix" : idx === 2 ? "3e choix" : `${idx+1}e choix`}
                              </span>
                              {horse?.cote && (
                                <span className="text-gold-light text-xs font-medium">
                                  · cote {Number(horse.cote).toFixed(1)}
                                </span>
                              )}
                              {horse?.jockey && (
                                <span className="text-text-muted text-xs hidden sm:inline">
                                  · {horse.jockey}
                                </span>
                              )}
                            </div>
                          </div>
                          {place && (
                            <span className="flex-shrink-0 text-[10px] px-2 py-0.5 rounded-full bg-status-win/20 text-status-win border border-status-win/30 font-bold">
                              ✓ Placé
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  )}

                  {complement && <NeuviemeCheval complement={complement} />}

                  {/* Arrivée officielle comparée */}
                  {p.resultat !== "EN_ATTENTE" && course?.arrivee_officielle?.length > 0 && (
                    <div className="mt-3 p-3 bg-bg-elevated rounded-xl border border-border/50">
                      <p className="text-text-muted text-xs font-semibold uppercase tracking-wider mb-2">
                        Arrivée officielle
                      </p>
                      <div className="flex items-center gap-2 flex-wrap">
                        {couperParRang(course.arrivee_officielle, course.arrivee_rangs, Math.max(p.selection.length, 5)).arrivee.map((n: number, idx: number) => {
                          const isSelected = p.selection.includes(n);
                          const horse = partants.find((pt: any) => pt.numero === n);
                          const rang = rangsEffectifs(course.arrivee_officielle, course.arrivee_rangs)[idx];
                          return (
                            <div key={idx} className="flex flex-col items-center gap-0.5">
                              <span className={`w-9 h-9 rounded-full border-2 flex items-center justify-center font-bold text-sm ${
                                isSelected
                                  ? "border-status-win bg-status-win/10 text-status-win"
                                  : "border-border bg-bg-elevated text-text-muted"
                              }`}>
                                {n}
                              </span>
                              <span className="text-[9px] text-text-muted">
                                {libelleRang(rang, estExAequo(n, course.arrivee_officielle, course.arrivee_rangs))}
                              </span>
                              {horse && (
                                <span className="text-[8px] text-text-muted max-w-[50px] text-center leading-tight">
                                  {horse.nom_cheval.split(" ")[0]}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      {complement && <ScoreReel complement={complement} />}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-3 flex-wrap">
                  {p.selection.map((_: number, idx: number) => (
                    <span
                      key={idx}
                      className="w-12 h-12 rounded-full bg-bg-elevated border border-border flex items-center justify-center text-text-muted font-bold text-lg paywall-blur"
                    >
                      ?
                    </span>
                  ))}
                  <Lock className="w-5 h-5 text-gold-primary ml-2" />
                </div>
              )}
            </div>

            {/* ── ANALYSE ── */}
            <div className="mb-6">
              <h2 className="text-gold-light text-xs uppercase tracking-wider font-semibold mb-3 flex items-center gap-2">
                <Star className="w-4 h-4 text-gold-primary" />
                {p.niveau_acces === "GRATUIT" ? "Notre analyse" : "Analyse de l'expert"}
              </h2>
              {hasAccess ? (
                <div className="space-y-3">
                  <p className="text-text-primary text-sm leading-relaxed italic border-l-2 border-gold-primary/60 pl-4 py-1">
                    &ldquo;{p.analyse_courte}&rdquo;
                  </p>
                  {plan ? (
                    <ElitePlanBlock plan={plan} />
                  ) : p.analyse_texte ? (
                    <div className="mt-4 p-4 bg-bg-elevated rounded-xl border border-border/50">
                      <p className="text-text-primary text-sm leading-relaxed whitespace-pre-line">
                        {p.analyse_texte}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="relative">
                  <div className="paywall-blur select-none space-y-2" aria-hidden="true">
                    <p className="text-text-secondary text-sm leading-relaxed">
                      L&apos;analyse complète de l&apos;expert est réservée aux abonnés : base, outsiders à valeur et logique de la sélection y sont détaillés.
                    </p>
                    <p className="text-text-secondary text-sm leading-relaxed">
                      Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* ── CONSENSUS PRESSE (premium, si la course est liée à un consensus) ── */}
            {consensusData && (
              <ConsensusPresseSection
                partants={consensusData.partants}
                nbSources={consensusData.nbSources}
                selection={p.selection || []}
                noms={nomsParNumero}
              />
            )}

            {/* Paywall full banner si pas d'accès */}
            {!hasAccess && (
              <PaywallBanner niveau={p.niveau_acces as "STARTER" | "PRO" | "ELITE"} />
            )}
          </div>
        </div>

        {/* ── NAVIGATION PRONOSTICS ── */}
        <div className="flex items-center justify-between">
          <Link
            href="/pronostics"
            className="flex items-center gap-2 text-text-secondary hover:text-text-primary text-sm font-medium transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Tous les pronostics
          </Link>
          {!isSubscriber && (
            <Link
              href="/abonnements"
              className="flex items-center gap-2 px-4 py-2 bg-gold-primary hover:bg-gold-dark text-bg-primary font-bold text-sm rounded-xl transition-all shadow-gold-sm"
            >
              <Zap className="w-4 h-4" fill="currentColor" />
              S&apos;abonner
              <ChevronRight className="w-4 h-4" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
