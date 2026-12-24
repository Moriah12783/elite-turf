import type { ElementType } from "react";
import Link from "next/link";
import {
  Star, Lock, Eye, ChevronRight, MapPin, Clock,
  TrendingUp, CheckCircle2, XCircle, Clock3, Minus
} from "lucide-react";
import PaywallBanner from "./PaywallBanner";
import { BET_TYPE_LABELS, CONFIDENCE_CONFIG } from "@/types";
import type { PronosticLevel, SubscriptionStatus, BetType, Confidence, PronosticResult } from "@/types";
import { canAccess } from "@/lib/auth/access";
import { planRadarAbonne, type PlanDeJeuLike, type SelectionDetailLike } from "@/lib/pronostics/plan-radar";
import PlanRadarBlock from "./PlanRadarBlock";
import { ComplementCompact } from "./ComplementPronostic";
import type { ComplementPronostic } from "@/lib/pronostics/complement";
import { heureGmtDepuisParis } from "@/lib/seo/dates";
import { libelleDateCourse, estDuJour, estPassee } from "@/lib/pronostics/date-affichage";

interface PronosticCardProps {
  pronostic: {
    id: string;
    niveau_acces: PronosticLevel;
    type_pari: BetType;
    selection: number[];
    confiance: Confidence;
    analyse_courte: string;
    analyse_texte?: string | null;
    /** Plan de jeu de l'expert (pronostics ELITE) — alimente le bloc façon Radar. */
    plan_de_jeu?: PlanDeJeuLike | null;
    /** Rôles par cheval — repli du bloc façon Radar quand il n'y a pas de plan. */
    selection_detail?: SelectionDetailLike[] | null;
    resultat: PronosticResult;
    nb_vues: number;
    nb_likes: number;
    publie: boolean;
    date_publication?: string | null;
    course?: {
      id: string;
      libelle: string;
      date_course: string;
      heure_depart: string;
      distance_metres: number;
      categorie: string;
      terrain?: string | null;
      nb_partants: number;
      hippodrome?: { nom: string; pays: string } | null;
    } | null;
  };
  userSubscription: SubscriptionStatus;
  /** 9e cheval, lisibilité, heures LONACI et score : calculés par la page (`complementAbonne`). */
  complement?: ComplementPronostic | null;
  /** Heure du serveur au rendu, pour l'état des heures limites. */
  maintenantMs?: number;
}

// canAccess() : source unique dans "@/lib/auth/access" (importée en tête).

const RESULTAT_CONFIG: Record<PronosticResult, { label: string; icon: ElementType; classes: string }> = {
  GAGNANT:    { label: "Gagnant",   icon: CheckCircle2, classes: "bg-status-win/15 text-status-win border-status-win/20" },
  PERDANT:    { label: "Perdant",   icon: XCircle,      classes: "bg-status-loss/15 text-status-loss border-status-loss/20" },
  PARTIEL:    { label: "Partiel",   icon: Minus,        classes: "bg-status-partial/15 text-status-partial border-status-partial/20" },
  EN_ATTENTE: { label: "En cours",  icon: Clock3,       classes: "bg-bg-elevated text-text-muted border-border" },
};

const RESULTAT_CONFIG_DEPASSE = { label: "Archivé", icon: Clock3, classes: "bg-bg-elevated text-text-muted border-border" };

const CATEGORIE_COLORS: Record<string, string> = {
  PLAT:     "bg-blue-500/10 text-blue-400 border-blue-500/20",
  TROT:     "bg-purple-500/10 text-purple-400 border-purple-500/20",
  OBSTACLE: "bg-orange-500/10 text-orange-400 border-orange-500/20",
};

