"use client";

import { useEffect, useState } from "react";
import { etatLonaci, LONACI_EN_LIGNE_MIN, LONACI_KIOSQUE_MIN, type LimitesLonaci } from "@/lib/turf/lonaci-fermeture";

/**
 * Écart serveur − téléphone, commun à tous les affichages de la page. On garde le
 * plus grand : une page reprise du cache de navigation porte une heure serveur
 * périmée, donc un écart trop petit. Écrit seulement dans le navigateur.
 */
let decalageMs = -Infinity;

/**
 * Heures limites pour jouer à la LONACI, avec leur état du moment.
 *
 * Les heures viennent du serveur (props). Seul l'état (ouvert, fermé) suit
 * le temps qui passe : une page ouverte à 12:00 ne doit plus dire « ouvert » à
 * 12:26. Le premier rendu utilise l'heure du serveur, identique des deux côtés ;
 * ensuite l'horloge du téléphone, corrigée de son écart avec le serveur : un
 * téléphone mal réglé n'annonce ni des paris fermés comme ouverts, ni l'inverse.
 *
 * Kiosque : le délai de 30 min n'est pas officiel (lib/turf/lonaci-fermeture.ts).
 * Passé cette heure, on écrit « sans doute fermé », jamais « fermé ».
 */
export default function HeuresLonaci({
  limites,
  maintenantMs,
  compact = false,
}: {
  limites: LimitesLonaci;
  maintenantMs: number;
  /** Une seule ligne (cartes, accueil, fiche course). */
  compact?: boolean;
}) {
  const [maintenant, setMaintenant] = useState(maintenantMs);

  useEffect(() => {
    decalageMs = Math.max(decalageMs, maintenantMs - Date.now());
    const maj = () => setMaintenant(Date.now() + decalageMs);
    maj();
    const id = setInterval(maj, 15000);
    return () => clearInterval(id);
  }, [maintenantMs]);

  const etat = etatLonaci(limites, maintenant);
  const kiosqueOuvert = etat === "ouvert";
  const enLigneOuvert = etat !== "ferme";

  if (compact) {
    return (
      <span className="text-text-secondary text-xs leading-snug">
        {etat === "ferme" ? (
          "paris fermés"
        ) : (
          <>
            {/* Chaque heure reste d'un bloc : « GMT » ne passe jamais seul à la ligne. */}
            <span className={`whitespace-nowrap ${kiosqueOuvert ? "" : "text-text-muted"}`}>
              {kiosqueOuvert ? (
                <>kiosque vers <strong className="text-text-primary">{limites.kiosqueGmt}</strong> GMT</>
              ) : (
                "kiosque sans doute fermé"
              )}
            </span>
            {" · "}
            <span className="whitespace-nowrap">
              en ligne <strong className="text-text-primary">{limites.enLigneGmt}</strong> GMT
            </span>
          </>
        )}
      </span>
    );
  }

  const ligne = (titre: string, heure: string, ouvert: boolean, note: string, notePassee: string) => (
    <div className={`rounded-lg border p-3 ${ouvert ? "border-border bg-bg-elevated" : "border-border/50 bg-bg-elevated/40"}`}>
      <p className="text-text-secondary text-xs">{titre}</p>
      <p className={`text-base font-bold leading-tight mt-0.5 ${ouvert ? "text-text-primary" : "text-text-muted line-through"}`}>
        {heure}
      </p>
      <p className={`text-[11px] mt-1 leading-snug ${ouvert ? "text-text-secondary" : "text-status-loss font-semibold"}`}>
        {ouvert ? note : notePassee}
      </p>
    </div>
  );

  return (
    <div>
      <div className="grid grid-cols-2 gap-2">
        {ligne("En kiosque", `vers ${limites.kiosqueGmt} GMT`, kiosqueOuvert, `Environ ${LONACI_KIOSQUE_MIN} min avant, selon le point de vente`, "Sans doute fermé, selon le point de vente")}
        {ligne("En ligne", `${limites.enLigneGmt} GMT`, enLigneOuvert, `${LONACI_EN_LIGNE_MIN} min avant le départ`, "Fermé")}
      </div>
      {etat === "en_ligne" && (
        <p className="text-gold-light text-xs font-semibold mt-2">Votre kiosque a sans doute fermé : il reste le pari en ligne.</p>
      )}
      {etat === "ferme" && (
        <p className="text-text-secondary text-xs mt-2">Les paris sont fermés pour cette course.</p>
      )}
    </div>
  );
}
