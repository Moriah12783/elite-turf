/**
 * lib/pronostics/complement-data.ts — lecture en base du complément d'un
 * pronostic (9e cheval, lisibilité) et des non-partants. Affichage :
 * ./complement.ts.
 *
 * LECTURE TOLÉRANTE, à part de la requête principale des pages : si une colonne
 * manquait dans un `select` principal (migration pas encore appliquée),
 * PostgREST refuserait toute la requête et la page renverrait 404. Ici, une
 * erreur donne simplement « pas de complément ».
 *
 * `supabase` = client service role, comme les pages : le contrôle d'accès est
 * fait avant la requête (`idsLisibles`), puis de nouveau par `complementAbonne`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { canAccess } from "@/lib/auth/access";
import type { ColonnesComplement } from "./complement";

/**
 * Colonne inexistante = migration pas encore appliquée, rien à signaler.
 * 42703 : PostgreSQL, à la lecture ; PGRST204 : PostgREST, à l'écriture.
 */
function estColonneAbsente(error: { code?: string }): boolean {
  return error.code === "42703" || error.code === "PGRST204";
}

/** PUR : les pronostics payants que cet abonné peut lire. */
export function idsLisibles(
  pronostics: Array<{ id: string; niveau_acces: string }>,
  abonnement: string,
): string[] {
  return pronostics
    .filter((p) => p.niveau_acces !== "GRATUIT" && canAccess(p.niveau_acces, abonnement))
    .map((p) => p.id);
}

/** Complément par identifiant de pronostic. Aucune requête sans identifiant ; jamais d'exception. */
export async function lireComplements(
  supabase: SupabaseClient,
  ids: string[],
): Promise<Record<string, ColonnesComplement>> {
  const parId: Record<string, ColonnesComplement> = {};
  if (ids.length === 0) return parId;
  try {
    const { data, error } = await supabase.from("pronostics").select("id, neuvieme_cheval, lisibilite").in("id", ids);
    if (error) {
      if (!estColonneAbsente(error)) console.warn("[complement] lecture impossible :", error.message);
      return parId;
    }
    for (const l of (data ?? []) as Array<ColonnesComplement & { id: string }>) {
      parId[l.id] = { neuvieme_cheval: l.neuvieme_cheval, lisibilite: l.lisibilite };
    }
  } catch (e) {
    console.warn("[complement] lecture impossible :", e instanceof Error ? e.message : e);
  }
  return parId;
}

/**
 * PUR : colonnes à vider quand un pronostic existant est réécrit sans passer
 * par l'éditeur. Le 9e complétait l'ancienne sélection et reste réservé à
 * l'Elite ; la lisibilité, elle, décrit la course : elle ne tombe que sur un
 * pronostic GRATUIT, dont la ligne est lisible par tous.
 */
export function complementPerime(niveauAcces: string, selectionRemplacee: boolean): ColonnesComplement {
  const vider: ColonnesComplement = {};
  if (selectionRemplacee || niveauAcces !== "ELITE") vider.neuvieme_cheval = null;
  if (niveauAcces === "GRATUIT") vider.lisibilite = null;
  return vider;
}

/**
 * Vide ces colonnes, à part de l'écriture principale qu'une colonne absente
 * ferait échouer. Rien à vider : aucune requête. Jamais d'exception.
 */
export async function effacerComplement(supabase: SupabaseClient, pronosticId: string, colonnes: ColonnesComplement): Promise<void> {
  if (Object.keys(colonnes).length === 0) return;
  try {
    const { error } = await supabase.from("pronostics").update(colonnes).eq("id", pronosticId);
    if (error && !estColonneAbsente(error)) console.warn("[complement] complément périmé non effacé :", error.message);
  } catch (e) {
    console.warn("[complement] complément périmé non effacé :", e instanceof Error ? e.message : e);
  }
}

/** Numéros non partants par course. Aucune requête sans course ; jamais d'exception. */
export async function lireNonPartants(
  supabase: SupabaseClient,
  courseIds: string[],
): Promise<Record<string, number[]>> {
  const parCourse: Record<string, number[]> = {};
  if (courseIds.length === 0) return parCourse;
  try {
    const { data } = await supabase.from("partants").select("course_id, numero").eq("non_partant", true).in("course_id", courseIds);
    for (const l of (data ?? []) as Array<{ course_id: string; numero: number }>) {
      (parCourse[l.course_id] = parCourse[l.course_id] || []).push(l.numero);
    }
  } catch (e) {
    console.warn("[complement] non-partants illisibles :", e instanceof Error ? e.message : e);
  }
  return parCourse;
}
