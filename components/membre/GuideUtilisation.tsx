import { BookOpen, Star, ChevronDown, Target } from "lucide-react";
import type { CleNiveau } from "@/lib/pronostics/plan-radar";
import { NEUVIEME, TIERS } from "@/components/pronostics/plan-radar-tiers";
import { libelleLisibilite } from "@/lib/pronostics/complement";
import { LONACI_EN_LIGNE_MIN, LONACI_KIOSQUE_MIN } from "@/lib/turf/lonaci-fermeture";

/**
 * Guide « Exploiter vos pronostics » — espace membre.
 *
 * Explique à l'abonné (Starter, Pro ou Elite) comment lire sa sélection et
 * comment en tirer des tickets en champ réduit ou total.
 *
 * Aligné le 07/10/2026 sur ce qui est publié (demande de Steph) : la base (avec
 * le pivot) et la value figurent sur chaque pronostic ; le couplé, les
 * associés, le coup et le champ seulement les jours où l'expert les utilise
 * (aucun depuis le 26/09). L'offre ne promet plus ni couplé ni associés.
 *
 * 🔴 RÈGLE : libellés et couleurs viennent de
 * `components/pronostics/plan-radar-tiers.ts`, la source lue par les
 * pronostics eux-mêmes. Le guide montre donc exactement ce que l'abonné voit —
 * un guide qui décrit d'autres couleurs que l'interface est pire que pas de
 * guide. (Avant le 06/10/2026, ces classes étaient recopiées à la main.)
 *
 * Repliable via <details> natif : aucun JavaScript, donc utilisable dans un
 * composant serveur, et le contenu reste dans le HTML (lisible, imprimable,
 * accessible) même replié.
 *
 * Volontairement SANS chiffre de performance : la notice explique comment
 * jouer, elle ne promet pas de résultat. Les statistiques vérifiées vivent sur
 * /performances, où elles sont datées et opposables.
 */

/** Une catégorie de la sélection : libellé et couleur EXACTS du pronostic, plus l'explication du guide. */
function categorie(cle: CleNiveau, detail: string) {
  const t = TIERS[cle];
  return { cle, titre: t.label, puce: t.chip, texte: t.text, role: t.consigne, detail };
}

/** Sur chaque pronostic publié. */
const SUR_CHAQUE_PRONOSTIC = [
  categorie("base",
    "Le socle de la course. C'est parmi eux que se trouve le pivot, le cheval sur lequel appuyer tous vos tickets."),
  categorie("value",
    "Moins attendus que la base, ils sont là pour faire grimper les rapports quand ils entrent à l'arrivée."),
];

/** Seulement les jours où l'expert les utilise : rien n'est promis chaque jour. */
const SELON_LES_JOURS = [
  categorie("couple",
    "Le duo à jouer en couplé. Ces deux chevaux figurent aussi dans leur catégorie (souvent la base)."),
  categorie("associes",
    "Les chevaux à associer à la base en champ réduit."),
  categorie("coup",
    "L'outsider de la sélection. Il ne sort pas souvent, mais quand il sort, il transforme le rapport."),
  categorie("champ",
    "Les chevaux qui ferment la sélection. Utiles pour élargir un champ réduit sans faire exploser le budget."),
];

/** Une catégorie, avec sa pastille aux couleurs exactes du pronostic. */
function Categorie({ c }: { c: ReturnType<typeof categorie> }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-border bg-bg-elevated/40 p-3.5">
      <span
        className={`inline-flex items-center justify-center w-9 h-9 rounded-lg border text-xs font-bold flex-shrink-0 ${c.puce}`}
      >
        {c.cle === "coup" ? "1" : c.cle === "champ" ? "•••" : "N°"}
      </span>
      <div className="min-w-0">
        <p className="text-sm font-bold leading-tight">
          <span className={c.texte}>{c.titre}</span>
          <span className="text-text-muted font-normal"> — {c.role}</span>
        </p>
        <p className="text-text-secondary text-xs mt-1 leading-relaxed">
          {c.detail}
        </p>
      </div>
    </div>
  );
}

