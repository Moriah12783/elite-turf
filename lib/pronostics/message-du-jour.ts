/**
 * lib/pronostics/message-du-jour.ts
 *
 * Texte prêt à envoyer d'un pronostic (flux /api/pronostic-du-jour et
 * /api/slack/pronostic-du-jour, lus par des automatisations externes).
 *
 * Avant le 24/12/2026 : titre « Quinté+ du jour » écrit en dur, même pour un
 * Tiercé, et étoiles calculées comme si la confiance était un nombre sur 5
 * alors qu'elle est en texte (FAIBLE, MOYEN, ELEVE, TRES_ELEVE).
 *
 * PUR, testé.
 */
import { BET_TYPE_LABELS, type BetType } from "@/types";
import { niveauConfiance } from "./confiance";

/** « Tiercé du jour », « Quinté+ du jour » ; pari inconnu → « Pronostic du jour ». */
export function titreDuJour(typePari: unknown): string {
  const libelle = BET_TYPE_LABELS[String(typePari ?? "") as BetType];
  return libelle ? `${libelle} du jour` : "Pronostic du jour";
}

/** « ★★★☆ Confiance : *Élevé* » (sur 4, comme sur le site) ; vide si le niveau est inconnu. */
export function ligneConfiance(valeur: unknown): string {
  const n = niveauConfiance(valeur);
  if (!n) return "";
  return `${"★".repeat(n.etoiles)}${"☆".repeat(n.max - n.etoiles)} Confiance : *${n.label}*`;
}
