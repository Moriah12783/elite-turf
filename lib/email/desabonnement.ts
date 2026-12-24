/**
 * Désabonnement des e-mails d'information et d'offres — une seule règle.
 *
 * Une même personne peut exister deux fois : comme contact (`leads`, elle a
 * demandé le guide) et comme compte (`profiles`). Jusqu'au 24/12/2026, chaque
 * table avait son propre « stop » et la newsletter n'en lisait aucun. Le
 * désabonnement vaut donc ici pour l'ADRESSE : il est noté des deux côtés.
 *
 * Les e-mails liés au compte ou à un abonnement payé (paiement, accès, alertes
 * de pronostic) ne sont pas concernés.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

/** Jeton porté par le lien : l'identifiant du contact, ou le jeton du compte. */
export type JetonDesabonnement = { contact: string } | { compte: string };

export type ResultatDesabonnement = "ok" | "inconnu" | "erreur";

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RE_JETON_COMPTE = /^[0-9a-z]{8,64}$/i;

export function normaliserAdresse(email: string | null | undefined): string {
  return (email ?? "").trim().toLowerCase();
}

/** Jeton lu dans l'adresse de la page (`?id=` ou `?t=`), null s'il est mal formé. */
export function lireJeton(params: URLSearchParams): JetonDesabonnement | null {
  const contact = (params.get("id") ?? "").trim();
  if (RE_UUID.test(contact)) return { contact };
  const compte = (params.get("t") ?? "").trim();
  if (RE_JETON_COMPTE.test(compte)) return { compte };
  return null;
}

export function cheminDesabonnement(jeton: JetonDesabonnement): string {
  return "contact" in jeton
    ? `/api/leads/desabonnement?id=${encodeURIComponent(jeton.contact)}`
    : `/api/leads/desabonnement?t=${encodeURIComponent(jeton.compte)}`;
}

/**
 * Lien complet. Toujours avec « www » : l'adresse nue redirige, et le bouton
 * « Se désabonner » des messageries n'accepte pas de redirection (RFC 8058).
 */
export function lienDesabonnement(site: string, jeton: JetonDesabonnement): string {
  const base = site.trim().replace(/\/+$/, "").replace(/^https?:\/\/elite-turf\.fr$/i, "https://www.elite-turf.fr");
  return `${base}${cheminDesabonnement(jeton)}`;
}

/** Aperçus et e-mails d'essai : page « lien invalide », ne désabonne personne. */
export const LIEN_DESABONNEMENT_APERCU = "https://www.elite-turf.fr/api/leads/desabonnement";

/** En-têtes qui font apparaître « Se désabonner » dans Gmail, Yahoo, Apple Mail. */
export function entetesDesabonnement(lien: string): Record<string, string> {
  return {
    "List-Unsubscribe": `<${lien}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

/**
 * Désabonne l'adresse qui porte ce jeton, dans `leads` ET dans `profiles`.
 * Sans danger si on recommence : la date du premier désabonnement est gardée.
 */
export async function desabonner(
  client: SupabaseClient,
  jeton: JetonDesabonnement,
  maintenant: Date = new Date(),
): Promise<ResultatDesabonnement> {
  const { data: ligne, error } = "contact" in jeton
    ? await client.from("leads").select("email").eq("id", jeton.contact).maybeSingle()
    : await client.from("profiles").select("email").eq("sms_unsub_token", jeton.compte).maybeSingle();
  if (error) return "erreur";

  const lue = (ligne as { email: string | null } | null)?.email ?? "";
  if (!normaliserAdresse(lue)) return "inconnu";
  const adresses = Array.from(new Set([lue, normaliserAdresse(lue)]));
  const date = maintenant.toISOString();

  const [contact, compte] = await Promise.all([
    client.from("leads")
      .update({ unsubscribed_at: date })
      .in("email", adresses)
      .is("unsubscribed_at", null),
    client.from("profiles")
      .update({ email_opted_out: true, email_opted_out_at: date })
      .in("email", adresses)
      .eq("email_opted_out", false),
  ]);
  return contact.error || compte.error ? "erreur" : "ok";
}