/** Ce qui s'affiche à côté de la sélection (components/pronostics/ComplementPronostic.tsx). */
const A_COTE = [
  {
    titre: "Le 9e cheval (offre Elite)",
    texte: NEUVIEME.text,
    detail: "Affiché à part, dans un encadré en pointillés : il ne fait pas partie de notre sélection. Il sert à élargir votre champ, ou à remplacer un de nos chevaux déclaré non partant.",
  },
  {
    titre: "La lisibilité de la course",
    texte: "text-text-primary",
    detail: `Quatre niveaux : ${[1, 2, 3, 4].map(libelleLisibilite).join(", ")}. Plus la course est ouverte, plus l'arrivée est difficile à prévoir : élargissez votre champ ou réduisez votre mise.`,
  },
  {
    titre: "L'heure limite pour jouer (LONACI)",
    texte: "text-gold-light",
    detail: `En ligne, jusqu'à ${LONACI_EN_LIGNE_MIN} minutes avant le départ. En kiosque, environ ${LONACI_KIOSQUE_MIN} minutes avant : cela dépend du point de vente, vérifiez auprès du vôtre. Les heures sont affichées en GMT, seulement pour les courses que la LONACI propose.`,
  },
  {
    titre: "Le score après la course",
    texte: "text-text-primary",
    detail: "Combien des premiers étaient dans notre sélection. Le 9e cheval est compté à part, jamais dans ce score.",
  },
];

/** Une formule de jeu : quels chevaux prendre en base, quoi associer. */
const FORMULES = [
  {
    pari: "Couplé",
    base: "Le pivot ⭐",
    associer: "Un cheval de la value (ou le coup, les jours où il y en a un)",
    note: "La combinaison la plus simple : deux chevaux, un ancrage solide et une seconde chance.",
  },
  {
    pari: "Tiercé",
    base: "Le pivot ⭐ + un autre cheval de la base",
    associer: "Le reste de la sélection dans votre champ",
    note: "Deux chevaux verrouillés, le champ fait le reste.",
  },
  {
    pari: "Quarté",
    base: "Le pivot ⭐ + un cheval de la base + un cheval de la value",
    associer: "Le reste de nos numéros (et le coup doré, les jours où il y en a un)",
    note: "Trois chevaux d'appui : c'est l'équilibre entre couverture et budget.",
  },
];

