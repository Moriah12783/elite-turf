import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  composerListe, compterSegments, lireListeNewsletter,
  type CompteLu, type ContactLu,
} from "./destinataires-newsletter";
import { templateNewsletter } from "./templates/newsletter";
import { templateNewsletterLancement } from "./templates/newsletter-lancement";

const SITE = "https://www.elite-turf.fr";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const contact = (n: number, email: string, plus: Partial<ContactLu> = {}): ContactLu =>
  ({ id: uuid(n), email, prenom: "Awa", unsubscribed_at: null, ...plus });
const compte = (n: number, email: string, plus: Partial<CompteLu> = {}): CompteLu =>
  ({ id: uuid(n), email, nom_complet: "Koffi Test", statut_abonnement: "GRATUIT", email_opted_out: false, sms_unsub_token: `jeton${n}abcdef`, ...plus });
const adresses = (l: { destinataires: { email: string }[] }) => l.destinataires.map((d) => d.email).sort();

describe("qui reçoit la newsletter", () => {
  it("écarte un contact désabonné", () => {
    const l = composerListe([contact(1, "a@x.fr", { unsubscribed_at: "2026-08-01" }), contact(2, "b@x.fr")], [], SITE);
    expect(adresses(l)).toEqual(["b@x.fr"]);
    expect(l.desabonnes).toBe(1);
  });

  // Les 16 cas réels du 24/12/2026 : « stop » noté sur le compte, pas sur le contact.
  it("écarte un contact dont le COMPTE (gratuit, expiré) est désabonné, casse ignorée", () => {
    const l = composerListe(
      [contact(1, "a@x.fr"), contact(2, " B@X.fr ")],
      [compte(1, "A@x.fr", { email_opted_out: true }), compte(2, "b@x.fr", { email_opted_out: true, statut_abonnement: "EXPIRE" })],
      SITE,
    );
    expect(l).toEqual({ destinataires: [], desabonnes: 2 });
  });

  it("écarte un abonné payant désabonné, comme compte ou comme contact", () => {
    const l = composerListe(
      [contact(1, "a@x.fr", { unsubscribed_at: "2026-08-01" })],
      [compte(1, "a@x.fr", { statut_abonnement: "ELITE" }), compte(2, "b@x.fr", { statut_abonnement: "PRO", email_opted_out: true })],
      SITE,
    );
    expect(l).toEqual({ destinataires: [], desabonnes: 2 });
  });

  it("envoie un seul e-mail à un abonné qui est aussi contact, avec la version de son abonnement", () => {
    const l = composerListe([contact(1, "a@x.fr")], [compte(1, "a@x.fr", { statut_abonnement: "ELITE" })], SITE);
    expect(l.destinataires).toHaveLength(1);
    expect(l.destinataires[0]).toMatchObject({ segment: "elite", prenom: "Koffi" });
  });

  it("ne vise pas un compte gratuit qui n'a jamais laissé son adresse comme contact", () => {
    expect(composerListe([], [compte(1, "a@x.fr")], SITE)).toEqual({ destinataires: [], desabonnes: 0 });
  });

  it("n'écrit pas aux adresses techniques et ne les compte pas comme désabonnées", () => {
    const l = composerListe([], [compte(1, "jean.koffi@elite-turf.fr", { statut_abonnement: "ELITE", email_opted_out: true })], SITE);
    expect(l).toEqual({ destinataires: [], desabonnes: 0 });
  });

  it("donne à chacun son lien personnel ; sans lien possible, pas d'envoi", () => {
    const l = composerListe(
      [contact(1, "a@x.fr")],
      [compte(2, "b@x.fr", { statut_abonnement: "PRO" }), compte(3, "c@x.fr", { statut_abonnement: "PRO", sms_unsub_token: null })],
      SITE,
    );
    expect(Object.fromEntries(l.destinataires.map((d) => [d.email, d.lienDesabonnement]))).toEqual({
      "a@x.fr": `${SITE}/api/leads/desabonnement?id=${uuid(1)}`,
      "b@x.fr": `${SITE}/api/leads/desabonnement?t=jeton2abcdef`,
    });
  });

  it("compte chaque adresse une fois : tous = somme des segments", () => {
    const l = composerListe(
      [contact(1, "a@x.fr"), contact(2, "b@x.fr")],
      [compte(1, "a@x.fr", { statut_abonnement: "ELITE" }), compte(3, "c@x.fr", { statut_abonnement: "STARTER" })],
      SITE,
    );
    expect(compterSegments(l.destinataires)).toEqual({ prospects: 1, actifs: 1, elite: 1, tous: 3 });
  });
});

