/**
 * Qui reçoit une newsletter — règle commune aux deux envois et au compteur
 * de /admin/newsletter.
 *
 * Avant le 24/12/2026, les envois ne lisaient aucun désabonnement : 19 adresses
 * désabonnées auraient reçu la newsletter. Désormais :
 *   - une adresse désabonnée comme contact OU comme compte est écartée partout ;
 *   - une adresse = un seul e-mail (le compte payant l'emporte sur le contact) ;
 *   - les adresses techniques (abonnés suivis sur WhatsApp) sont écartées ;
 *   - pas de lien de désabonnement possible → pas d'envoi ;
 *   - liste illisible, même en partie → erreur, donc aucun envoi.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { estAdresseTechnique } from "@/lib/abonnements/sans-email";
import { lienDesabonnement, normaliserAdresse } from "./desabonnement";

export type SegmentNewsletter = "prospects" | "actifs" | "elite";

export interface ContactLu {
  id: string;
  email: string | null;
  prenom: string | null;
  unsubscribed_at: string | null;
}

export interface CompteLu {
  id: string;
  email: string | null;
  nom_complet: string | null;
  statut_abonnement: string | null;
  email_opted_out: boolean | null;
  sms_unsub_token: string | null;
}

export interface DestinataireNewsletter {
  email: string;
  prenom: string;
  segment: SegmentNewsletter;
  lienDesabonnement: string;
}

export interface ListeNewsletter {
  destinataires: DestinataireNewsletter[];
  /** Adresses qui auraient été visées si elles ne s'étaient pas désabonnées. */
  desabonnes: number;
}

function segmentCompte(statut: string | null): SegmentNewsletter | null {
  if (statut === "ELITE") return "elite";
  if (statut === "PRO" || statut === "STARTER") return "actifs";
  return null;
}

const PRENOM_DEFAUT: Record<SegmentNewsletter, string> = {
  prospects: "Turfiste",
  actifs: "Membre",
  elite: "Membre Elite",
};

export function composerListe(
  contacts: readonly ContactLu[],
  comptes: readonly CompteLu[],
  site: string,
): ListeNewsletter {
  // Un « stop » vaut pour l'adresse, quel que soit l'endroit où il a été noté —
  // y compris sur un compte gratuit ou expiré, qui n'est pas visé lui-même.
  const stop = new Set<string>();
  for (const c of contacts) if (c.unsubscribed_at) stop.add(normaliserAdresse(c.email));
  for (const c of comptes) if (c.email_opted_out) stop.add(normaliserAdresse(c.email));

  const contactPar = new Map<string, ContactLu>();
  for (const c of contacts) {
    const adresse = normaliserAdresse(c.email);
    if (adresse && !contactPar.has(adresse)) contactPar.set(adresse, c);
  }

  const visees = new Map<string, { segment: SegmentNewsletter; prenom: string; jetonCompte: string | null }>();
  for (const c of comptes) {
    const adresse = normaliserAdresse(c.email);
    const segment = segmentCompte(c.statut_abonnement);
    if (!adresse || !segment) continue;
    visees.set(adresse, {
      segment,
      prenom: c.nom_complet?.trim().split(/\s+/)[0] || PRENOM_DEFAUT[segment],
      jetonCompte: c.sms_unsub_token,
    });
  }
  contactPar.forEach((c, adresse) => {
    if (visees.has(adresse)) return;
    visees.set(adresse, { segment: "prospects", prenom: c.prenom?.trim() || PRENOM_DEFAUT.prospects, jetonCompte: null });
  });

  const destinataires: DestinataireNewsletter[] = [];
  let desabonnes = 0;
  visees.forEach((v, adresse) => {
    if (estAdresseTechnique(adresse)) return;
    if (stop.has(adresse)) { desabonnes++; return; }
    const contact = contactPar.get(adresse);
    const jeton = contact ? { contact: contact.id } : v.jetonCompte ? { compte: v.jetonCompte } : null;
    if (!jeton) return;
    destinataires.push({
      email: adresse,
      prenom: v.prenom,
      segment: v.segment,
      lienDesabonnement: lienDesabonnement(site, jeton),
    });
  });
  return { destinataires, desabonnes };
}

export function compterSegments(destinataires: readonly DestinataireNewsletter[]) {
  const nombre = (s: SegmentNewsletter) => destinataires.filter((d) => d.segment === s).length;
  return {
    prospects: nombre("prospects"),
    actifs: nombre("actifs"),
    elite: nombre("elite"),
    tous: destinataires.length,
  };
}

const PAGE = 1000;

/**
 * Lit une table en entier. Supabase coupe une réponse à 1 000 lignes sans le
 * dire : au-delà, des désabonnements manqueraient. On lit donc jusqu'à la page vide.
 */
async function lireTout<T extends { id: string }>(client: SupabaseClient, table: string, colonnes: string): Promise<T[]> {
  const lignes: T[] = [];
  for (;;) {
    let requete = client.from(table).select(colonnes).order("id", { ascending: true }).limit(PAGE);
    if (lignes.length) requete = requete.gt("id", lignes[lignes.length - 1].id);
    const { data, error } = await requete;
    if (error || !data) throw new Error(`Lecture de ${table} impossible : ${error?.message ?? "réponse vide"}`);
    if (data.length === 0) return lignes;
    lignes.push(...(data as unknown as T[]));
  }
}

/** Liste réelle, relue à chaque appel. Lève une erreur si une seule lecture échoue. */
export async function lireListeNewsletter(client: SupabaseClient, site: string): Promise<ListeNewsletter> {
  const [contacts, comptes] = await Promise.all([
    lireTout<ContactLu>(client, "leads", "id, email, prenom, unsubscribed_at"),
    lireTout<CompteLu>(client, "profiles", "id, email, nom_complet, statut_abonnement, email_opted_out, sms_unsub_token"),
  ]);
  return composerListe(contacts, comptes, site);
}