export default function GuideUtilisation() {
  return (
    // OUVERTE par défaut, et bordure dorée : livrée repliée, la notice passait
    // inaperçue — Steph lui-même ne l'a pas vue sur sa propre page. Une section
    // qu'il faut penser à déplier n'est pas « bien visible ». Elle reste
    // repliable pour ceux qui connaissent déjà la méthode.
    <details open className="card-base overflow-hidden group border border-gold-primary/40">
      <summary className="flex items-center justify-between gap-3 p-5 cursor-pointer list-none hover:bg-bg-elevated/40 transition-colors">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-gold-faint border border-gold-primary/30 flex items-center justify-center flex-shrink-0">
            <BookOpen className="w-5 h-5 text-gold-primary" />
          </div>
          <div className="min-w-0">
            <h2 className="font-serif font-bold text-text-primary text-lg leading-tight flex items-center gap-2 flex-wrap">
              Exploiter vos pronostics
              <span className="text-[10px] font-sans font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-gold-primary text-bg-primary">
                À lire
              </span>
            </h2>
            <p className="text-text-secondary text-xs mt-0.5">
              Lire la sélection et construire vos tickets — guide en 2 minutes
            </p>
          </div>
        </div>
        <ChevronDown className="w-5 h-5 text-text-muted flex-shrink-0 transition-transform group-open:rotate-180" />
      </summary>

      <div className="px-5 pb-6 space-y-7 border-t border-border pt-5">
        {/* ── Intro ─────────────────────────────────────────────────── */}
        {/* Sans nombre de chevaux (décision de Steph du 06/10/2026) : le guide
            est lu par les abonnés Starter, Pro et Elite, qui ne reçoivent pas
            la même sélection. Avant : « votre plan de jeu Elite vous propose
            8 chevaux », faux pour la sélection Elite publiée (6 chevaux). */}
        <p className="text-text-secondary text-sm leading-relaxed">
          Chaque jour, votre pronostic range ses chevaux par catégories, avec un{" "}
          <strong className="text-gold-light">pivot ⭐</strong>. Pour en tirer
          parti, la méthode que nous conseillons est de jouer en{" "}
          <strong className="text-gold-light">champ réduit</strong> ou en{" "}
          <strong className="text-gold-light">champ total</strong> : vous couvrez
          la course intelligemment tout en gardant la main sur votre budget.
        </p>

        {/* ── 1. Le code couleur ────────────────────────────────────── */}
        <section>
          <h3 className="font-serif font-bold text-text-primary text-base mb-1">
            1. Comprendre le code couleur
          </h3>
          <p className="text-text-muted text-xs mb-4">
            Ce sont exactement les couleurs affichées sur votre pronostic.
          </p>

          <p className="text-[11px] uppercase tracking-wider font-bold text-text-muted mb-2">
            Sur chaque pronostic
          </p>
          <div className="space-y-3">
            {SUR_CHAQUE_PRONOSTIC.map((c) => (
              <Categorie key={c.cle} c={c} />
            ))}
          </div>

          {/* Le pivot — mis en avant, c'est la clé de toute la méthode */}
          <div className="mt-3 rounded-xl border border-gold-primary/40 bg-gold-faint p-3.5 flex items-start gap-3">
            <Star
              className="w-5 h-5 text-gold-primary flex-shrink-0 mt-0.5"
              fill="currentColor"
            />
            <div>
              <p className="text-sm font-bold text-gold-light leading-tight">
                Le pivot ⭐ — le cheval incontournable
              </p>
              <p className="text-text-secondary text-xs mt-1 leading-relaxed">
                Repérez l&apos;étoile dans la base : c&apos;est notre cheval de
                confiance du jour. Il sert de point d&apos;ancrage à tous vos
                tickets. Selon votre lecture de la course, vous restez libre de le
                placer 1<sup>er</sup>, 2<sup>e</sup> ou 3<sup>e</sup>.
              </p>
            </div>
          </div>

          <p className="text-[11px] uppercase tracking-wider font-bold text-text-muted mt-6 mb-1">
            Selon les jours
          </p>
          <p className="text-text-muted text-xs mb-3">
            Ces catégories n&apos;apparaissent que les jours où nous les utilisons.
          </p>
          <div className="space-y-3">
            {SELON_LES_JOURS.map((c) => (
              <Categorie key={c.cle} c={c} />
            ))}
          </div>
        </section>

        {/* ── 2. À côté de la sélection ─────────────────────────────── */}
        <section>
          <h3 className="font-serif font-bold text-text-primary text-base mb-1">
            2. Lire ce qui accompagne la sélection
          </h3>
          <p className="text-text-muted text-xs mb-4">
            Chaque information n&apos;apparaît que lorsqu&apos;elle est disponible.
          </p>
          <div className="space-y-3">
            {A_COTE.map((a) => (
              <div key={a.titre} className="rounded-xl border border-border bg-bg-elevated/40 p-3.5">
                <p className={`text-sm font-bold leading-tight ${a.texte}`}>{a.titre}</p>
                <p className="text-text-secondary text-xs mt-1 leading-relaxed">{a.detail}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ── 3. Composer ses jeux ──────────────────────────────────── */}
        <section>
          <h3 className="font-serif font-bold text-text-primary text-base mb-1">
            3. Composer vos jeux
          </h3>
          <p className="text-text-muted text-xs mb-4">
            Toujours partir du pivot, puis élargir selon le pari visé.
          </p>

          <div className="space-y-3">
            {FORMULES.map((f) => (
              <div
                key={f.pari}
                className="rounded-xl border border-border bg-bg-elevated/40 p-4"
              >
                <p className="flex items-center gap-2 text-sm font-bold text-gold-light">
                  <Target className="w-4 h-4 flex-shrink-0" />
                  {f.pari}
                </p>
                <dl className="mt-2.5 space-y-1.5 text-xs">
                  <div className="flex gap-2">
                    <dt className="text-text-muted w-20 flex-shrink-0">Votre base</dt>
                    <dd className="text-text-primary font-medium">{f.base}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="text-text-muted w-20 flex-shrink-0">À associer</dt>
                    <dd className="text-text-secondary">{f.associer}</dd>
                  </div>
                </dl>
                <p className="text-text-muted text-xs mt-2.5 italic leading-relaxed">
                  {f.note}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* ── En résumé ─────────────────────────────────────────────── */}
        <section className="rounded-xl border border-gold-primary/25 bg-gradient-to-br from-gold-faint/50 to-transparent p-4">
          <h3 className="font-serif font-bold text-text-primary text-sm mb-2">
            En résumé
          </h3>
          <p className="text-text-secondary text-sm leading-relaxed">
            Appuyez-vous sur la <span className={`${TIERS.base.text} font-semibold`}>solidité
            de la base</span>, complétez avec la{" "}
            <span className={`${TIERS.value.text} font-semibold`}>pertinence de la value</span> et,
            les jours où nous en désignons un, tentez{" "}
            <span className={`${TIERS.coup.text} font-semibold`}>le coup</span> pour le
            rapport. Le pivot ⭐ reste votre point fixe.
          </p>
          <p className="text-text-muted text-xs mt-3 leading-relaxed">
            Le turf comporte une part d&apos;aléa que personne ne supprime. Jouez
            des montants que vous pouvez perdre, et retrouvez nos résultats réels,
            course par course, sur la page{" "}
            <a href="/performances" className="text-gold-primary underline hover:text-gold-light">
              Performances
            </a>
            .
          </p>
        </section>
      </div>
    </details>
  );
}
