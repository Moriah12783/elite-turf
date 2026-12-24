"use client";

import { useEffect, useState } from "react";
import { etatLonaci, type LimitesLonaci } from "@/lib/turf/lonaci-fermeture";

/**
 * Heures limites pour jouer à la LONACI, avec leur état du moment.
 *
 * Les heures viennent du serveur (props). Seul l'état (ouvert, fermé) suit
 * l'horloge du navigateur : une page ouverte à 12:00 doit dire « fermé » à
 * 12:26. Le premier rendu utilise l'heure du serveur, identique des deux côtés.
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
    const maj = () => setMaintenant(Date.now());
    maj();
    const id = setInterval(maj, 15000);
    return () => clearInterval(id);
  }, []);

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
                "kiosque fermé"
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

  const ligne = (titre: string, heure: string, ouvert: boolean, note: string) => (
    <div className={`rounded-lg border p-3 ${ouvert ? "border-border bg-bg-elevated" : "border-border/50 bg-bg-elevated/40"}`}>
      <p className="text-text-secondary text-xs">{titre}</p>
      <p className={`text-base font-bold leading-tight mt-0.5 ${ouvert ? "text-text-primary" : "text-text-muted line-through"}`}>
        {heure}
      </p>
      <p className={`text-[11px] mt-1 leading-snug ${ouvert ? "text-text-secondary" : "text-status-loss font-semibold"}`}>
        {ouvert ? note : "Fermé"}
      </p>
    </div>
  );

  return (
    <div>
      <div className="grid grid-cols-2 gap-2">
        {ligne("En kiosque", `vers ${limites.kiosqueGmt} GMT`, kiosqueOuvert, "Environ 30 min avant, selon le point de vente")}
        {ligne("En ligne", `${limites.enLigneGmt} GMT`, enLigneOuvert, "3 min avant le départ")}
      </div>
      {etat === "en_ligne" && (
        <p className="text-gold-light text-xs font-semibold mt-2">Kiosques fermés : il reste le pari en ligne.</p>
      )}
      {etat === "ferme" && (
        <p className="text-text-secondary text-xs mt-2">Les paris sont fermés pour cette course.</p>
      )}
    </div>
  );
}
