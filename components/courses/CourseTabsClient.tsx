"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import {
  BarChart3, TrendingUp, Trophy, RefreshCw,
  ExternalLink, Users, Star, CheckCircle2,
  AlertCircle, ChevronUp, ChevronDown, ChevronLeft, ChevronRight, Lock, Zap, Sparkles, Coins,
} from "lucide-react";
import Link from "next/link";
import type { CourseStatsEnrichies } from "@/lib/courses/stats-types";
import type { NotreSelectionItem } from "@/lib/courses/notre-selection";
import TabStatsRich from "@/components/courses/TabStatsRich";
import { delaiRafraichissement } from "@/lib/courses/cotes-live";
import { estPlace } from "@/lib/courses/arrivee";
import { libelleRang, rangsEffectifs } from "@/lib/courses/rangs";
import { libelleSourceResultats, type SourceResultats } from "@/lib/rapports-pmu-format";
import {
  allocationEnMilliers, auNiveauDuJour, libellePlace, type ChevalPerformances, type PerformancePmu,
} from "@/lib/courses/performances-pmu";
import { bordsCaches, pasDeDefilement } from "@/lib/courses/onglets-defilement";

// ── Types ──────────────────────────────────────────────────────────────────

interface Partant {
  id: string;
  numero: number;
  nom_cheval: string;
  jockey?: string | null;
  entraineur?: string | null;
  cote?: number | null;
  musique?: string | null;
  poids_kg?: number | null;
}

interface CoteItem {
  numero: number;
  nom: string;
  cote: number | null;
  jockey?: string | null;
  poids?: number | null;
  /** « - » : cote en baisse (cheval joué) ; « + » : en hausse (délaissé). */
  tendance?: "+" | "-" | null;
  coteReference?: number | null;
}

interface ArriveeItem {
  position: number;
  numero: number;
  nom: string | null;
  /** Rang partagé (dead heat) : « 5e ex æquo ». */
  exAequo?: boolean;
}

interface Dividende {
  combinaison: string;
  rapport: number | null;
}

interface Rapport {
  typePari: string;
  label: string;
  dividendes: Dividende[];
}

type Tab = "partants" | "selection" | "cotes" | "allocations" | "arrivees" | "stats";

interface Props {
  courseId: string;
  partants: Partant[];
  nonPartants?: Partant[];
  arriveeOfficielle?: number[] | null;
  /** Rangs officiels de l'arrivée (ex æquo), NULL = ordre strict — cf. lib/courses/rangs. */
  arriveeRangs?: number[] | null;
  pronosticSelection?: number[] | null;
  statut: string;
  genyUrl: string;
  isVedette?: boolean;       // course avec pronostic publié
  isSubscribed?: boolean;    // utilisateur PREMIUM ou VIP
  /** Stats enrichies (croisement BDD chevaux/jockeys/entraineurs). Optionnel
   *  pour conserver la rétro-compat ; si absent on retombe sur TabStats simple. */
  statsEnrichies?: CourseStatsEnrichies;
  hasPublishedPronostic?: boolean;
  /** Seul un pronostic gratuit est paru : on n'annonce pas de pronostic expert. */
  gratuitSeul?: boolean;
  /** Sélection stats (≤8 chevaux) calculée serveur — onglet "Notre sélection". */
  notreSelection?: NotreSelectionItem[];
  /** Pourquoi la sélection est vide alors que la course a des partants (pas de cote fiable…). */
  selectionIndisponible?: string | null;
  /** Masquer entièrement "Notre sélection" (onglet) — ex. sur une course dont
   *  le visiteur a déjà le pronostic premium (anti-cannibalisation). */
  hideNotreSelection?: boolean;
}

// ── Helpers ────────────────────────────────────────────────────────────────

/** Couleur selon la cote (favori / outsider) */
function coteColor(cote: number | null) {
  if (!cote) return "text-text-muted";
  if (cote <= 2.5)  return "text-status-win font-bold";
  if (cote <= 5)    return "text-gold-light font-semibold";
  if (cote <= 10)   return "text-text-secondary";
  return "text-text-muted";
}

/** Largeur de la barre de probabilité (max cote prise en compte = 30) */
function coteProbBar(cote: number | null, maxCote: number) {
  if (!cote || maxCote === 0) return 0;
  const prob = 1 / cote;
  const maxProb = 1 / Math.max(1, Math.min(maxCote, 30));
  // normalisation relative
  return Math.min(100, Math.round((prob / (1 / 1)) * 100)); // simplification
}

/** Analyse la musique pour compter les top-3 récents */
function parseMusiqueStats(musique: string | null): { top3: number; courses: number } {
  if (!musique) return { top3: 0, courses: 0 };
  const results = musique.match(/\d+/g) ?? [];
  const nums = results.map(Number).filter((n) => n > 0);
  return {
    top3:    nums.filter((n) => n <= 3).length,
    courses: nums.length,
  };
}

// ── Composants internes ────────────────────────────────────────────────────