export default function PronosticCard({ pronostic: p, userSubscription, complement = null, maintenantMs = 0 }: PronosticCardProps) {
  const hasAccess = canAccess(p.niveau_acces, userSubscription);
  const conf = CONFIDENCE_CONFIG[p.confiance];
  // Si le résultat est EN_ATTENTE mais que la date de course est passée → "Non actualisé"
  const today = new Date().toISOString().split("T")[0];
  const racePast = p.resultat === "EN_ATTENTE" && p.course?.date_course && p.course.date_course < today;
  /**
   * La carte n'affichait QUE l'heure de départ — « 15:00 », en doré et en gras,
   * l'accent visuel le plus fort — et jamais la date. Un pronostic d'il y a
   * trois jours était donc indiscernable de celui du jour, et des abonnés ont
   * cru jouer une sélection actuelle (constaté 25/08/2026).
   *
   * Deux corrections ici : on AFFICHE la date, et on ÉTEINT visuellement les
   * cartes passées (heure en gris au lieu de doré). L'en-tête de section
   * « Résultats récents » ne suffisait pas : il disparaît au défilement, et sur
   * téléphone il ne reste que la carte.
   */
  const dateCourse = p.course?.date_course || "";
  const courseDuJour = estDuJour(dateCourse, today);
  const coursePassee = estPassee(dateCourse, today);
  const resultatConf = racePast ? RESULTAT_CONFIG_DEPASSE : RESULTAT_CONFIG[p.resultat];
  const ResultatIcon = resultatConf.icon;
  // Structure « façon Radar » du vrai pronostic — plan de jeu si l'expert en a
  // posé un, sinon repli sur les rôles. null si ni l'un ni l'autre, sans accès,
  // ou sur un pronostic GRATUIT → affichage sélection classique, rien d'inventé.
  const planRadar = planRadarAbonne(p.niveau_acces, userSubscription, {
    selection:       p.selection,
    planDeJeu:       p.plan_de_jeu ?? null,
    selectionDetail: p.selection_detail ?? null,
  });

  return (
    /* cursor-pointer + active:scale = signal visuel fort que TOUTE la carte est
       cliquable. Audit Clarity 18/05/2026 : 17 dead-clicks/session sur les
       "badges" (niveau, type, catégorie, résultat). Cause = pills rondes
       ressemblent aux filtres (cliquables) → users tentent un clic, le Link
       overlay navigue mais Clarity log l'événement comme inerte sur le span.
       Solution : cursor-pointer global + badges rendus visuellement "tag-like"
       (rounded-md au lieu de rounded-full, pas de border épaisse) pour réduire
       leur look "boutonnable". */
    <article
      className={`card-base relative overflow-hidden group cursor-pointer active:scale-[0.995] transition-transform ${
        coursePassee ? "border-border/50" : ""
      }`}
    >
      {/* Premium shimmer */}
      {(p.niveau_acces === "STARTER" || p.niveau_acces === "PRO") && (
        <div className="absolute inset-0 shimmer-bg pointer-events-none rounded-xl" />
      )}
      {p.niveau_acces === "ELITE" && (
        <div className="absolute inset-0 bg-gradient-to-r from-purple-500/3 via-transparent to-purple-500/3 pointer-events-none rounded-xl" />
      )}

      {/* Stretched link overlay — toute la carte est cliquable.
          Les éléments interactifs internes (PaywallBanner) restent fonctionnels
          via pointer-events-auto au-dessus de cet overlay (z-10). */}
      <Link
        href={`/pronostics/${p.id}`}
        aria-label={`Voir le pronostic : ${p.course?.libelle || "course à venir"}`}
        className="absolute inset-0 z-0 rounded-xl focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-primary outline-none"
      >
        <span className="sr-only">Voir le détail du pronostic</span>
      </Link>

      <div className="relative z-10 p-5 sm:p-6 pointer-events-none">

        {/* ── Top: Badges ── (tag-style, pas button-style pour éviter dead-clicks) */}
        <div className="flex flex-wrap items-center gap-2 mb-4">
          {/* Niveau — rounded-md (style "tag" descriptif, pas "pill boutonnable") */}
          <span className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md font-semibold ${
            p.niveau_acces === "GRATUIT"
              ? "bg-status-win/10 text-status-win"
              : p.niveau_acces === "ELITE"
              ? "bg-purple-500/10 text-purple-400"
              : "bg-gold-faint text-gold-light"
          }`}>
            {/* Le badge nomme la FORMULE, pas une strategie de jeu. Les anciens
                libelles editoriaux (« La Base Solide », « L'Outsider Elite »,
                « Le Duo de Choc ») pretaient a confusion : l'abonne croyait
                lire une methode alors qu'on lui indiquait son palier d'acces.
                Les trois disent desormais exactement ce qu'ils sont, et se
                repondent entre eux. */}
            {p.niveau_acces === "GRATUIT"
              ? "✓ Sélection gratuite"
              : p.niveau_acces === "ELITE"
              ? "★ Sélection Elite"
              : "⭐ Sélection Pro"}
          </span>

          {/* Type de pari */}
          <span className="text-[11px] px-2 py-0.5 rounded-md bg-bg-elevated text-text-secondary font-medium">
            {BET_TYPE_LABELS[p.type_pari]}
          </span>

          {/* Catégorie course */}
          {p.course?.categorie && (
            <span className={`text-[11px] px-2 py-0.5 rounded-md ${CATEGORIE_COLORS[p.course.categorie] || ""}`}>
              {p.course.categorie}
            </span>
          )}

          {/* Résultat — garde l'aspect pill (statut = info importante visuellement distincte) */}
          <span className={`ml-auto inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md font-semibold ${resultatConf.classes}`}>
            <ResultatIcon className="w-3 h-3" />
            {resultatConf.label}
          </span>
        </div>

        {/* ── Course info ── */}
        {p.course && (
          <div className="flex flex-wrap items-center gap-3 mb-3 text-sm">
            <div className="flex items-center gap-1.5 text-text-secondary">
              <MapPin className="w-3.5 h-3.5 text-gold-primary flex-shrink-0" />
              <span className="font-medium">{p.course.hippodrome?.nom || "—"}</span>
              <span className="text-text-muted">· {p.course.hippodrome?.pays}</span>
            </div>
            <div
              className={`flex items-center gap-1.5 font-semibold ${
                coursePassee ? "text-text-muted" : "text-gold-light"
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              {/* La date d'abord : c'est l'information qui manquait. Omise
                  uniquement pour le jour même, où elle n'apprend rien. */}
              {dateCourse && !courseDuJour && (
                <span className="whitespace-nowrap">{libelleDateCourse(dateCourse)} ·</span>
              )}
              {p.course.heure_depart.slice(0, 5)}
              {/* Le jour même, l'heure GMT aussi : les heures limites LONACI sont en GMT. */}
              {courseDuJour && heureGmtDepuisParis(dateCourse, p.course.heure_depart) && (
                <span className="text-text-secondary font-normal whitespace-nowrap">
                  Paris · {heureGmtDepuisParis(dateCourse, p.course.heure_depart)} GMT
                </span>
              )}
            </div>
            {p.course.distance_metres ? (
              <span className="text-text-muted text-xs">{p.course.distance_metres}m</span>
            ) : null}
          </div>
        )}

        {/* ── Course name ── */}
        <h3 className="font-serif font-semibold text-text-primary text-base mb-4 leading-snug group-hover:text-gold-light transition-colors">
          {p.course?.libelle || "Course à venir"}
        </h3>

        {/* ── Confidence stars ── */}
        <div className="flex items-center gap-2 mb-4">
          <div className="flex items-center gap-0.5">
            {[...Array(4)].map((_, i) => (
              <Star
                key={i}
                className="w-3.5 h-3.5"
                fill={i < conf.stars ? "#C9A84C" : "transparent"}
                color={i < conf.stars ? "#C9A84C" : "#3A3A50"}
              />
            ))}
          </div>
          <span className={`text-xs font-semibold ${conf.color}`}>
            Confiance {conf.label}
          </span>
        </div>

        {/* ── Selection ──
            Abonné + plan de jeu disponible → bloc structuré « façon Radar »
            (base / value / coup + pivot). Sinon : affichage classique. */}
        {planRadar ? (
          <div className="mb-4">
            <PlanRadarBlock plan={planRadar} />
          </div>
        ) : (
        <div className="flex items-center gap-3 mb-4">
          <span className="text-text-muted text-xs uppercase tracking-wider flex-shrink-0">
            Sélection :
          </span>
          {hasAccess ? (
            <div className="flex items-center gap-2 flex-wrap">
              {p.selection.map((n, idx) => (
                <span
                  key={idx}
                  className="w-8 h-8 rounded-full bg-gold-faint border border-gold-primary/40 flex items-center justify-center text-gold-light font-bold text-sm"
                >
                  {n}
                </span>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {p.selection.slice(0, 3).map((_, idx) => (
                <span
                  key={idx}
                  className="w-8 h-8 rounded-full bg-bg-elevated border border-border flex items-center justify-center text-text-muted font-bold text-sm paywall-blur"
                >
                  ?
                </span>
              ))}
              {p.selection.length > 3 && (
                <span className="text-text-muted text-xs">+{p.selection.length - 3}</span>
              )}
              <Lock className="w-4 h-4 text-gold-primary ml-1" />
            </div>
          )}
        </div>
        )}

        {complement && (
          <div className="mb-4 -mt-2">
            <ComplementCompact complement={complement} maintenantMs={maintenantMs} />
          </div>
        )}

        {/* ── Analyse ── */}
        {hasAccess ? (
          <p className="text-text-secondary text-sm leading-relaxed mb-5 italic border-l-2 border-gold-primary/30 pl-3">
            &ldquo;{p.analyse_courte}&rdquo;
          </p>
        ) : (
          <div className="relative mb-5">
            <p className="text-text-secondary text-sm leading-relaxed italic paywall-blur select-none" aria-hidden="true">
              Analyse réservée aux abonnés — la sélection complète et le commentaire de l&apos;expert sont inclus dans votre pack.
            </p>
          </div>
        )}

        {/* ── Paywall banner (if no access) ── */}
        {!hasAccess && (
          <div className="mb-5 pointer-events-auto">
            <PaywallBanner niveau={p.niveau_acces as "STARTER" | "PRO" | "ELITE"} compact />
          </div>
        )}

        {/* ── Footer ── */}
        <div className="flex items-center justify-between pt-3 border-t border-border/50">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 text-text-muted text-xs">
              <Eye className="w-3.5 h-3.5" />
              {(p.nb_vues || 0).toLocaleString("fr-CI")}
            </div>
            {p.nb_likes > 0 && (
              <div className="flex items-center gap-1 text-text-muted text-xs">
                <TrendingUp className="w-3.5 h-3.5" />
                {p.nb_likes}
              </div>
            )}
          </div>
          {/* CTA décoratif — le Link overlay au niveau de l'article gère la nav.
              aria-hidden évite un double link sémantique pour le tab/screen reader. */}
          <span
            aria-hidden="true"
            className="flex items-center gap-1 text-gold-primary group-hover:text-gold-light text-xs font-semibold transition-colors"
          >
            Voir le détail
            <ChevronRight className="w-3.5 h-3.5" />
          </span>
        </div>
      </div>
    </article>
  );
}
