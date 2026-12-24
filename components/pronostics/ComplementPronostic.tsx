import type { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import {
  phraseAbsents, phraseScore, rangEnPlus, type ComplementPronostic,
} from "@/lib/pronostics/complement";
import { NEUVIEME } from "./plan-radar-tiers";
import HeuresLonaci from "./HeuresLonaci";

/**
 * Ce qui accompagne la sélection d'un pronostic payant : 9e cheval à part,
 * lisibilité de la course, heures limites LONACI, score réel.
 *
 * `complement` vient toujours de `complementAbonne` (accès déjà contrôlé) :
 * ces composants ne décident d'aucun droit.
 *
 * - `ComplementCompact` : carte de /pronostics, accueil, fiche course.
 * - `NeuviemeCheval`, `LimitesPari`, `ScoreReel` : fiche détail, chacun à sa place.
 */

function Ligne({ titre, couleur = "text-text-secondary", children }: { titre: string; couleur?: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`text-[10px] uppercase tracking-wider font-bold w-[84px] flex-shrink-0 ${couleur}`}>{titre}</span>
      <div className="min-w-0 flex items-center gap-2 flex-wrap">{children}</div>
    </div>
  );
}

function Absents({ complement }: { complement: ComplementPronostic }) {
  const phrase = phraseAbsents(complement);
  if (!phrase) return null;
  return (
    <p className="flex items-start gap-1.5 text-status-partial text-xs font-semibold leading-snug">
      <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-px" />
      {phrase}
    </p>
  );
}

export function ComplementCompact({
  complement: c,
  maintenantMs,
}: {
  complement: ComplementPronostic;
  maintenantMs: number;
}) {
  const rang = rangEnPlus(c.taille);
  return (
    <div className="mt-2 rounded-xl border border-border/70 bg-bg-elevated/20 p-3 space-y-2">
      <Absents complement={c} />
      {c.neuvieme && (
        <Ligne titre={`Le ${rang}`} couleur={NEUVIEME.text}>
          <span className={`inline-flex items-center min-w-[28px] h-7 px-1.5 rounded-full border font-bold text-xs justify-center ${NEUVIEME.chip}`}>
            {c.neuvieme.numero}
          </span>
          <span className="text-text-secondary text-xs">
            {c.neuvieme.nonPartant ? "non partant" : `à part, hors de nos ${c.taille}`}
          </span>
        </Ligne>
      )}
      {c.lisibilite && (
        <Ligne titre="Lisibilité">
          <span className="text-text-primary text-xs font-semibold">{c.lisibilite}</span>
        </Ligne>
      )}
      {c.limites && (
        <Ligne titre="LONACI">
          <HeuresLonaci limites={c.limites} maintenantMs={maintenantMs} compact />
        </Ligne>
      )}
      {c.score && (
        <Ligne titre="Score">
          <span className="text-text-primary text-xs font-semibold">{phraseScore(c.score, c.taille)}</span>
          {c.score.trouvesAvecNeuvieme !== null && (
            <span className={`text-xs ${NEUVIEME.text}`}>
              avec le {rang} : {c.score.trouvesAvecNeuvieme} sur {c.score.topN}
            </span>
          )}
        </Ligne>
      )}
    </div>
  );
}

/** Fiche détail : le 9e cheval, sous la sélection, dans un encadré à part. */
export function NeuviemeCheval({ complement: c }: { complement: ComplementPronostic }) {
  if (!c.neuvieme && c.absents.length === 0) return null;
  const { neuvieme } = c;
  return (
    <div className="mt-4 space-y-2">
      <Absents complement={c} />
      {neuvieme && (
        <div className={`p-3 rounded-xl border ${NEUVIEME.chip}`}>
          <p className={`text-xs uppercase tracking-wider font-semibold mb-2 ${NEUVIEME.text}`}>
            Le {rangEnPlus(c.taille)} cheval
            <span className="normal-case font-normal text-text-secondary"> · {NEUVIEME.consigne}</span>
          </p>
          <div className="flex items-center gap-3">
            <span className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-base flex-shrink-0 border-2 ${NEUVIEME.chip}`}>
              {neuvieme.numero}
            </span>
            <div className="min-w-0">
              <p className="text-text-primary text-sm font-semibold leading-tight">
                {neuvieme.nom || `Cheval n°${neuvieme.numero}`}
              </p>
              {/* Course courue : plus de conseil de jeu, le score est affiché dessous. */}
              {(neuvieme.nonPartant || !c.score) && (
                <p className="text-text-secondary text-xs mt-0.5 leading-snug">
                  {neuvieme.nonPartant
                    ? "Non partant."
                    : `Pour élargir votre champ, ou pour remplacer un de nos ${c.taille} chevaux déclaré non partant.`}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Fiche détail : jusqu'à quelle heure jouer. */
export function LimitesPari({ complement: c, maintenantMs }: { complement: ComplementPronostic; maintenantMs: number }) {
  if (!c.limites) return null;
  return (
    <div className="mb-6 p-4 rounded-xl border border-gold-primary/25 bg-gold-faint">
      <p className="text-gold-light text-xs uppercase tracking-wider font-semibold mb-3">
        Jusqu&apos;à quelle heure jouer
        <span className="normal-case font-normal text-text-secondary"> · LONACI, départ {c.limites.departGmt} GMT</span>
      </p>
      <HeuresLonaci limites={c.limites} maintenantMs={maintenantMs} />
    </div>
  );
}

/** Fiche détail : le score réel, avec et sans le 9e cheval, toujours séparés. */
export function ScoreReel({ complement: c }: { complement: ComplementPronostic }) {
  if (!c.score) return null;
  return (
    <div className="mt-3 pt-3 border-t border-border/50 space-y-1">
      <p className="text-text-primary text-sm font-semibold">{phraseScore(c.score, c.taille)}</p>
      {c.neuvieme && c.score.trouvesAvecNeuvieme !== null && (
        <p className={`text-xs ${NEUVIEME.text}`}>
          Avec le {rangEnPlus(c.taille)} cheval (n°{c.neuvieme.numero}) : {c.score.trouvesAvecNeuvieme} sur {c.score.topN}
        </p>
      )}
    </div>
  );
}
