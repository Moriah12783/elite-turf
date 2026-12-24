/**
 * lib/pronostic-gratuit-data.ts — prépare le pronostic gratuit du jour.
 * Même chemin pour le cron et la page admin. Lecture seule : rien n'est publié ici.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildSelection, coursesGratuit, generateAnalyse, scoreCourse } from "@/lib/pronostic-gratuit";

export interface GratuitPrepare {
  /** null : aucune course permise aujourd'hui. */
  course: any | null;
  partants: any[];
  /** Vide si aucune course permise n'a 5 cotes : à choisir à la main, ou ne rien publier. */
  selection: number[];
  analyse: string;
  score: number | null;
  nbCourses: number;
}

const CHAMPS_COURSE = `
  id, libelle, date_course, heure_depart, statut,
  numero_reunion, numero_course,
  nb_partants, paris_disponibles, jouable_afrique, nationale,
  categorie, terrain, distance_metres,
  hippodrome:hippodromes(id, nom, pays)
`;

/** Pronostic gratuit déjà publié pour une course de ce jour (quelle que soit l'heure de publication) ; null sinon. */
export async function gratuitDuJour(supabase: SupabaseClient, jour: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("pronostics")
    .select("id, course:courses!inner(date_course)")
    .eq("niveau_acces", "GRATUIT")
    .eq("publie", true)
    .eq("course.date_course", jour)
    .limit(1);
  if (error) throw new Error(`Lecture du pronostic gratuit : ${error.message}`);
  return data?.[0]?.id ?? null;
}

async function lirePartants(supabase: SupabaseClient, courseId: string): Promise<any[]> {
  const { data, error } = await supabase
    .from("partants")
    .select("id, numero, nom_cheval, jockey, cote, cote_source, non_partant")
    .eq("course_id", courseId)
    .eq("non_partant", false)
    .order("numero", { ascending: true });
  if (error) throw new Error(`Lecture des partants : ${error.message}`);
  return data ?? [];
}

/** Course relue au moment de publier ; null si elle n'est plus permise (kiosque fermé, annulée, Quinté+…). */
export async function coursePermise(supabase: SupabaseClient, courseId: string, maintenantMs: number): Promise<{ course: any; partants: any[] } | null> {
  const { data, error } = await supabase.from("courses").select(CHAMPS_COURSE).eq("id", courseId).eq("statut", "PROGRAMME").limit(1);
  if (error) throw new Error(`Lecture de la course : ${error.message}`);
  const course = coursesGratuit((data ?? []) as any[], maintenantMs)[0];
  return course ? { course, partants: await lirePartants(supabase, courseId) } : null;
}

/** Première course permise ayant 5 cotes ; à défaut la première permise, sans sélection. */
export async function preparerGratuit(supabase: SupabaseClient, jour: string, maintenantMs: number): Promise<GratuitPrepare> {
  const { data, error } = await supabase
    .from("courses")
    .select(CHAMPS_COURSE)
    .eq("date_course", jour)
    .eq("statut", "PROGRAMME")
    .not("paris_disponibles", "is", null);
  if (error) throw new Error(`Lecture des courses : ${error.message}`);

  const permises = coursesGratuit((data ?? []) as any[], maintenantMs);
  let repli: GratuitPrepare | null = null;
  for (const course of permises) {
    const partants = await lirePartants(supabase, course.id);
    const selection = buildSelection(partants);
    const prepare: GratuitPrepare = {
      course, partants, selection,
      analyse: selection.length ? generateAnalyse(course, partants, selection) : "",
      score: scoreCourse(course),
      nbCourses: permises.length,
    };
    if (selection.length) return prepare;
    if (!repli) repli = prepare;
  }
  return repli ?? { course: null, partants: [], selection: [], analyse: "", score: null, nbCourses: 0 };
}
