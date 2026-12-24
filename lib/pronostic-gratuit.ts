/**
 * lib/pronostic-gratuit.ts
 *
 * Règles PURES du pronostic gratuit : courses permises, sélection, analyse.
 * Lecture en base : lib/pronostic-gratuit-data.ts (cron et page admin).
 */
import { CONFIDENCE_CONFIG, type Confidence } from "@/types";
import { limitesLonaci } from "@/lib/turf/lonaci-fermeture";
import { cotesPlausibles } from "@/lib/cotes/fiabilite";

export const TAILLE_GRATUIT = 5;

/** `pronostics.confiance` est un TEXTE : un nombre est refusé par la base. */
export function confianceValide(valeur: unknown): Confidence | null {
  return typeof valeur === "string" && Object.prototype.hasOwnProperty.call(CONFIDENCE_CONFIG, valeur)
    ? (valeur as Confidence)
    : null;
}

/**
 * Courses permises, la plus intéressante d'abord : Tiercé, jouable à la LONACI,
 * kiosque encore ouvert, et jamais le Quinté+ / Nationale 1 (réservé aux abonnés).
 */
export function coursesGratuit<T extends Record<string, any>>(courses: T[], maintenantMs: number): T[] {
  return courses
    .filter((c) => {
      const paris: string[] = c.paris_disponibles || [];
      const limites = limitesLonaci(c.date_course, c.heure_depart);
      return (paris.includes("TIERCE") || paris.includes("TIERCE_ORDRE"))
        && !paris.includes("QUINTE_PLUS")
        && c.nationale !== 1
        && c.jouable_afrique === true
        && limites !== null
        && maintenantMs < limites.kiosqueMs;
    })
    .sort((a, b) => scoreCourse(b) - scoreCourse(a));
}

/** Score une course selon son intérêt pour le pronostic gratuit du jour */
export function scoreCourse(c: any): number {
  let score = 0;
  const paris: string[] = c.paris_disponibles || [];

  // Critère principal : Tiercé disponible mais PAS Quinté+ (garde l'exclusivité Pro)
  if (paris.includes("TIERCE") || paris.includes("TIERCE_ORDRE")) score += 10;
  if (!paris.includes("QUINTE_PLUS")) score += 8;
  // Quarté = bon niveau sans être le plus complexe
  if (paris.includes("QUARTE_PLUS") || paris.includes("QUARTE")) score += 3;

  // Nombre de partants idéal 8-12 (ni trop simple, ni trop complexe)
  const nb = c.nb_partants || 0;
  if (nb >= 8 && nb <= 12) score += 5;
  else if (nb >= 7 && nb <= 14) score += 2;

  // Départ en après-midi (13h-16h Paris) = meilleur pour le public africain
  const h = parseInt((c.heure_depart || "12:00").slice(0, 2));
  if (h >= 13 && h <= 16) score += 4;
  else if (h >= 12 && h <= 17) score += 2;

  return score;
}

/**
 * Les 5 mieux cotés, favori d'abord : le site lit cet ordre (« 1er choix », base).
 * Seules les cotes PMU comptent (« lonaci » peut être une estimation par les gains).
 * Vide s'il n'y en a pas 5 vraies : la sélection serait inventée.
 */
export function buildSelection(partants: any[]): number[] {
  const cotes = partants
    .filter((p: any) => !p.non_partant && p.cote_source === "pmu" && Number(p.cote) > 0)
    .sort((a: any, b: any) => Number(a.cote) - Number(b.cote));
  if (cotes.length < TAILLE_GRATUIT || !cotesPlausibles(cotes.map((p: any) => p.cote))) return [];
  return cotes.slice(0, TAILLE_GRATUIT).map((p: any) => p.numero);
}

/** 3 à 5 numéros distincts, tous partants. */
export function selectionValide(selection: unknown, partants: any[]): selection is number[] {
  if (!Array.isArray(selection) || selection.length < 3 || selection.length > TAILLE_GRATUIT) return false;
  const numeros = partants.filter((p: any) => !p.non_partant).map((p: any) => p.numero);
  return selection.every((n, i) => numeros.indexOf(n) !== -1 && selection.indexOf(n) === i);
}

/** Génère une analyse courte automatique pour le pronostic gratuit */
export function generateAnalyse(course: any, partants: any[], selection: number[]): string {
  const hippodrome = course.hippodrome?.nom || "hippodrome";
  const distance   = course.distance_metres ? ` sur ${course.distance_metres}m` : "";
  const categorie  = course.categorie ? course.categorie.toLowerCase() : "plat";
  const terrain    = course.terrain
    ? ` — terrain ${course.terrain.toLowerCase().replace(/_/g, " ")}`
    : "";
  const nb = course.nb_partants || "?";

  const selectedPartants = partants
    .filter((p: any) => selection.includes(p.numero))
    .sort((a: any, b: any) => Number(a.cote || 99) - Number(b.cote || 99));

  const top3 = selectedPartants
    .slice(0, 3)
    .map((p: any) => `n°${p.numero} ${p.nom_cheval}`)
    .join(", ");

  return (
    `Course de ${categorie} à ${hippodrome}${distance} (${nb} partants${terrain}). ` +
    `Notre sélection du jour : ${top3}${selectedPartants.length > 3 ? " et 2 compléments." : "."} ` +
    `Résultat vérifiable ce soir sur Geny.`
  );
}