/** Fausse base : pages triées par id, coupées à `plafond` lignes comme le vrai serveur. */
function fausseBase(tables: Record<string, { id: string }[]>, plafond = 1000, panne?: { table: string; page: number }) {
  const pages: Record<string, number> = {};
  return {
    from: (table: string) => {
      let apres = ""; let limite = Infinity;
      const requete = {
        select: () => requete,
        order: () => requete,
        limit: (n: number) => { limite = n; return requete; },
        gt: (_c: string, id: string) => { apres = id; return requete; },
        then: (suite: (r: unknown) => unknown) => {
          pages[table] = (pages[table] ?? 0) + 1;
          if (panne?.table === table && panne.page === pages[table]) return Promise.resolve({ data: null, error: { message: "panne" } }).then(suite);
          const data = [...tables[table]].sort((a, b) => (a.id < b.id ? -1 : 1)).filter((l) => l.id > apres).slice(0, Math.min(limite, plafond));
          return Promise.resolve({ data, error: null }).then(suite);
        },
      };
      return requete;
    },
  } as unknown as SupabaseClient;
}

describe("lecture de la liste", () => {
  const contacts = Array.from({ length: 2300 }, (_, i) => contact(i + 1, `c${i + 1}@x.fr`));

  it.each([1000, 400])("lit au-delà de la coupure du serveur (%i lignes) : le dernier désabonné est vu", async (plafond) => {
    const comptes = Array.from({ length: 1500 }, (_, i) => compte(i + 1, `c${i + 1}@x.fr`, { email_opted_out: i === 1499 }));
    const l = await lireListeNewsletter(fausseBase({ leads: contacts, profiles: comptes }, plafond), SITE);
    expect(l.destinataires).toHaveLength(2299);
    expect(l.destinataires.some((d) => d.email === "c1500@x.fr")).toBe(false);
  });

  it.each([["leads", 1], ["leads", 2], ["profiles", 1], ["profiles", 2]])("panne de %s à la page %i → erreur, jamais une liste partielle", async (table, page) => {
    const base = fausseBase({ leads: contacts, profiles: [compte(1, "z@x.fr")] }, 1000, { table, page });
    await expect(lireListeNewsletter(base, SITE)).rejects.toThrow("panne");
  });
});

describe("le lien « Se désabonner » des deux newsletters", () => {
  const lien = `${SITE}/api/leads/desabonnement?id=${uuid(7)}`;
  const modeles = {
    "L'Œil de l'Élite": templateNewsletter({ prenom: "Awa", segment: "prospects", editoTexte: "e", secretTitre: "s", secretTexte: "t", bilanTexte: "b", lienDesabonnement: lien }).html,
    lancement: templateNewsletterLancement({ prenom: "Awa", reductionPct: 30, dateExpiration: "x", lienDesabonnement: lien }).html,
  };
  it.each(Object.entries(modeles))("%s : mène au vrai désabonnement et porte l'adresse postale", (_nom, html) => {
    const cible = html.match(/<a href="([^"]+)"[^>]*>\s*Se désabonner/)?.[1];
    expect(cible).toBe(lien);
    expect(html).toContain("30 N Gould St");
  });
});

describe("aucun envoi de newsletter ne contourne la règle", () => {
  const routes: string[] = [];
  const parcourir = (dossier: string) => {
    for (const nom of readdirSync(dossier)) {
      const chemin = join(dossier, nom);
      if (statSync(chemin).isDirectory()) parcourir(chemin);
      else if (nom === "route.ts") routes.push(chemin);
    }
  };
  parcourir(join(process.cwd(), "app"));

  it("toute route qui envoie une newsletter à une liste passe par lireListeNewsletter", () => {
    const envois = routes
      .map((chemin) => ({ chemin, code: readFileSync(chemin, "utf8") }))
      // L'envoi d'essai (une seule adresse, donnée à la main) n'a pas de liste.
      .filter(({ chemin, code }) => /templateNewsletter(Lancement)?\(/.test(code) && /sendEmail/.test(code) && !chemin.includes("email-test"));
    expect(envois).toHaveLength(2);
    for (const { chemin, code } of envois) {
      expect(code, chemin).toContain("lireListeNewsletter(");
      expect(code, chemin).toContain("headers: entetesDesabonnement(");
      expect(code, chemin).not.toMatch(/from\("leads"\)/);
    }
  });
});
