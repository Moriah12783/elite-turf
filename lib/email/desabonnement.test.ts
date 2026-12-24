import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  LIEN_DESABONNEMENT_APERCU, desabonner, entetesDesabonnement, lienDesabonnement, lireAdressesDesabonnees, lireJeton,
} from "./desabonnement";

const ID = "0f6d1c1e-1111-4222-8333-abcdefabcdef";
const JETON = "a1b2c3d4e5f60718";
type Ligne = Record<string, unknown>;

/** Fausse base en mémoire : select/update avec eq, in, is, not(…, "is", …). */
function fausseBase(tables: Record<string, Ligne[]>, panne?: string) {
  return {
    from: (table: string) => {
      const filtres: ((l: Ligne) => boolean)[] = []; let modif: Ligne | null = null;
      const lignes = () => tables[table].filter((l) => filtres.every((f) => f(l)));
      const requete = {
        select: () => requete,
        update: (v: Ligne) => { modif = v; return requete; },
        eq: (c: string, v: unknown) => { filtres.push((l) => l[c] === v); return requete; },
        is: (c: string, v: unknown) => { filtres.push((l) => l[c] === v); return requete; },
        in: (c: string, v: unknown[]) => { filtres.push((l) => v.includes(l[c])); return requete; },
        not: (c: string, _op: string, v: unknown) => { filtres.push((l) => l[c] !== v); return requete; },
        maybeSingle: () => Promise.resolve(panne === `lire ${table}` ? { data: null, error: { message: "x" } } : { data: lignes()[0] ?? null, error: null }),
        then: (suite: (r: unknown) => unknown) => {
          if (!modif) return Promise.resolve(panne === `lire ${table}` ? { data: null, error: { message: "x" } } : { data: lignes(), error: null }).then(suite);
          if (panne === `écrire ${table}`) return Promise.resolve({ error: { message: "x" } }).then(suite);
          for (const l of lignes()) Object.assign(l, modif);
          return Promise.resolve({ error: null }).then(suite);
        },
      };
      return requete;
    },
  } as unknown as SupabaseClient;
}
const base = () => ({
  leads: [{ id: ID, email: "a@x.fr", unsubscribed_at: null }, { id: "autre", email: "b@x.fr", unsubscribed_at: null }] as Ligne[],
  profiles: [
    { sms_unsub_token: JETON, email: "a@x.fr", email_opted_out: false, sms_opted_out: false },
    { sms_unsub_token: "zzzzzzzzzzzz", email: "b@x.fr", email_opted_out: false, sms_opted_out: false },
  ] as Ligne[],
});

describe("désabonner une adresse", () => {
  it.each([["contact", { contact: ID }], ["compte", { compte: JETON }]])("par le lien du %s : noté des deux côtés, et pour cette adresse seulement", async (_n, jeton) => {
    const t = base();
    expect(await desabonner(fausseBase(t), jeton, new Date("2026-12-24T17:00:00Z"))).toBe("ok");
    expect(t.leads[0].unsubscribed_at).toBe("2026-12-24T17:00:00.000Z");
    expect(t.profiles[0]).toMatchObject({ email_opted_out: true, email_opted_out_at: "2026-12-24T17:00:00.000Z", sms_opted_out: false });
    expect(t.leads[1].unsubscribed_at).toBeNull();
    expect(t.profiles[1].email_opted_out).toBe(false);
  });

  it("recommencer garde la première date", async () => {
    const t = base();
    await desabonner(fausseBase(t), { contact: ID }, new Date("2026-01-01T00:00:00Z"));
    expect(await desabonner(fausseBase(t), { contact: ID }, new Date("2026-02-01T00:00:00Z"))).toBe("ok");
    expect(t.leads[0].unsubscribed_at).toBe("2026-01-01T00:00:00.000Z");
  });

  it("jeton inconnu → on ne prétend pas avoir désabonné", async () => {
    expect(await desabonner(fausseBase(base()), { compte: "inconnu12345" })).toBe("inconnu");
  });

  it.each(["lire leads", "écrire leads", "écrire profiles"])("panne (%s) → erreur, pas de fausse confirmation", async (panne) => {
    expect(await desabonner(fausseBase(base(), panne), { contact: ID })).toBe("erreur");
  });
});