function TabButton({
  id, active, label, icon: Icon, badge, onClick,
}: {
  id: Tab; active: boolean; label: string; icon: any; badge?: string;
  onClick: (id: Tab) => void;
}) {
  return (
    <button
      data-onglet={id}
      onClick={() => onClick(id)}
      className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold whitespace-nowrap border-b-2 transition-all ${
        active
          ? "border-gold-primary text-gold-light"
          : "border-transparent text-text-muted hover:text-text-secondary hover:border-border"
      }`}
    >
      <Icon className="w-3.5 h-3.5" />
      {label}
      {badge && (
        <span className="ml-1 px-1.5 py-0.5 rounded-full bg-gold-faint text-gold-primary text-[9px] font-bold border border-gold-primary/30">
          {badge}
        </span>
      )}
    </button>
  );
}

// ── Tab : Partants ─────────────────────────────────────────────────────────

function TabPartants({
  partants, nonPartants = [], arriveeOfficielle, arriveeRangs, pronosticSelection, genyUrl, isVedette, isSubscribed, statut,
}: {
  partants: Partant[];
  nonPartants?: Partant[];
  arriveeOfficielle?: number[] | null;
  arriveeRangs?: number[] | null;
  pronosticSelection?: number[] | null;
  genyUrl: string;
  isVedette?: boolean;
  isSubscribed?: boolean;
  statut?: string;
}) {
  // Map numéro → rang d'arrivée (1, 2, 3, …, ex æquo compris) pour affichage post-course
  const arriveeMap: Record<number, number> = {};
  if (statut === "TERMINE" && arriveeOfficielle) {
    const rangs = rangsEffectifs(arriveeOfficielle, arriveeRangs);
    arriveeOfficielle.forEach((num, idx) => {
      arriveeMap[num] = rangs[idx];
    });
  }
  const showPosition = statut === "TERMINE" && Object.keys(arriveeMap).length > 0;
  // Cours vedette non abonné → aperçu partiel + verrou
  if (isVedette && !isSubscribed) {
    const preview = partants.slice(0, 4);
    return (
      <div>
        <div className="overflow-x-auto opacity-50 pointer-events-none select-none">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border/50 bg-bg-elevated/50">
                <th className="text-left px-4 py-2.5 text-text-muted text-xs font-semibold uppercase tracking-wider">N°</th>
                <th className="text-left px-4 py-2.5 text-text-muted text-xs font-semibold uppercase tracking-wider">Cheval</th>
                <th className="text-left px-4 py-2.5 text-text-muted text-xs font-semibold uppercase tracking-wider hidden sm:table-cell">Musique</th>
                <th className="text-right px-4 py-2.5 text-text-muted text-xs font-semibold uppercase tracking-wider">Cote</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/30">
              {preview.map((p) => (
                <tr key={p.id} className="hover:bg-bg-hover">
                  <td className="px-4 py-3">
                    <span className="w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs bg-bg-elevated border border-border text-text-muted">{p.numero}</span>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-text-primary text-sm">{p.nom_cheval}</p>
                  </td>
                  <td className="px-4 py-3 hidden sm:table-cell">
                    <span className="font-mono text-xs text-text-secondary bg-bg-elevated px-2 py-1 rounded border border-border/50 blur-sm">••••••••••</span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <span className="font-bold text-sm text-text-muted blur-sm">••</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* CTA abonnement */}
        <div className="mx-4 mb-4 mt-2 p-5 rounded-xl bg-gradient-to-br from-gold-faint to-bg-elevated border border-gold-primary/30 text-center">
          <Lock className="w-8 h-8 text-gold-primary mx-auto mb-3" />
          <p className="text-text-primary font-semibold text-sm mb-1">
            Données complètes réservées aux abonnés
          </p>
          <p className="text-text-muted text-xs mb-4 max-w-xs mx-auto">
            Accédez aux cotes, musique et jockeys des {partants.length} partants pour construire votre propre analyse
          </p>
          <Link
            href="/abonnements"
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-gold-primary hover:bg-gold-dark text-bg-primary font-bold text-sm rounded-xl transition-all shadow-gold-sm"
          >
            <Zap className="w-4 h-4" fill="currentColor" />
            S&apos;abonner dès 65€
          </Link>
        </div>
      </div>
    );
  }

  if (partants.length === 0) {
    return (
      <div className="p-8 text-center">
        <Users className="w-8 h-8 text-text-muted mx-auto mb-3" />
        <p className="text-text-secondary text-sm font-medium mb-1">
          Liste des partants non disponible
        </p>
        <p className="text-text-muted text-xs mb-4">
          Les partants seront disponibles la veille de la course
        </p>
        <a
          href={genyUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 px-4 py-2 bg-gold-faint hover:bg-gold-faint/80 text-gold-light border border-gold-primary/20 rounded-xl text-sm font-medium transition-colors"
        >
          <ExternalLink className="w-4 h-4" />
          Voir sur Geny.com
        </a>
      </div>
    );
  }

  // Tri : si post-course, on affiche d'abord les chevaux dans l'ordre d'arrivée,
  // puis les autres par numéro. Si pré-course : tri par numéro classique.
  const partantsSorted = showPosition
    ? [...partants].sort((a, b) => {
        const pa = arriveeMap[a.numero] ?? 999;
        const pb = arriveeMap[b.numero] ?? 999;
        if (pa !== pb) return pa - pb;
        return a.numero - b.numero;
      })
    : partants;

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border/50 bg-bg-elevated/50">
              {showPosition && (
                <th className="text-left px-3 py-2.5 text-text-muted text-xs font-semibold uppercase tracking-wider">Pos.</th>
              )}
              <th className="text-left px-4 py-2.5 text-text-muted text-xs font-semibold uppercase tracking-wider">N°</th>
              <th className="text-left px-4 py-2.5 text-text-muted text-xs font-semibold uppercase tracking-wider">Cheval</th>
              <th className="text-left px-4 py-2.5 text-text-muted text-xs font-semibold uppercase tracking-wider hidden md:table-cell">Jockey / Entraîneur</th>
              <th className="text-left px-4 py-2.5 text-text-muted text-xs font-semibold uppercase tracking-wider hidden sm:table-cell">Musique</th>
              <th className="text-right px-4 py-2.5 text-text-muted text-xs font-semibold uppercase tracking-wider">Cote</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/30">
            {partantsSorted.map((p) => {
              // « Placé » = 3 premiers : règle partagée avec la fiche d'un pronostic.
              const inArrivee = estPlace(p.numero, arriveeOfficielle, arriveeRangs);
              const selected  = pronosticSelection?.includes(p.numero);
              const position  = arriveeMap[p.numero] ?? null;
              return (
                <tr
                  key={p.id}
                  className={`transition-colors ${
                    inArrivee ? "bg-status-win/5" :
                    selected  ? "bg-gold-faint/30" :
                    "hover:bg-bg-hover"
                  }`}
                >
                  {showPosition && (
                    <td className="px-3 py-3">
                      {position ? (
                        <span className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs ${
                          position === 1 ? "bg-yellow-500/20 border border-yellow-500/50 text-yellow-400" :
                          position === 2 ? "bg-gray-400/20 border border-gray-400/40 text-gray-300" :
                          position === 3 ? "bg-orange-500/15 border border-orange-500/40 text-orange-400" :
                          "bg-bg-elevated border border-border text-text-muted"
                        }`}>
                          {position}
                        </span>
                      ) : (
                        <span className="text-text-muted text-xs">—</span>
                      )}
                    </td>
                  )}
                  <td className="px-4 py-3">
                    <span className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs ${
                      inArrivee ? "bg-status-win/20 border border-status-win/50 text-status-win" :
                      selected  ? "bg-gold-faint border border-gold-primary/50 text-gold-light" :
                      "bg-bg-elevated border border-border text-text-muted"
                    }`}>
                      {p.numero}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div>
                        <p className="font-semibold text-text-primary text-sm leading-tight">{p.nom_cheval}</p>
                        {p.poids_kg && <p className="text-text-muted text-xs">{p.poids_kg} kg</p>}
                      </div>
                      {selected && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-gold-faint text-gold-primary border border-gold-primary/30 font-bold uppercase">Sélec.</span>
                      )}
                      {inArrivee && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-status-win/20 text-status-win border border-status-win/30 font-bold uppercase">✓ Placé</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 hidden md:table-cell">
                    <p className="text-text-secondary text-sm">{p.jockey || "—"}</p>
                    {p.entraineur && <p className="text-text-muted text-xs">Entr. {p.entraineur}</p>}
                  </td>
                  <td className="px-4 py-3 hidden sm:table-cell">
                    {p.musique ? (
                      <span className="font-mono text-xs text-text-secondary bg-bg-elevated px-2 py-1 rounded border border-border/50">{p.musique}</span>
                    ) : (
                      <span className="text-text-muted text-xs">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {p.cote ? (
                      <span className={`font-bold text-sm ${
                        p.cote <= 3 ? "text-status-win" :
                        p.cote <= 7 ? "text-gold-light" : "text-text-secondary"
                      }`}>
                        {Number(p.cote).toFixed(1)}
                      </span>
                    ) : (
                      <span className="text-text-muted text-xs">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="px-4 py-3 border-t border-border/30 flex items-center justify-between">
        <p className="text-text-muted text-xs">🟡 Sélection Elite Turf · ✓ Placé dans l'arrivée</p>
        <a
          href={genyUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-gold-light hover:text-gold-primary transition-colors"
        >
          Geny.com <ExternalLink className="w-3 h-3" />
        </a>
      </div>

      {/* Non-partants */}
      {nonPartants.length > 0 && (
        <div className="border-t border-border/30 px-4 py-3">
          <p className="text-text-muted text-xs font-semibold uppercase tracking-wider mb-2 flex items-center gap-1.5">
            <AlertCircle className="w-3 h-3 text-status-loss" />
            Non-partants ({nonPartants.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {nonPartants.map((p) => (
              <div key={p.id} className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-status-loss/5 border border-status-loss/20 opacity-70">
                <span className="w-5 h-5 rounded-full bg-status-loss/15 border border-status-loss/30 flex items-center justify-center text-status-loss font-bold text-[10px] flex-shrink-0">
                  {p.numero}
                </span>
                <span className="text-text-muted text-xs line-through">{p.nom_cheval}</span>
                <span className="text-status-loss text-[9px] font-bold ml-0.5">NP</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

// ── Tab : Côtes en direct ──────────────────────────────────────────────────

/** Heure dans le fuseau du visiteur (Abidjan → GMT, France → heure de Paris). */
function heureLocale(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** « 45s » ou « 3 min ». */
function dansDelai(secondes: number): string {
  return secondes >= 60 ? `${Math.ceil(secondes / 60)} min` : `${secondes}s`;
}

function TabCotes({ courseId, partants }: { courseId: string; partants: Partant[] }) {
  const [cotes,      setCotes]      = useState<CoteItem[] | null>(null);
  const [chargement, setChargement] = useState(true);
  const [error,      setError]      = useState<string | null>(null);
  const [apiMessage, setApiMessage] = useState<string | null>(null);
  const [majPmu,     setMajPmu]     = useState<string | null>(null);
  const [depart,     setDepart]     = useState<string | null>(null);
  const [prochaine,  setProchaine]  = useState<number | null>(null);
  const [maintenant, setMaintenant] = useState<number>(() => Date.now());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Dernière heure de départ connue : un échec ne doit pas arrêter les essais.
  const departRef = useRef<string | null>(null);

  // Une actualisation, puis la suivante au rythme du PMU (cf. lib/courses/cotes-live.ts).
  const load = useCallback(async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    try {
      const res = await fetch(`/api/courses/${courseId}/cotes`, { cache: "no-store" });
      const data = await res.json();
      if (data.depart) departRef.current = data.depart;
      if (!res.ok) throw new Error(data.error ?? "Erreur inconnue");
      setCotes(data.cotes ?? []);
      setApiMessage(data.message ?? null);
      setMajPmu(data.majPmu ?? null);
      setDepart(data.depart ?? null);
      setError(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Erreur inconnue");
    } finally {
      setChargement(false);
      setMaintenant(Date.now());
    }
    const delai = delaiRafraichissement(departRef.current);
    if (delai !== null) {
      setProchaine(Date.now() + delai);
      timerRef.current = setTimeout(load, delai);
    } else {
      setProchaine(null);
    }
  }, [courseId]);

  useEffect(() => {
    departRef.current = null;
    load();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [load]);

  // Compte à rebours de la prochaine actualisation (affichage seulement).
  useEffect(() => {
    if (prochaine === null) return;
    const id = setInterval(() => setMaintenant(Date.now()), 1000);
    return () => clearInterval(id);
  }, [prochaine]);

  const maxCote = cotes?.reduce((m, c) => (c.cote && c.cote > m ? c.cote : m), 1) ?? 1;
  const secondes = prochaine !== null ? Math.max(0, Math.ceil((prochaine - maintenant) / 1000)) : null;

  if (chargement) {
    return (
      <div className="p-8 flex flex-col items-center gap-3">
        <RefreshCw className="w-6 h-6 text-gold-primary animate-spin" />
        <p className="text-text-muted text-sm">Récupération des côtes PMU…</p>
      </div>
    );
  }

  if (!cotes || cotes.length === 0) {
    // Repli : les cotes enregistrées en base (relevées plus tôt), clairement présentées
    // comme telles. Sert aussi quand le PMU ne répond pas.
    const withCote = partants.filter((p) => p.cote);
    if (withCote.length > 0) {
      const sorted = [...partants].sort((a, b) => (a.cote ?? 99) - (b.cote ?? 99));
      const motif = error ?? apiMessage;
      return (
        <div>
          <div className="px-4 pt-3 pb-1 space-y-1">
            {motif && <p className="text-text-secondary text-xs">{motif}</p>}
            <p className="text-text-muted text-xs">
              Cotes relevées plus tôt, non actualisées · <button onClick={load} className="text-gold-light hover:underline">Réessayer le direct PMU</button>
              {secondes !== null && <> · nouvel essai dans {dansDelai(secondes)}</>}
            </p>
          </div>
          <CotesBars items={sorted.map((p) => ({ numero: p.numero, nom: p.nom_cheval, cote: p.cote ?? null, jockey: p.jockey ?? null, poids: p.poids_kg ?? null }))} maxCote={maxCote} />
        </div>
      );
    }
    if (error) {
      return (
        <div className="p-6 text-center">
          <AlertCircle className="w-6 h-6 text-status-loss mx-auto mb-2" />
          <p className="text-text-secondary text-sm mb-1">Côtes non disponibles</p>
          <p className="text-text-muted text-xs mb-4">
            {error}{secondes !== null && <> Nouvel essai dans {dansDelai(secondes)}.</>}
          </p>
          <button
            onClick={load}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-bg-elevated hover:bg-bg-hover border border-border rounded-xl text-text-secondary text-sm transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Réessayer
          </button>
        </div>
      );
    }
    return (
      <div className="p-8 text-center">
        <TrendingUp className="w-8 h-8 text-text-muted mx-auto mb-3" />
        <p className="text-text-secondary text-sm">Côtes non encore disponibles</p>
        <p className="text-text-muted text-xs mt-1">{apiMessage ?? "Le PMU publie les cotes la veille ou le matin de la course."}</p>
        <button onClick={load} className="inline-flex items-center gap-1.5 mt-3 px-4 py-2 bg-bg-elevated hover:bg-bg-hover border border-border rounded-xl text-text-secondary text-sm transition-colors">
          <RefreshCw className="w-3.5 h-3.5" /> Réessayer
        </button>
      </div>
    );
  }

  const heureCote = heureLocale(majPmu);
  const departPasse = depart ? Date.parse(depart) <= maintenant : false;

  return (
    <div>
      <div className="px-4 pt-3 pb-2 flex items-center justify-between flex-wrap gap-2">
        <p className="text-text-muted text-xs">
          {heureCote ? <>Cotes PMU de <span className="text-text-secondary font-semibold">{heureCote}</span></> : "Cotes PMU"} · triées par probabilité
        </p>
        <div className="flex items-center gap-3">
          {secondes !== null && (
            <span className="flex items-center gap-1.5 text-xs text-status-win font-semibold">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-status-win opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-status-win" />
              </span>
              Live · actu dans {dansDelai(secondes)}
            </span>
          )}
          <button
            onClick={load}
            className="inline-flex items-center gap-1 text-xs text-gold-light hover:text-gold-primary transition-colors"
          >
            <RefreshCw className="w-3 h-3" /> Actualiser
          </button>
        </div>
      </div>
      {error && (
        <p className="px-4 pb-2 text-status-loss text-[11px] leading-snug">
          Actualisation impossible : {error} Cotes de la dernière lecture réussie.
        </p>
      )}
      <p className="px-4 pb-2 text-text-muted text-[11px] leading-snug">
        {departPasse
          ? "Départ donné : les cotes se figent à la clôture des paris. La cote figée est celle qui sert au calcul des gains."
          : "Pari mutuel : la cote bouge jusqu'au départ. Le gain se calcule sur la cote figée au départ, pas sur celle affichée au moment du pari."}
      </p>
      <CotesBars items={cotes} maxCote={maxCote} />
    </div>
  );
}

function CotesBars({ items, maxCote }: { items: CoteItem[]; maxCote: number }) {
  return (
    <div className="divide-y divide-border/20">
      {items.map((c, rank) => {
        const prob = c.cote ? Math.round((1 / c.cote) * 100) : 0;
        // Barre normalisée par rapport au favori (1er élément = 100%)
        const maxProb = items[0]?.cote ? (1 / items[0].cote) : 1;
        const barPct = c.cote ? Math.round(((1 / c.cote) / maxProb) * 92) : 0;

        return (
          <div key={c.numero} className="px-4 py-3">
            <div className="flex items-center gap-3 mb-1.5">
              {/* Rang */}
              <span className="w-5 text-center text-text-muted text-xs font-mono">{rank + 1}</span>
              {/* Numéro cheval */}
              <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 ${
                rank === 0 ? "bg-status-win/20 border border-status-win/40 text-status-win" :
                rank === 1 ? "bg-gold-faint border border-gold-primary/40 text-gold-light" :
                rank === 2 ? "bg-blue-500/10 border border-blue-500/30 text-blue-400" :
                "bg-bg-elevated border border-border text-text-muted"
              }`}>
                {c.numero}
              </span>
              {/* Nom */}
              <div className="flex-1 min-w-0">
                <p className="text-text-primary text-sm font-semibold truncate">{c.nom}</p>
                {c.jockey && <p className="text-text-muted text-xs truncate">{c.jockey}</p>}
              </div>
              {/* Tendance PMU : « - » = cote en baisse (cheval joué), « + » = en hausse (délaissé) */}
              {c.tendance === "-" && (
                <span title="Cote en baisse : cheval joué" className="flex-shrink-0 text-status-win"><ChevronDown className="w-3.5 h-3.5" /></span>
              )}
              {c.tendance === "+" && (
                <span title="Cote en hausse : cheval délaissé" className="flex-shrink-0 text-text-muted"><ChevronUp className="w-3.5 h-3.5" /></span>
              )}
              {/* Cote */}
              <span className={`font-mono font-bold text-sm flex-shrink-0 ${
                !c.cote ? "text-text-muted" :
                c.cote <= 2.5 ? "text-status-win" :
                c.cote <= 5   ? "text-gold-light" :
                c.cote <= 10  ? "text-text-secondary" : "text-text-muted"
              }`}>
                {c.cote ? c.cote.toFixed(1) : "—"}
              </span>
              {/* Probabilité */}
              <span className="text-text-muted text-xs w-10 text-right">{prob ? `${prob}%` : "—"}</span>
            </div>
            {/* Barre de probabilité */}
            <div className="ml-8 h-1.5 bg-bg-elevated rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  rank === 0 ? "bg-status-win" :
                  rank === 1 ? "bg-gold-primary" :
                  rank === 2 ? "bg-blue-400" :
                  "bg-border"
                }`}
                style={{ width: `${barPct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Tab : Arrivées (et rapports) ──────────────────────────────────────────────

const POSITION_COLORS = [
  "bg-yellow-500/20 border-yellow-500/50 text-yellow-400",   // 1er
  "bg-gray-400/20 border-gray-400/40 text-gray-300",          // 2e
  "bg-orange-500/15 border-orange-500/40 text-orange-400",    // 3e
  "bg-bg-elevated border-border text-text-muted",             // 4e
  "bg-bg-elevated border-border text-text-muted",             // 5e
];

function TabArrivees({ courseId, statut, arriveeOfficielle, partants }: {
  courseId: string;
  statut: string;
  arriveeOfficielle?: number[] | null;
  partants: Partant[];
}) {
  const [data, setData]       = useState<{
    arrivee:     ArriveeItem[];
    rapports:    Rapport[];
    commentaire: string | null;
    source:      SourceResultats | null;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res  = await fetch(`/api/courses/${courseId}/resultats`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Erreur inconnue");
      setData({
        arrivee:     json.arrivee     ?? [],
        rapports:    json.rapports    ?? [],
        commentaire: json.commentaire ?? null,
        source:      json.source      ?? null,
      });
      setLoadedOnce(true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [courseId]);

  if (!loadedOnce && !loading && !error) {
    load();
  }

  if (loading) {
    return (
      <div className="p-8 flex flex-col items-center gap-3">
        <RefreshCw className="w-6 h-6 text-gold-primary animate-spin" />
        <p className="text-text-muted text-sm">Récupération des résultats…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 text-center">
        <AlertCircle className="w-6 h-6 text-status-loss mx-auto mb-2" />
        <p className="text-text-secondary text-sm mb-1">Résultats non disponibles</p>
        <p className="text-text-muted text-xs mb-4">{error}</p>
        <button onClick={load} className="inline-flex items-center gap-1.5 px-4 py-2 bg-bg-elevated hover:bg-bg-hover border border-border rounded-xl text-text-secondary text-sm transition-colors">
          <RefreshCw className="w-3.5 h-3.5" /> Réessayer
        </button>
      </div>
    );
  }

  // Course pas encore terminée
  if (statut !== "TERMINE" && (!data || data.arrivee.length === 0)) {
    return (
      <div className="p-8 text-center">
        <Trophy className="w-8 h-8 text-text-muted mx-auto mb-3" />
        <p className="text-text-secondary text-sm font-medium mb-1">Course non terminée</p>
        <p className="text-text-muted text-xs mb-4">L'arrivée et les rapports seront disponibles après la course</p>
        {statut === "EN_COURS" && (
          <button onClick={load} className="inline-flex items-center gap-1.5 px-4 py-2 bg-gold-faint hover:bg-gold-faint/80 text-gold-light border border-gold-primary/20 rounded-xl text-sm font-medium transition-colors">
            <RefreshCw className="w-3.5 h-3.5" /> Vérifier les résultats
          </button>
        )}
      </div>
    );
  }

  const arrivee     = data?.arrivee ?? [];
  const rapports    = data?.rapports ?? [];
  const commentaire = data?.commentaire ?? null;
  const source      = data?.source ?? null;

  // Label "source" lisible : pmu-definitifs (base) > pmu (direct) > supabase
  const sourceLabel = libelleSourceResultats(source);

  return (
    <div className="divide-y divide-border/30">
      {/* Arrivée officielle */}
      {arrivee.length > 0 && (
        <div className="p-4">
          <p className="text-text-muted text-xs font-semibold uppercase tracking-wider mb-3 flex items-center gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-status-win" />
            Arrivée officielle
          </p>
          <div className="flex flex-wrap gap-3">
            {arrivee.map((item) => (
              <div key={item.numero} className="flex flex-col items-center gap-1">
                <span className={`w-12 h-12 rounded-full border-2 flex items-center justify-center font-bold text-base ${POSITION_COLORS[item.position - 1] ?? POSITION_COLORS[4]}`}>
                  {item.numero}
                </span>
                <span className="text-text-muted text-[10px] font-medium">{libelleRang(item.position, !!item.exAequo)}</span>
                {item.nom && (
                  <span className="text-text-secondary text-[9px] max-w-[64px] text-center leading-tight">{item.nom}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Commentaire de course (récit Geny) */}
      {commentaire && (
        <div className="p-4">
          <p className="text-text-muted text-xs font-semibold uppercase tracking-wider mb-2 flex items-center gap-2">
            <Star className="w-3.5 h-3.5 text-gold-primary" />
            Commentaire de course
          </p>
          <p className="text-text-secondary text-sm leading-relaxed italic">
            {commentaire}
          </p>
        </div>
      )}

      {/* Rapports / Dividendes */}
      {rapports.length > 0 ? (
        <div className="p-4">
          <p className="text-text-muted text-xs font-semibold uppercase tracking-wider mb-3">
            Rapports PMU
          </p>
          <div className="space-y-2">
            {rapports.map((r, i) => (
              <div key={i} className="rounded-xl border border-border/50 overflow-hidden">
                <div className="px-3 py-2 bg-bg-elevated/60 flex items-center gap-2">
                  <Trophy className="w-3.5 h-3.5 text-gold-primary" />
                  <span className="text-text-secondary text-xs font-semibold">{r.label}</span>
                </div>
                <div className="divide-y divide-border/20">
                  {r.dividendes.map((d, j) => (
                    <div key={j} className="flex items-center justify-between px-3 py-2">
                      <span className="font-mono text-text-secondary text-sm">{d.combinaison}</span>
                      <span className="font-bold text-gold-light text-sm">
                        {d.rapport !== null ? `${d.rapport.toFixed(2)} €` : "—"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="text-text-muted text-[10px] mt-3">
            Rapports pour 1 € misé · Source : {sourceLabel}
          </p>
        </div>
      ) : statut === "TERMINE" ? (
        <div className="p-4 text-center">
          <p className="text-text-muted text-xs">Rapports en cours de récupération…</p>
          <p className="text-text-muted text-xs mt-1">Repassez dans quelques minutes ou consultez PMU.fr / Geny.com</p>
          <button
            onClick={load}
            className="inline-flex items-center gap-1.5 mt-3 px-4 py-2 bg-bg-elevated hover:bg-bg-hover border border-border rounded-xl text-text-secondary text-sm transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Actualiser
          </button>
        </div>
      ) : null}
    </div>
  );
}

// ── Tab : Statistiques ─────────────────────────────────────────────────────

function TabStats({ partants }: { partants: Partant[] }) {
  if (partants.length === 0) {
    return (
      <div className="p-8 text-center">
        <BarChart3 className="w-8 h-8 text-text-muted mx-auto mb-3" />
        <p className="text-text-muted text-sm">Statistiques disponibles après la publication des partants</p>
      </div>
    );
  }

  // Trier par cote (favoris)
  const sorted = [...partants].filter((p) => p.cote).sort((a, b) => (a.cote ?? 99) - (b.cote ?? 99));

  // Stats musique : top-3 récents
  const musicStats = partants
    .filter((p) => p.musique)
    .map((p) => {
      const { top3, courses } = parseMusiqueStats(p.musique!);
      return { ...p, top3, courses, ratio: courses > 0 ? top3 / courses : 0 };
    })
    .sort((a, b) => b.ratio - a.ratio);

  return (
    <div className="divide-y divide-border/30">
      {/* Favoris */}
      {sorted.length > 0 && (
        <div className="p-4">
          <p className="text-text-muted text-xs font-semibold uppercase tracking-wider mb-3 flex items-center gap-2">
            <TrendingUp className="w-3.5 h-3.5 text-gold-primary" />
            Top favoris (côtes)
          </p>
          <div className="space-y-2">
            {sorted.slice(0, 5).map((p, i) => (
              <div key={p.id} className="flex items-center gap-3 py-1">
                <span className="w-5 text-center text-text-muted text-xs font-mono">{i + 1}.</span>
                <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                  i === 0 ? "bg-status-win/20 border border-status-win/40 text-status-win" :
                  i === 1 ? "bg-gold-faint border border-gold-primary/40 text-gold-light" :
                  "bg-bg-elevated border border-border text-text-muted"
                }`}>
                  {p.numero}
                </span>
                <div className="flex-1">
                  <p className="text-text-primary text-sm font-medium">{p.nom_cheval}</p>
                  {p.jockey && <p className="text-text-muted text-xs">{p.jockey}</p>}
                </div>
                <span className={`font-mono font-bold text-sm ${
                  p.cote! <= 3 ? "text-status-win" : p.cote! <= 7 ? "text-gold-light" : "text-text-secondary"
                }`}>
                  {p.cote!.toFixed(1)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Forme musicale */}
      {musicStats.length > 0 && (
        <div className="p-4">
          <p className="text-text-muted text-xs font-semibold uppercase tracking-wider mb-3 flex items-center gap-2">
            <Star className="w-3.5 h-3.5 text-gold-primary" />
            Meilleure forme récente (musique)
          </p>
          <div className="space-y-2">
            {musicStats.slice(0, 5).map((p) => (
              <div key={p.id} className="flex items-center gap-3">
                <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 ${
                  p.ratio >= 0.5 ? "bg-status-win/20 border border-status-win/40 text-status-win" :
                  p.ratio >= 0.3 ? "bg-gold-faint border border-gold-primary/40 text-gold-light" :
                  "bg-bg-elevated border border-border text-text-muted"
                }`}>
                  {p.numero}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <p className="text-text-primary text-sm font-medium truncate">{p.nom_cheval}</p>
                    <span className="text-text-muted text-xs flex-shrink-0">{p.top3}/{p.courses} top-3</span>
                  </div>
                  <div className="h-1.5 bg-bg-elevated rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${p.ratio >= 0.5 ? "bg-status-win" : p.ratio >= 0.3 ? "bg-gold-primary" : "bg-border"}`}
                      style={{ width: `${Math.round(p.ratio * 100)}%` }}
                    />
                  </div>
                </div>
                <span className={`text-xs font-bold flex-shrink-0 ${
                  p.ratio >= 0.5 ? "text-status-win" : p.ratio >= 0.3 ? "text-gold-light" : "text-text-muted"
                }`}>
                  {Math.round(p.ratio * 100)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Résumé */}
      <div className="p-4">
        <div className="grid grid-cols-3 gap-3">
          {[
            { label: "Partants",    value: partants.length },
            { label: "Avec côte",  value: partants.filter((p) => p.cote).length },
            { label: "Avec musique", value: partants.filter((p) => p.musique).length },
          ].map((s, i) => (
            <div key={i} className="p-3 bg-bg-elevated rounded-xl border border-border/50 text-center">
              <p className="text-text-primary font-bold text-lg">{s.value}</p>
              <p className="text-text-muted text-xs mt-0.5">{s.label}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Tab : Notre sélection (lecture statistique gratuite) ────────────────────

const SELECTION_LABEL_STYLE: Record<string, string> = {
  "Favori marché":      "bg-status-win/15 text-status-win border-status-win/30",
  "Bonne forme":        "bg-blue-500/10 text-blue-400 border-blue-500/30",
  "Driver reconnu":     "bg-gold-faint text-gold-light border-gold-primary/30",
  "Entraîneur reconnu": "bg-gold-faint text-gold-light border-gold-primary/30",
  "Outsider":           "bg-purple-500/10 text-purple-400 border-purple-500/30",
  "Bien coté":          "bg-bg-elevated text-text-muted border-border",
};

function TabNotreSelection({ items, motif }: { items: NotreSelectionItem[]; motif?: string | null }) {
  if (!items || items.length === 0) {
    return (
      <div className="p-8 text-center">
        <Sparkles className="w-8 h-8 text-text-muted mx-auto mb-3" />
        <p className="text-text-secondary text-sm font-medium mb-1">
          {motif ? "Pas de sélection pour cette course" : "Sélection bientôt disponible"}
        </p>
        <p className="text-text-muted text-xs">{motif ?? "Les partants de cette course sont en cours de chargement."}</p>
      </div>
    );
  }
  return (
    <div>
      {/* Bandeau : distinction claire avec le pronostic premium */}
      <div className="m-4 p-3 rounded-xl bg-bg-elevated border border-border flex items-start gap-2">
        <BarChart3 className="w-4 h-4 text-gold-primary flex-shrink-0 mt-0.5" />
        <p className="text-text-muted text-xs leading-relaxed">
          <span className="text-text-secondary font-semibold">Lecture statistique automatique</span>{" "}
          — ce n&apos;est pas notre pronostic du jour, réservé aux 3 courses analysées par nos experts.
          Classement par la cote PMU ; la forme et les acteurs sont indiqués en étiquette.
        </p>
      </div>

      <div className="divide-y divide-border/20">
        {items.map((s) => (
          <div key={s.numero} className="px-4 py-3 flex items-center gap-3">
            <span className="w-5 text-center text-text-muted text-xs font-mono">{s.rank}</span>
            <span
              className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 ${
                s.rank === 1
                  ? "bg-status-win/20 border border-status-win/40 text-status-win"
                  : s.rank <= 3
                    ? "bg-gold-faint border border-gold-primary/40 text-gold-light"
                    : "bg-bg-elevated border border-border text-text-muted"
              }`}
            >
              {s.numero}
            </span>
            <div className="flex-1 min-w-0">
              <p className="text-text-primary text-sm font-semibold truncate">{s.nom}</p>
              {s.jockey && <p className="text-text-muted text-xs truncate">{s.jockey}</p>}
            </div>
            <span
              className={`text-[10px] px-2 py-0.5 rounded-full border font-medium whitespace-nowrap ${
                SELECTION_LABEL_STYLE[s.label] ?? SELECTION_LABEL_STYLE["Bien coté"]
              }`}
            >
              {s.label}
            </span>
            <span className="text-text-secondary text-xs font-mono w-10 text-right flex-shrink-0">
              {s.cote ? s.cote.toFixed(1) : "—"}
            </span>
          </div>
        ))}
      </div>

      {/* CTA premium discret */}
      <div className="m-4 p-4 rounded-xl bg-gradient-to-br from-gold-faint to-bg-elevated border border-gold-primary/30 flex items-center justify-between gap-3">
        <p className="text-text-secondary text-xs">Envie de l&apos;analyse experte du jour&nbsp;?</p>
        <Link
          href="/pronostics"
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-gold-primary hover:bg-gold-dark text-bg-primary font-bold text-xs rounded-xl transition-all shadow-gold-sm whitespace-nowrap"
        >
          <Star className="w-3.5 h-3.5" fill="currentColor" /> Voir le pronostic premium
        </Link>
      </div>
    </div>
  );
}

// ── Tab : Allocations ──────────────────────────────────────────────────────
// Allocation et place des dernières courses de chaque partant (PMU, 5 au plus).
// Une musique régulière ne dit pas face à quel lot elle a été obtenue.

interface AllocationsData {
  allocationJour: number | null;
  chevaux: ChevalPerformances[];
  message: string | null;
}

const NB_COURSES_ALLOCATIONS = 5;

/** 50900 → « 50 900 € ». */
function eurosFr(n: number): string {
  return `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} €`;
}

/** « 20/09/26 », à l'heure de Paris. */
function dateCourse(ms: number | null): string | null {
  if (ms === null) return null;
  return new Date(ms).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "2-digit", timeZone: "Europe/Paris" });
}

function CaseAllocation({ perf, allocationJour }: { perf: PerformancePmu | undefined; allocationJour: number | null }) {
  if (!perf) return <td className="px-2 py-2 text-center text-text-muted text-xs">—</td>;
  const date = dateCourse(perf.date);
  const info = [date, perf.hippodrome].filter(Boolean).join(" · ");
  const podium = perf.place !== null && perf.place <= 3;
  return (
    <td className="px-2 py-2 text-center whitespace-nowrap" title={info || undefined}>
      <p className={`text-xs tabular-nums ${auNiveauDuJour(perf.allocation, allocationJour) ? "text-gold-light font-bold" : "text-text-secondary"}`}>
        {perf.allocation === null ? "?" : allocationEnMilliers(perf.allocation)}
      </p>
      <p className={`text-[11px] ${podium ? "text-status-win font-semibold" : "text-text-muted"}`}>{libellePlace(perf)}</p>
      {date && <p className="text-text-muted/70 text-[9px] tabular-nums">{date.slice(0, 5)}</p>}
    </td>
  );
}

function TabAllocations({ courseId }: { courseId: string }) {
  const [data, setData]       = useState<AllocationsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res  = await fetch(`/api/courses/${courseId}/allocations`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Erreur inconnue");
      setData({
        allocationJour: json.allocationJour ?? null,
        chevaux:        json.chevaux ?? [],
        message:        json.message ?? null,
      });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [courseId]);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return (
      <div className="p-8 flex flex-col items-center gap-3">
        <RefreshCw className="w-6 h-6 text-gold-primary animate-spin" />
        <p className="text-text-muted text-sm">Récupération de l'historique PMU…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 text-center">
        <AlertCircle className="w-6 h-6 text-status-loss mx-auto mb-2" />
        <p className="text-text-secondary text-sm mb-1">Allocations non disponibles</p>
        <p className="text-text-muted text-xs mb-4">{error}</p>
        <button onClick={load} className="inline-flex items-center gap-1.5 px-4 py-2 bg-bg-elevated hover:bg-bg-hover border border-border rounded-xl text-text-secondary text-sm transition-colors">
          <RefreshCw className="w-3.5 h-3.5" /> Réessayer
        </button>
      </div>
    );
  }

  if (!data || data.chevaux.length === 0) {
    return (
      <div className="p-8 text-center">
        <Coins className="w-8 h-8 text-text-muted mx-auto mb-3" />
        <p className="text-text-secondary text-sm font-medium mb-1">Allocations non disponibles</p>
        <p className="text-text-muted text-xs">{data?.message ?? "Le PMU ne donne pas l'historique des partants de cette course."}</p>
      </div>
    );
  }

  const colonnes = Array.from({ length: NB_COURSES_ALLOCATIONS }, (_, i) => i);

  return (
    <div className="p-4 sm:p-5">
      <div className="mb-4">
        {data.allocationJour !== null && (
          <p className="text-text-secondary text-sm">
            Allocation de la course du jour : <span className="text-gold-light font-bold">{eurosFr(data.allocationJour)}</span>
          </p>
        )}
        <p className="text-text-muted text-xs mt-1 leading-relaxed">
          Allocation et place des {NB_COURSES_ALLOCATIONS} dernières courses de chaque cheval, de la plus récente à la plus ancienne (source PMU).
          {data.allocationJour !== null && <> En doré : course au moins aussi dotée que celle du jour.</>}
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-border text-text-muted text-[10px] uppercase tracking-wider">
              <th className="px-2 py-2 font-semibold">N°</th>
              <th className="px-2 py-2 font-semibold">Cheval</th>
              {colonnes.map((i) => (
                <th key={i} className="px-2 py-2 font-semibold text-center whitespace-nowrap">
                  {i === 0 ? "Dernière" : `${i + 1}e dern.`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.chevaux.map((ch) => (
              <tr key={ch.numero} className="border-b border-border/50 last:border-0">
                <td className="px-2 py-2">
                  <span className="w-7 h-7 rounded-full border border-border bg-bg-elevated inline-flex items-center justify-center text-text-secondary text-xs font-bold">
                    {ch.numero}
                  </span>
                </td>
                <td className="px-2 py-2 text-text-primary text-xs font-semibold min-w-[120px]">{ch.nom ?? "—"}</td>
                {ch.courses.length === 0 ? (
                  <td colSpan={NB_COURSES_ALLOCATIONS} className="px-2 py-2 text-text-muted text-xs">Aucune course connue</td>
                ) : (
                  colonnes.map((i) => <CaseAllocation key={i} perf={ch.courses[i]} allocationJour={data.allocationJour} />)
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-text-muted text-[11px] mt-4 leading-relaxed">
        k€ = milliers d'euros. À lire avec la musique : une même place n'a pas la même valeur selon l'allocation de la course.
        Sur ordinateur, survolez une case pour voir l'hippodrome.
      </p>
    </div>
  );
}

// ── Composant principal ────────────────────────────────────────────────────

export default function CourseTabsClient({
  courseId,
  partants,
  nonPartants = [],
  arriveeOfficielle,
  arriveeRangs,
  pronosticSelection,
  statut,
  genyUrl,
  isVedette = false,
  isSubscribed = false,
  statsEnrichies,
  hasPublishedPronostic = false,
  gratuitSeul = false,
  notreSelection = [],
  selectionIndisponible = null,
  hideNotreSelection = false,
}: Props) {
  const [activeTab, setActiveTab] = useState<Tab>("partants");

  const totalPartants = partants.length + nonPartants.length;
  const allTabs: { id: Tab; label: string; icon: any; badge?: string }[] = [
    { id: "partants",  label: "Partants",           icon: Users,     badge: totalPartants > 0 ? String(totalPartants) : undefined },
    { id: "selection", label: "Sélection stats",    icon: Sparkles },
    { id: "cotes",     label: "Côtes en direct",    icon: TrendingUp },
    { id: "allocations", label: "Allocations",      icon: Coins },
    // « Arrivées & Rapports » raccourci le 12/10/2026 : les 6 onglets doivent tenir sur une ligne.
    { id: "arrivees",  label: "Arrivées",           icon: Trophy },
    { id: "stats",     label: "Statistiques",       icon: BarChart3 },
  ];
  const tabs = allTabs.filter((t) => !(t.id === "selection" && hideNotreSelection));

  // Sur téléphone, les onglets défilent sans barre visible : un dégradé et une
  // flèche signalent ceux qui restent hors de vue (12/10/2026).
  const barreRef = useRef<HTMLDivElement>(null);
  const [bords, setBords] = useState({ gauche: false, droite: false });

  const mesurer = useCallback(() => {
    const el = barreRef.current;
    if (!el) return;
    const b = bordsCaches({ scrollLeft: el.scrollLeft, clientWidth: el.clientWidth, scrollWidth: el.scrollWidth });
    setBords((avant) => (avant.gauche === b.gauche && avant.droite === b.droite ? avant : b));
  }, []);

  useEffect(() => {
    mesurer();
    window.addEventListener("resize", mesurer);
    return () => window.removeEventListener("resize", mesurer);
  }, [mesurer, tabs.length]);

  /** Défilement animé, sauf si le visiteur a demandé moins d'animations. */
  const animation = (): ScrollBehavior =>
    typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";

  const defiler = (sens: 1 | -1) => {
    const el = barreRef.current;
    if (el) el.scrollBy({ left: sens * pasDeDefilement(el.clientWidth), behavior: animation() });
  };

  /** Ouvre l'onglet et le recentre dans la barre (sans faire défiler la page). */
  const choisir = (id: Tab) => {
    setActiveTab(id);
    const barre = barreRef.current;
    const bouton = barre?.querySelector<HTMLElement>(`[data-onglet="${id}"]`);
    if (!barre || !bouton) return;
    const gauche = bouton.getBoundingClientRect().left - barre.getBoundingClientRect().left + barre.scrollLeft;
    barre.scrollTo({ left: gauche - (barre.clientWidth - bouton.offsetWidth) / 2, behavior: animation() });
  };

  return (
    <div className="card-base overflow-hidden">
      {/* Barre d'onglets */}
      <div className="relative border-b border-border bg-bg-elevated/30">
        <div ref={barreRef} onScroll={mesurer} className="flex overflow-x-auto scrollbar-hide">
          {tabs.map((tab) => (
            <TabButton
              key={tab.id}
              id={tab.id}
              active={activeTab === tab.id}
              label={tab.label}
              icon={tab.icon}
              badge={tab.badge}
              onClick={choisir}
            />
          ))}
        </div>
        {bords.gauche && (
          <button
            type="button"
            aria-label="Voir les onglets précédents"
            onClick={() => defiler(-1)}
            className="absolute inset-y-0 left-0 w-10 flex items-center justify-start pl-1 bg-gradient-to-r from-bg-card via-bg-card/90 to-transparent text-gold-light"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}
        {bords.droite && (
          <button
            type="button"
            aria-label="Voir les onglets suivants"
            onClick={() => defiler(1)}
            className="absolute inset-y-0 right-0 w-10 flex items-center justify-end pr-1 bg-gradient-to-l from-bg-card via-bg-card/90 to-transparent text-gold-light"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Contenu */}
      {activeTab === "partants" && (
        <TabPartants
          partants={partants}
          nonPartants={nonPartants}
          arriveeOfficielle={arriveeOfficielle}
          arriveeRangs={arriveeRangs}
          pronosticSelection={pronosticSelection}
          genyUrl={genyUrl}
          isVedette={isVedette}
          isSubscribed={isSubscribed}
          statut={statut}
        />
      )}
      {activeTab === "selection" && (
        <TabNotreSelection items={notreSelection} motif={selectionIndisponible} />
      )}
      {activeTab === "cotes" && (
        <TabCotes courseId={courseId} partants={partants} />
      )}
      {activeTab === "allocations" && (
        <TabAllocations courseId={courseId} />
      )}
      {activeTab === "arrivees" && (
        <TabArrivees
          courseId={courseId}
          statut={statut}
          arriveeOfficielle={arriveeOfficielle}
          partants={partants}
        />
      )}
      {activeTab === "stats" && (
        statsEnrichies
          ? <TabStatsRich
              stats={statsEnrichies}
              hasPublishedPronostic={hasPublishedPronostic}
              gratuitSeul={gratuitSeul}
              isSubscribed={isSubscribed}
              courseStatut={statut}
            />
          : <TabStats partants={partants} />
      )}
    </div>
  );
}