describe("adresses désabonnées, pour les envois automatiques", () => {
  const tables = () => ({
    leads: [{ email: "a@x.fr", unsubscribed_at: "2026-08-01" }, { email: "b@x.fr", unsubscribed_at: null }, { email: "hors@x.fr", unsubscribed_at: "2026-08-01" }] as Ligne[],
    profiles: [{ email: "a@x.fr", email_opted_out: false }, { email: "b@x.fr", email_opted_out: true }, { email: "c@x.fr", email_opted_out: false }] as Ligne[],
  });
  it("un « stop » noté d'un seul côté suffit", async () => {
    expect(await lireAdressesDesabonnees(fausseBase(tables()), ["A@x.fr ", "b@x.fr", "c@x.fr", null])).toEqual(new Set(["a@x.fr", "b@x.fr"]));
  });
  it("adresse piégée ou géante : écartée sans être envoyée à la base, les autres restent vérifiées", async () => {
    const piegees = ['x@x.fr") or ("1"="1', "a,b@x.fr", "a\\b@x.fr", `${"a".repeat(20000)}@x.fr`];
    const demandees: unknown[] = [];
    const t = tables();
    const vraie = fausseBase(t) as unknown as { from: (table: string) => { in: (c: string, v: unknown[]) => unknown } };
    const espion = { from: (table: string) => { const q = vraie.from(table); const dans = q.in; q.in = (c, v) => { demandees.push(...v); return dans(c, v); }; return q; } } as unknown as SupabaseClient;
    expect(await lireAdressesDesabonnees(espion, [...piegees, "b@x.fr", "c@x.fr", "o'neil+turf@x.fr"])).toEqual(new Set([...piegees, "b@x.fr"]));
    expect(new Set(demandees)).toEqual(new Set(["b@x.fr", "c@x.fr", "o'neil+turf@x.fr"]));
  });
  it("lit toutes les adresses, au-delà d'un lot", async () => {
    const t = { leads: [] as Ligne[], profiles: Array.from({ length: 250 }, (_, i) => ({ email: `p${i}@x.fr`, email_opted_out: true })) as Ligne[] };
    expect((await lireAdressesDesabonnees(fausseBase(t), t.profiles.map((p) => p.email as string))).size).toBe(250);
  });
  it.each(["lire leads", "lire profiles"])("panne (%s) → erreur, donc aucun envoi", async (panne) => {
    await expect(lireAdressesDesabonnees(fausseBase(tables(), panne), ["a@x.fr"])).rejects.toThrow("impossible");
  });
  it.each(["welcome-emails", "lead-sequence"])("le robot %s écarte les désabonnés avant d'envoyer", (robot) => {
    const code = readFileSync(join(process.cwd(), "app/api/cron", robot, "route.ts"), "utf8");
    expect(code.indexOf("await lireAdressesDesabonnees(")).toBeGreaterThan(0);
    expect(code.indexOf("desabonnes.has(")).toBeGreaterThan(code.indexOf("await lireAdressesDesabonnees("));
    expect(code.indexOf("desabonnes.has(")).toBeLessThan(code.indexOf("await sendEmailDetailed("));
  });
});

describe("lien et en-têtes", () => {
  it("aller-retour : le lien écrit est relu tel quel", () => {
    for (const jeton of [{ contact: ID }, { compte: JETON }]) {
      expect(lireJeton(new URL(lienDesabonnement("https://www.elite-turf.fr/", jeton)).searchParams)).toEqual(jeton);
    }
  });
  it("jamais l'adresse sans www, qui redirige", () => {
    expect(lienDesabonnement(" https://elite-turf.fr ", { contact: ID })).toBe(`https://www.elite-turf.fr/api/leads/desabonnement?id=${ID}`);
  });
  it.each(["", "id=", "id=1", `id=${ID}"><script>`, "t=<b>", "t=court"])("jeton mal formé refusé : %s", (q) => {
    expect(lireJeton(new URLSearchParams(q))).toBeNull();
  });
  it("le lien d'aperçu ne désabonne personne", () => {
    expect(lireJeton(new URL(LIEN_DESABONNEMENT_APERCU).searchParams)).toBeNull();
  });
  it("en-têtes du bouton « Se désabonner » de Gmail", () => {
    expect(entetesDesabonnement("https://x.fr/d?id=1")).toEqual({
      "List-Unsubscribe": "<https://x.fr/d?id=1>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });
});
