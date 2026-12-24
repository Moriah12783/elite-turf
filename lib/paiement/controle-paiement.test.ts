/**
 * Un accès payant ne s'ouvre que pour un paiement du bon montant, et une seule
 * fois. Activations et routes sont les vraies ; la base est une doublure en
 * mémoire, Stripe et Paystack sont factices et aucun e-mail ne part.
 */
import { createHmac } from "crypto";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import type Stripe from "stripe";

type Ligne = Record<string, any>;
const bd = vi.hoisted(() => {
  Object.assign(process.env, { STRIPE_SECRET_KEY: "sk_test_x", PAYSTACK_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "x" });
  delete process.env.CRON_SECRET; // robots appelés sans clé
  return { tables: {} as Record<string, any[]>, panne: "", emails: [] as string[], stripe: 0, arrets: [] as string[], refusArret: false, abo: {} as Record<string, string>,
    echeance: null as string | null, illisible: false, avant: null as ((etape: string) => unknown) | null };
});

vi.mock("@/lib/supabase/server", () => {
  const client = () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "admin" } } }),
      admin: { getUserById: async () => ({ data: { user: { email: "membre@essai.fr" } } }) },
    },
    // Même contrat que supabase/migrations/20261224_appliquer_acces.sql.
    rpc: async (nom: string, p: Ligne) => {
      await bd.avant?.(`rpc:${nom}`);
      if (bd.panne === `rpc:${nom}`) return { data: null, error: { message: "panne" } };
      const profil = bd.tables.profiles.find((l) => l.id === p.p_membre), tx = bd.tables.transactions.find((l) => l.id === p.p_transaction);
      if (profil.statut_abonnement !== p.p_statut_lu || profil.date_expiration_abonnement !== p.p_expiration_lue || tx.metadata?.acces) return { data: false, error: null };
      const { debut, fin, statut } = p.p_acces;
      tx.metadata = { ...tx.metadata, acces: p.p_acces };
      if (fin) Object.assign(profil, { statut_abonnement: statut, date_debut_abonnement: debut, date_expiration_abonnement: fin, plan_id: p.p_formule ?? profil.plan_id });
      return { data: true, error: null };
    },
    from: (table: string) => {
      const filtres: ((l: Ligne) => boolean)[] = [];
      let action = "select", valeurs: Ligne = {}, une = false;
      const executer = () => {
        if (bd.panne === `${action}:${table}`) return { data: null, error: { message: "panne" } };
        const t = (bd.tables[table] ??= []);
        if (action === "insert" || action === "upsert") {
          const deja = valeurs.id && t.find((l) => l.id === valeurs.id);
          if (deja && action === "insert") return { data: null, error: { code: "23505", message: "doublon" } };
          if (deja) { Object.assign(deja, valeurs); return { data: [deja], error: null }; }
          if (table === "webhook_events" && t.some((l) => l.event_id === valeurs.event_id)) return { data: null, error: { code: "23505" } };
          const ligne = { id: `${table}-${t.length + 1}`, created_at: new Date().toISOString(), ...valeurs };
          t.push(ligne);
          return { data: une ? ligne : [ligne], error: null };
        }
        const vues = t.filter((l) => filtres.every((f) => f(l)));
        if (table === "abonnements") vues.forEach((l) => { // jointures plan_id(nom) et user_id(…)
          l.plan = l.plans = { nom: l.plan_id }; l.profiles = bd.tables.profiles.find((p) => p.id === l.user_id);
        });
        if (action === "update") vues.forEach((l) => Object.assign(l, valeurs));
        if (!une) return { data: vues, error: null };
        return vues.length > 1 ? { data: null, error: { code: "PGRST116", message: "plusieurs lignes" } } : { data: vues[0] ?? null, error: null };
      };
      const q: any = {
        select: () => q, limit: () => q,
        in: (c: string, v: unknown[]) => { filtres.push((l) => v.includes(l[c])); return q; },
        // Postgres compare au jour près quand la colonne est une date sans heure.
        gte: (c: string, v: string) => { filtres.push((l) => l[c] >= v.slice(0, l[c].length)); return q; },
        lte: (c: string, v: string) => { filtres.push((l) => l[c] <= v.slice(0, l[c].length)); return q; },
        lt: (c: string, v: string) => { filtres.push((l) => l[c] != null && l[c] < v.slice(0, l[c].length)); return q; },
        not: (c: string) => { filtres.push((l) => l[c] != null); return q; }, // seul usage : « is null »
        neq: (c: string, v: unknown) => { filtres.push((l) => l[c] !== v); return q; },
        upsert: (v: Ligne) => { action = "upsert"; valeurs = v; return q; },
        single: () => { une = true; return q; }, maybeSingle: () => { une = true; return q; },
        eq: (c: string, v: unknown) => { filtres.push((l) => l[c] === v); return q; },
        insert: (v: Ligne) => { action = "insert"; valeurs = v; return q; },
        update: (v: Ligne) => { action = "update"; valeurs = v; return q; },
        then: (ok: any, ko: any) => Promise.resolve(bd.avant?.(`${action}:${table}`)).then(() => structuredClone(executer())).then(ok, ko), // copies : comme une vraie base
      };
      return q;
    },
  });
  return { createServiceClient: client, createClient: async () => client() };
});
vi.mock("stripe", () => ({
  default: class {
    static createFetchHttpClient() {}
    checkout = { sessions: { create: async () => { bd.stripe++; return { id: "cs_1", url: "https://paiement.essai" }; } } };
    webhooks = { constructEventAsync: async (corps: string) => JSON.parse(corps) };
    subscriptions = {
      retrieve: async (id: string) => bd.illisible ? Promise.reject(new Error("panne")) : ({
        status: bd.arrets.includes(id) ? "canceled" : "active", metadata: bd.abo, customer: "cus_1",
        items: { data: bd.echeance ? [{ current_period_end: Date.parse(bd.echeance) / 1000 }] : [] },
      }),
      cancel: async (id: string) => { if (bd.refusArret) throw new Error("refus"); bd.arrets.push(id); },
    };
  },
}));
const envoi = vi.hoisted(() => async (m: { subject: string; html: string }) => { bd.emails.push(m.html); return true; });
vi.mock("@/lib/email", () => ({
  sendEmail: envoi, sendEmailDetailed: async (m: any) => ({ ok: await envoi(m) }),
  sendEmailBatch: async (l: any[]) => { for (const m of l) await envoi(m); return { sent: l.length, failed: 0, details: [] }; },
}));
vi.mock("@/lib/abonnements/confirmation", () => ({ envoyerConfirmationAbonnement: async () => ({ ok: true }) }));
vi.mock("@/lib/plans/resolve", () => ({
  resolvePlanUuid: async ({ nom }: { nom: string }) => (bd.panne === "plans" ? null : PLAN_NOM_TO_PLANS_NOM[nom] ?? null),
}));

import { PLAN_CONFIG } from "@/types";
import { PLAN_NOM_TO_PLANS_NOM } from "@/lib/plans/noms";
import { ecartMontantPaystack, encaisseMaisRefuse, transactionDejaTraitee } from "./controle-paiement";
import { activateSubscriptionFromPaystack } from "@/lib/paystack/activate";
import { activateRenewalFromInvoice, activateSubscriptionFromStripeSession } from "@/lib/stripe/activate";
import { POST as webhookPaystack } from "@/app/api/paystack/webhook/route";
import { POST as webhookStripe } from "@/app/api/paiement/stripe/webhook/route";
import { POST as initierPaystack } from "@/app/api/paystack/initier/route";
import { POST as checkoutStripe } from "@/app/api/paiement/stripe/checkout/route";
import { POST as valider } from "@/app/api/admin/paiements/valider/route";
import { POST as relancer } from "@/app/api/admin/paiements/relance/route";
import { POST as annuler } from "@/app/api/abonnement/annuler-renouvellement/route";
import { GET as expirer } from "@/app/api/cron/expire-abonnements/route";
import { GET as rappeler } from "@/app/api/cron/rappel-expiration/route";

const T0 = new Date("2026-12-24T12:00:00Z");
const jours = (n: number) => new Date(T0.getTime() + n * 86400e3).toISOString();
const profil = () => bd.tables.profiles[0];
const ligne = () => bd.tables.transactions[0];
const plan = (id: string) => PLAN_CONFIG.find((p) => p.id === id)!;
const requete = (corps: BodyInit, headers = {}) => new NextRequest("http://localhost/x", { method: "POST", body: corps, headers });
const paystack = vi.fn();

const demander = (id: string, statut = "EN_ATTENTE", prix = plan(id).prix_fcfa) => {
  bd.tables.transactions = [{ id: "t1", reference_operateur: "ET-PS-1", user_id: "m1", methode: "ORANGE_MONEY", statut, montant_fcfa: prix, created_at: new Date().toISOString(),
    metadata: { plan_id: id, plan_nom: plan(id).nom, provider: "paystack" } }];
};
const paiement = (amount: number, currency = "XOF", status = "success") =>
  ({ reference: "ET-PS-1", status, amount, currency, channel: "mobile_money", gateway_response: "Approved" });

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  Object.assign(bd, { panne: "", emails: [], stripe: 0, arrets: [], refusArret: false, echeance: null, illisible: false, avant: null,
    abo: { user_id: "m1", plan_id: "starter", plan_nom: "Starter", duree_jours: "7" }, tables: {
    profiles: [
      { id: "m1", email: "membre@essai.fr", nom_complet: "Awa", statut_abonnement: "GRATUIT", date_expiration_abonnement: null },
      { id: "admin", role: "ADMIN" },
    ],
    transactions: [], abonnements: [], email_sent_log: [], webhook_events: [],
  } });
  vi.stubGlobal("fetch", paystack.mockReset());
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("règles", () => {
  it("réglée ou remboursée : déjà traitée ; en attente, échouée ou absente : non", () => {
    expect(["SUCCES", "REMBOURSE", "EN_ATTENTE", "ECHEC", null, undefined].map(transactionDejaTraitee))
      .toEqual([true, true, false, false, false, false]);
  });

  it("Paystack : la somme doit couvrir le prix, en XOF", () => {
    expect(ecartMontantPaystack({ amount: 100, currency: "XOF" }, 1)).toBeNull(); // paiement réel du 13/06/2026
    expect(ecartMontantPaystack({ amount: 4263700, currency: "XOF" }, 42637)).toBeNull();
    expect(ecartMontantPaystack({ amount: 4350000, currency: "xof" }, 42637)).toBeNull(); // frais ajoutés au client
    expect(ecartMontantPaystack({ amount: 4263699, currency: "XOF" }, 42637)).toContain("attendu : 42637 XOF");
    expect(ecartMontantPaystack({ amount: 42637, currency: "XOF" }, 42637)).toContain("Montant reçu : 426.37 XOF");
    expect(ecartMontantPaystack({ amount: 4263700, currency: "NGN" }, 42637)).toContain("NGN");
    for (const p of [{}, { amount: null, currency: "XOF" }, { amount: 4263700 }, { amount: NaN, currency: "XOF" }]) {
      expect(ecartMontantPaystack(p, 42637), JSON.stringify(p)).toContain("Accès non ouvert");
    }
    expect(ecartMontantPaystack({ amount: 100, currency: "XOF" }, 0)).not.toBeNull();
  });

  it("encaissé mais refusé : échec que Paystack dit réussi, ou renouvellement en attente", () => {
    expect(encaisseMaisRefuse({ statut: "ECHEC", metadata: { paystack_status: "success" } })).toBe(true);
    expect(encaisseMaisRefuse({ statut: "ECHEC", metadata: { paystack_status: "abandoned" } })).toBe(false);
    expect(encaisseMaisRefuse({ statut: "ECHEC", metadata: null })).toBe(false);
    expect(encaisseMaisRefuse({ statut: "SUCCES", metadata: { paystack_status: "success" } })).toBe(false);
    expect(encaisseMaisRefuse({ statut: "EN_ATTENTE", metadata: { renouvellement: true } })).toBe(true);
    expect(encaisseMaisRefuse({ statut: "EN_ATTENTE", metadata: null })).toBe(false);
  });
});

describe("Paystack", () => {
  const payer = (...p: Parameters<typeof paiement>) => activateSubscriptionFromPaystack(paiement(...p));

  it("Elite payé 1 FCFA, ou dans une autre devise : refusé, avec la raison pour l'administration", async () => {
    for (const statut of ["EN_ATTENTE", "ECHEC"]) for (const [montant, devise] of [[100, "XOF"], [13643899, "XOF"], [13643900, "NGN"]] as const) {
      demander("elite", statut);
      expect((await payer(montant, devise)).ok).toBe(false);
      expect(profil()).toMatchObject({ statut_abonnement: "GRATUIT", date_expiration_abonnement: null });
      expect(ligne().statut).toBe("ECHEC");
      expect(ligne().metadata).toMatchObject({ plan_id: "elite", paystack_status: "success" });
      expect(ligne().metadata.echec_raison).toContain("attendu : 136439 XOF");
    }
    expect([bd.tables.abonnements.length, bd.emails.length]).toEqual([0, 0]);
  });

  it("chaque formule payée à son prix s'ouvre, une seule fois", async () => {
    for (const [id, statut, duree] of [["starter", "STARTER", 7], ["pro", "PRO", 30], ["elite", "ELITE", 30]] as const) {
      demander(id); profil().statut_abonnement = "GRATUIT";
      expect(await payer(plan(id).prix_fcfa * 100)).toMatchObject({ ok: true, alreadyActivated: false });
      expect(profil()).toMatchObject({ statut_abonnement: statut, date_expiration_abonnement: jours(duree) });
      expect(ligne().statut).toBe("SUCCES");
      vi.setSystemTime(new Date(jours(3)));
      expect(await payer(plan(id).prix_fcfa * 100)).toMatchObject({ ok: true, alreadyActivated: true });
      expect(profil().date_expiration_abonnement).toBe(jours(duree));
      vi.setSystemTime(T0);
    }
    expect(bd.emails.length).toBe(3);
  });

  it("le prix comparé est celui de la demande, pas le tarif du jour", async () => {
    demander("starter", "EN_ATTENTE", 30000);
    expect((await payer(3000000)).ok).toBe(true);
    demander("starter", "EN_ATTENTE", 50000);
    expect((await payer(4263700)).ok).toBe(false);
  });

  it("remboursé : ne rouvre rien et reste remboursé", async () => {
    demander("starter", "REMBOURSE");
    expect(await payer(4263700)).toMatchObject({ ok: true, alreadyActivated: true });
    expect([profil().statut_abonnement, ligne().statut, bd.emails.length]).toEqual(["GRATUIT", "REMBOURSE", 0]);
  });

  it("base en panne : pas « réglé » sans accès, ni e-mail ; le passage suivant répare", async () => {
    for (const panne of ["rpc:appliquer_acces", "update:transactions"]) {
      demander("starter"); bd.panne = panne;
      expect((await payer(4263700)).ok, panne).toBe(false);
      expect([ligne().statut, bd.emails.length], panne).toEqual(["EN_ATTENTE", 0]);
      bd.panne = "";
      expect((await payer(4263700)).ok, panne).toBe(true);
      expect([profil().statut_abonnement, ligne().statut], panne).toEqual(["STARTER", "SUCCES"]);
      bd.emails = [];
    }
  });

  it("webhook : un envoi non signé ne fait pas ignorer le vrai paiement", async () => {
    demander("starter");
    const corps = JSON.stringify({ event: "charge.success", data: paiement(4263700) });
    const signature = createHmac("sha512", "sk_test_x").update(corps).digest("hex");
    expect((await webhookPaystack(requete(corps))).status).toBe(401);
    expect((await webhookPaystack(requete(corps, { "x-paystack-signature": "0".repeat(128) }))).status).toBe(401);
    expect(profil().statut_abonnement).toBe("GRATUIT");
    expect((await webhookPaystack(requete(corps, { "x-paystack-signature": signature }))).status).toBe(200);
    expect(profil().statut_abonnement).toBe("STARTER");
    expect(await (await webhookPaystack(requete(corps, { "x-paystack-signature": signature }))).json()).toMatchObject({ idempotent: true });
  });
});

describe("Stripe", () => {
  const session = (plus: object = {}) => ({
    id: "cs_1", mode: "payment", payment_status: "paid", amount_total: 6500,
    customer_email: "membre@essai.fr", payment_intent: "pi_1", subscription: null, customer: null,
    metadata: { transaction_id: "ET-STRIPE-1", plan_id: "starter", plan_nom: "Starter", user_id: "m1", duree_jours: "7" },
    ...plus,
  }) as unknown as Stripe.Checkout.Session;
  const enregistrer = (statut = "EN_ATTENTE") => {
    bd.tables.transactions = [{ id: "t1", reference_operateur: "ET-STRIPE-1", user_id: "m1", statut, montant_fcfa: 42637, devise: "EUR", methode: "STRIPE", created_at: new Date().toISOString() }];
  };
  const activer = (plus?: object) => activateSubscriptionFromStripeSession(session(plus));

  it("cas normal : 7 jours à partir de l'activation, une seule fois", async () => {
    enregistrer();
    vi.setSystemTime(new Date(jours(2))); // webhook reçu en retard : la durée reste entière
    expect(await activer()).toEqual({ ok: true, alreadyActivated: false });
    expect(profil()).toMatchObject({ statut_abonnement: "STARTER", date_expiration_abonnement: jours(9) });
    expect(ligne()).toMatchObject({ statut: "SUCCES", montant_fcfa: 42637, metadata: { stripe_session: "cs_1", stripe_payment_intent: "pi_1" } });
    vi.setSystemTime(new Date(jours(30)));
    expect(await activer()).toEqual({ ok: true, alreadyActivated: true });
    expect(profil().date_expiration_abonnement).toBe(jours(9));
    expect(bd.emails.length).toBe(1);
  });

  it("remboursé : ne rouvre rien et reste remboursé", async () => {
    enregistrer("REMBOURSE");
    expect(await activer()).toEqual({ ok: true, alreadyActivated: true });
    expect([profil().statut_abonnement, ligne().statut]).toEqual(["GRATUIT", "REMBOURSE"]);
  });

  it("non payé, ou paiement inconnu en base : refusé, et la session est citée", async () => {
    enregistrer();
    for (const payment_status of ["unpaid", "no_payment_required"]) expect((await activer({ payment_status })).ok).toBe(false);
    bd.tables.transactions = [];
    const { transaction_id: _, ...sansRef } = session().metadata!;
    for (const plus of [{}, { metadata: sansRef }]) {
      expect(await activer(plus)).toMatchObject({ ok: false, reason: expect.stringContaining("cs_1") });
    }
    expect([profil().statut_abonnement, bd.emails.length]).toEqual(["GRATUIT", 0]);
  });

  it("base en panne : refus sans e-mail pour que Stripe renvoie le webhook, puis un seul accès", async () => {
    for (const panne of ["select:transactions", "rpc:appliquer_acces", "update:transactions"]) {
      enregistrer(); bd.panne = panne; bd.emails = [];
      expect((await activer()).ok, panne).toBe(false);
      expect([ligne().statut, bd.emails.length], panne).toEqual(["EN_ATTENTE", 0]);
      bd.panne = "";
      expect(await activer(), panne).toEqual({ ok: true, alreadyActivated: false });
      expect(await activer(), panne).toEqual({ ok: true, alreadyActivated: true });
      expect(bd.emails.length, panne).toBe(1);
    }
  });

  it("renouvellement : une facture ne prolonge qu'une fois, même remboursée ou après une panne", async () => {
    const renouveler = () => activateRenewalFromInvoice({ id: "in_1", subscription: "sub_1", amount_paid: 6500, customer_email: "membre@essai.fr" } as never);
    bd.panne = "select:transactions";
    expect((await renouveler()).ok).toBe(false);
    expect(profil().statut_abonnement).toBe("GRATUIT");
    bd.panne = "insert:transactions";
    expect((await renouveler()).ok).toBe(false);
    expect(bd.emails.length).toBe(0);
    bd.panne = "";
    expect(await renouveler()).toEqual({ ok: true, alreadyActivated: false });
    expect(profil().date_expiration_abonnement).toBe(jours(7));
    for (const statut of ["SUCCES", "REMBOURSE"]) {
      ligne().statut = statut; vi.setSystemTime(new Date(jours(5)));
      expect(await renouveler()).toEqual({ ok: true, alreadyActivated: true });
    }
    expect([profil().date_expiration_abonnement, bd.tables.transactions.length, bd.emails.length]).toEqual([jours(7), 1, 1]);
  });
});

describe("avant de payer", () => {
  it("paiement impossible à enregistrer : la page de paiement ne s'ouvre pas", async () => {
    const corps = JSON.stringify({ planId: "starter", userId: "m1", userEmail: "membre@essai.fr" });
    paystack.mockImplementation(async () => Response.json({ status: true, data: { authorization_url: "https://paiement.essai" } }));
    for (const route of [checkoutStripe, initierPaystack]) {
      bd.panne = "insert:transactions";
      const refus = await route(requete(corps));
      expect([refus.status, (await refus.json()).error]).toEqual([500, "Paiement indisponible pour le moment. Réessayez."]);
      expect([bd.stripe, paystack.mock.calls.length]).toEqual([0, 0]);
      bd.panne = "";
      expect(await (await route(requete(corps))).json()).toMatchObject({ paymentUrl: "https://paiement.essai" });
      Object.assign(bd, { stripe: 0 }); paystack.mockClear();
    }
    expect(bd.tables.transactions.map((t) => [t.statut, t.montant_fcfa])).toEqual([["EN_ATTENTE", 42637], ["EN_ATTENTE", 42637]]);
  });

  it("Paystack refuse la demande : la transaction ne reste pas « en attente »", async () => {
    paystack.mockResolvedValueOnce(Response.json({ status: false, message: "Invalid Email Address Passed" }));
    expect((await initierPaystack(requete(JSON.stringify({ planId: "starter", userId: "m1", userEmail: "x" })))).status).toBe(502);
    expect(ligne()).toMatchObject({ statut: "ECHEC", metadata: { plan_id: "starter", echec_raison: "Invalid Email Address Passed" } });
  });
});

describe("administration", () => {
  const cliquer = async (route: typeof valider) => {
    const f = new FormData(); f.set("id", "t1");
    return new URL((await route(requete(f))).headers.get("location")!).searchParams;
  };

  it("« Valider » un paiement Paystack : seulement si Paystack confirme la somme", async () => {
    const reponses = [null, paiement(100), paiement(13643900, "NGN"), paiement(13643900, "XOF", "abandoned")];
    for (const p of reponses) {
      demander("elite");
      paystack.mockResolvedValueOnce(p ? Response.json({ status: true, data: p }) : new Response("{}", { status: 400 }));
      expect((await cliquer(valider)).get("error")).toBe("paystack_non_confirme");
      expect([ligne().statut, profil().statut_abonnement]).toEqual(["EN_ATTENTE", "GRATUIT"]);
    }
    paystack.mockResolvedValueOnce(Response.json({ status: true, data: paiement(13643900) }));
    bd.tables.abonnements = [];
    expect((await cliquer(valider)).get("success")).toBe("ELITE");
    expect([ligne().statut, profil().statut_abonnement]).toEqual(["SUCCES", "ELITE"]);
  });

  it("« Valider » un autre paiement mobile : comme avant, sans interroger Paystack", async () => {
    demander("starter"); ligne().reference_operateur = "ET-A88892";
    expect((await cliquer(valider)).get("success")).toBe("STARTER");
    expect(paystack).not.toHaveBeenCalled();
  });

  it("« Relancer » : jamais « aucun montant débité » pour une somme encaissée", async () => {
    demander("elite"); await activateSubscriptionFromPaystack(paiement(100));
    expect((await cliquer(relancer)).get("error")).toBe("somme_encaissee");
    expect(bd.emails).toEqual([]);
    demander("elite", "ECHEC"); // payé après coup, sans que la base l'ait su
    paystack.mockResolvedValueOnce(Response.json({ status: true, data: paiement(13643900) }));
    expect((await cliquer(relancer)).get("error")).toBe("somme_encaissee");
    paystack.mockResolvedValueOnce(Response.json({ status: true, data: paiement(13643900, "XOF", "abandoned") }));
    expect((await cliquer(relancer)).get("relance")).toBe("ok");
    expect(bd.emails[0]).toContain("aucun montant");
  });
});

describe("réabonnement", () => {
  const abos = () => bd.tables.abonnements.map((a) => [a.statut, a.date_fin, a.auto_renouvellement]);
  const membre = (statut: string, fin: string | null) => Object.assign(profil(), { statut_abonnement: statut, date_expiration_abonnement: fin });
  const enregistre = (ref: string) => {
    if (bd.tables.transactions.some((t) => t.id === ref)) return;
    bd.tables.transactions.push({ id: ref, reference_operateur: ref, user_id: "m1", statut: "EN_ATTENTE", montant_fcfa: 1, methode: "STRIPE", created_at: new Date().toISOString() });
  };
  /** Achat par carte de `id` ; `sub` = avec renouvellement automatique. */
  const carte = (id: string, ref: string, sub: string | null = null) => {
    enregistre(ref);
    return activateSubscriptionFromStripeSession({
      id: `cs_${ref}`, mode: sub ? "subscription" : "payment", payment_status: "paid", amount_total: plan(id).prix_eur * 100,
      customer_email: "membre@essai.fr", payment_intent: null, subscription: sub, customer: sub && "cus_1",
      metadata: { transaction_id: ref, plan_id: id, plan_nom: plan(id).nom, user_id: "m1", duree_jours: String(plan(id).duree_jours) },
    } as unknown as Stripe.Checkout.Session);
  };
  const prelever = (facture: string, id = "pro", sub = "sub_1") => {
    bd.abo = { user_id: "m1", plan_id: id, plan_nom: plan(id).nom, duree_jours: String(plan(id).duree_jours) };
    return activateRenewalFromInvoice({ id: facture, subscription: sub, amount_paid: plan(id).prix_eur * 100, customer_email: "membre@essai.fr" } as never);
  };
  const essai = (route: typeof checkoutStripe, planId: string) => route(requete(JSON.stringify({ planId, userId: "m1", userEmail: "membre@essai.fr" })));

  it("les jours restants s'ajoutent, par carte comme par Paystack", async () => {
    membre("ELITE", jours(5));
    expect(await carte("elite", "a")).toEqual({ ok: true, alreadyActivated: false });
    expect(profil()).toMatchObject({ statut_abonnement: "ELITE", date_expiration_abonnement: jours(35), plan_id: "elite" });
    expect(bd.emails[0]).toContain("28 janvier 2027");
    demander("elite");
    await activateSubscriptionFromPaystack(paiement(13643900));
    expect(profil().date_expiration_abonnement).toBe(jours(65));
    expect(abos()).toEqual([["EXPIRE", "2027-01-28", false], ["ACTIF", "2027-02-27", false]]);
  });

  it("accès expiré : la période repart d'aujourd'hui", async () => {
    membre("PRO", jours(-1));
    await carte("starter", "a");
    expect(profil()).toMatchObject({ statut_abonnement: "STARTER", date_expiration_abonnement: jours(7) });
  });

  it("webhook et page de succès ensemble : une seule période, un seul e-mail", async () => {
    membre("PRO", jours(5));
    const r = await Promise.all([carte("pro", "a"), carte("pro", "a"), carte("pro", "a")]);
    expect(r.every((x) => x.ok)).toBe(true);
    expect([profil().date_expiration_abonnement, bd.tables.abonnements.length, bd.emails.length]).toEqual([jours(35), 1, 1]);
    demander("pro"); bd.emails = [];
    await Promise.all([1, 2].map(() => activateSubscriptionFromPaystack(paiement(9970500))));
    expect([profil().date_expiration_abonnement, bd.emails.length]).toEqual([jours(65), 1]);
  });

  it("panne à n'importe quelle étape, puis nouvel essai : une seule période", async () => {
    membre("PRO", jours(5));
    for (const panne of ["select:abonnements", "select:profiles", "rpc:appliquer_acces", "update:abonnements", "upsert:abonnements", "update:transactions"]) {
      bd.panne = panne;
      expect((await carte("pro", "a", "sub_1")).ok, panne).toBe(false);
      expect([ligne().statut, bd.emails.length], panne).toEqual(["EN_ATTENTE", 0]);
      vi.setSystemTime(Date.now() + 3600e3);
    }
    bd.panne = "";
    for (const lecture of [1, 2]) { // une seule des deux lectures de `abonnements` en panne
      let n = 0;
      bd.avant = (etape) => { bd.panne = etape === "select:abonnements" && ++n === lecture ? etape : ""; };
      expect((await carte("pro", "a", "sub_1")).ok, `lecture ${lecture}`).toBe(false);
    }
    Object.assign(bd, { avant: null, panne: "" });
    expect(await carte("pro", "a", "sub_1")).toEqual({ ok: true, alreadyActivated: false });
    expect([profil().date_expiration_abonnement, abos(), bd.emails.length]).toEqual([jours(35 + 3 / 24), [["ACTIF", "2027-01-28", true]], 1]);
    expect(bd.arrets).toEqual([]);
  });

  it("sans renouvellement, la ligne d'abonnement en panne ne bloque pas l'accès payé", async () => {
    bd.panne = "upsert:abonnements";
    expect((await carte("pro", "a")).ok).toBe(true);
    expect([profil().statut_abonnement, ligne().statut]).toEqual(["PRO", "SUCCES"]);
  });

  const plusTard = (heures = 1) => vi.setSystemTime(Date.now() + heures * 3600e3);

  it("panne, autre achat, puis reprise du premier : tous les jours payés comptent, au niveau le plus haut", async () => {
    const cas: [string, string, string | null, string, string, number][] = [
      ["GRATUIT", "pro", null, "pro", "PRO", 60],
      ["GRATUIT", "pro", "sub_1", "elite", "ELITE", 60 + 3 / 24],
      ["PRO", "pro", null, "elite", "ELITE", 65],
    ];
    for (const [depart, premier, sub, second, statut, duree] of cas) for (const panne of ["rpc:appliquer_acces", "upsert:abonnements", "update:transactions"]) {
      vi.setSystemTime(T0); Object.assign(bd.tables, { transactions: [], abonnements: [] }); bd.arrets = [];
      membre(depart, depart === "PRO" ? jours(5) : null);
      bd.panne = panne;
      await carte(premier, "a", sub); // sans renouvellement, la ligne en panne ne bloque pas : déjà réglé
      bd.panne = ""; plusTard();
      await carte(second, "b");
      plusTard();
      expect((await carte(premier, "a", sub)).ok).toBe(true);
      const fin = profil().date_expiration_abonnement, nom = `${depart} ${premier}+${second} ${panne}`;
      // Reparti de zéro 1 h plus tard si le premier paiement n'avait rien ouvert.
      expect([jours(duree), jours(duree + 1 / 24)], nom).toContain(fin);
      expect([profil().statut_abonnement, profil().plan_id], nom).toEqual([statut, second]);
      expect([...new Set(bd.arrets)], nom).toEqual(sub ? ["sub_1"] : []);
      expect(abos().filter(([x]) => x === "ACTIF"), nom).toEqual([["ACTIF", fin.slice(0, 10), false]]);
      expect(bd.tables.transactions.map((t) => t.statut), nom).toEqual(["SUCCES", "SUCCES"]);
      if (panne === "update:transactions") expect(bd.emails.at(-1), nom).toContain("Ces jours s'ajoutent à votre accès en cours");
    }
  });

  it("deux paiements différents au même moment : les deux périodes comptent", async () => {
    membre("PRO", jours(5)); demander("pro");
    await Promise.all([activateSubscriptionFromPaystack(paiement(9970500)), carte("pro", "b"), carte("pro", "c")]);
    expect(profil().date_expiration_abonnement).toBe(jours(95));
  });

  it("paiement traité en retard : le renouvellement choisi depuis continue, sauf s'il est d'un niveau inférieur", async () => {
    demander("starter"); plusTard();
    await carte("pro", "b", "sub_2"); plusTard();
    await activateSubscriptionFromPaystack(paiement(4263700));
    expect(profil()).toMatchObject({ statut_abonnement: "PRO", plan_id: "pro", date_expiration_abonnement: jours(37 + 4 / 24) });
    expect([bd.arrets, abos()]).toEqual([[], [["ACTIF", "2027-01-30", true]]]);
    expect(bd.emails[1]).toContain("Votre pack actuel continue de se renouveler automatiquement");
    demander("elite"); ligne().created_at = jours(0); // page Elite ouverte avant l'achat du Pro, payée après
    await activateSubscriptionFromPaystack(paiement(13643900));
    expect([bd.arrets, profil().plan_id]).toEqual([["sub_2"], "elite"]);
    expect(abos()).toEqual([["EXPIRE", "2027-01-30", false], ["ACTIF", "2027-03-01", false]]);
  });

  it("formule illisible en base : l'ancienne ligne ne coupera pas l'accès payé", async () => {
    membre("PRO", jours(5));
    bd.tables.abonnements = [{ id: "x", user_id: "m1", statut: "ACTIF", date_fin: "2026-12-29", auto_renouvellement: false }];
    bd.panne = "plans";
    expect((await carte("pro", "a")).ok).toBe(true);
    expect([profil().date_expiration_abonnement, abos()]).toEqual([jours(35), [["EXPIRE", "2026-12-29", false]]]);
  });

  it("annulé par le membre avant la reprise : pas réactivé, et l'e-mail ne l'annonce pas", async () => {
    bd.panne = "update:transactions";
    await carte("pro", "a", "sub_1");
    bd.panne = ""; bd.arrets = ["sub_1"]; bd.tables.abonnements[0].auto_renouvellement = false;
    expect((await carte("pro", "a", "sub_1")).ok).toBe(true);
    expect(abos()).toEqual([["ACTIF", "2027-01-23", false]]);
    await prelever("in_1");
    for (const mail of bd.emails) expect(mail).toContain("se renouvelle manuellement");
    expect(bd.emails.length).toBe(2);
  });

  it("accès devenu permanent : laissé tel quel, et le renouvellement inutile s'arrête", async () => {
    membre("ELITE", null);
    expect((await carte("pro", "a", "sub_1")).ok).toBe(true);
    await prelever("in_1", "pro", "sub_2");
    expect(profil()).toMatchObject({ statut_abonnement: "ELITE", date_expiration_abonnement: null });
    expect([bd.arrets, abos()]).toEqual([["sub_1", "sub_2"], []]);
    for (const mail of bd.emails) expect(mail).toContain("Votre accès n'a pas de date de fin");
    bd.refusArret = true;
    expect((await carte("pro", "b", "sub_3")).ok).toBe(false);
  });

  it("fin d'abonnement annoncée par Stripe : si la base est en panne, Stripe la renverra", async () => {
    bd.tables.abonnements = [{ id: "x", user_id: "m1", statut: "EXPIRE", auto_renouvellement: true, stripe_subscription_id: "sub_1" }];
    const annoncer = () => webhookStripe(requete(JSON.stringify({ type: "customer.subscription.deleted", data: { object: { id: "sub_1" } } })));
    bd.panne = "update:abonnements";
    expect((await annoncer()).status).toBe(500);
    bd.panne = "";
    expect([(await annoncer()).status, abos()[0][2]]).toEqual([200, false]);
  });

  it("un paiement ne fait pas baisser un accès supérieur, et un accès à vie le reste", async () => {
    membre("ELITE", jours(10));
    await carte("pro", "a");
    expect(profil()).toMatchObject({ statut_abonnement: "ELITE", date_expiration_abonnement: jours(40) });
    membre("ELITE", null);
    expect(await carte("starter", "b")).toEqual({ ok: true, alreadyActivated: false });
    expect(profil()).toMatchObject({ statut_abonnement: "ELITE", date_expiration_abonnement: null });
    expect(bd.tables.transactions.map((t) => t.statut)).toEqual(["SUCCES", "SUCCES"]);
  });

  it("renouvellement automatique : accès continu, e-mails exacts, une facture = une période", async () => {
    await carte("pro", "a", "sub_1");
    expect(profil().date_expiration_abonnement).toBe(jours(30 + 3 / 24));
    expect(bd.emails[0]).toContain("se renouvelle automatiquement : 152,00 € tous les 30 jours, prochain prélèvement le 23 janvier 2027");
    expect(bd.emails[0]).not.toContain("manuellement");
    vi.setSystemTime(new Date(jours(30 + 1 / 24))); // prélevé environ 1 h après l'échéance
    bd.echeance = "2027-02-01T09:00:00Z";
    bd.panne = "insert:transactions";
    expect((await prelever("in_1")).ok).toBe(false);
    for (const panne of ["rpc:appliquer_acces", "update:abonnements", "update:transactions"]) {
      bd.panne = panne;
      expect((await prelever("in_1")).ok, panne).toBe(false);
    }
    bd.panne = "";
    expect(await prelever("in_1")).toEqual({ ok: true, alreadyActivated: false });
    expect(await prelever("in_1")).toEqual({ ok: true, alreadyActivated: true });
    expect(profil()).toMatchObject({ statut_abonnement: "PRO", date_expiration_abonnement: jours(60 + 3 / 24) });
    expect(abos()).toEqual([["ACTIF", "2027-02-22", true]]);
    expect(bd.emails.length).toBe(2);
    expect(bd.emails[1]).toContain("prochain prélèvement le 1 février 2027");
  });

  it("achat activé en retard : l'e-mail annonce la date de prélèvement de Stripe", async () => {
    bd.panne = "update:transactions"; bd.echeance = jours(30);
    await carte("pro", "a", "sub_1");
    bd.panne = ""; plusTard(48);
    await carte("pro", "a", "sub_1");
    expect(bd.emails).toHaveLength(1);
    expect(bd.emails[0]).toContain("prochain prélèvement le 23 janvier 2027");
  });

  const nuit = async (jour: string) => { vi.setSystemTime(new Date(`${jour}T01:00:00Z`)); return expirer(requete("") as never); };

  it("panne, passage du robot de 01h, puis reprise : la période payée n'est pas coupée", async () => {
    const depart = () => {
      Object.assign(bd.tables, { transactions: [], abonnements: [{ id: "x", user_id: "m1", statut: "ACTIF", date_fin: "2026-12-24", created_at: jours(-30), auto_renouvellement: false }] });
      vi.setSystemTime(T0); membre("PRO", jours(0.1));
    };
    const achats: [string, () => Promise<{ ok: boolean }>][] = [
      ["achat", () => carte("pro", "a")],
      ["prélèvement", () => { bd.tables.abonnements[0].stripe_subscription_id = "sub_1"; return prelever("in_1"); }],
    ];
    for (const [nom, payer] of achats) {
      depart(); bd.panne = "update:abonnements";
      expect((await payer()).ok, nom).toBe(false);
      bd.panne = "";
      expect(await (await nuit("2026-12-25")).json(), nom).toMatchObject({ abonnementsExpires: 1, profilesMisAJour: 0 });
      expect((await payer()).ok, nom).toBe(true);
      expect(profil(), nom).toMatchObject({ statut_abonnement: "PRO", date_expiration_abonnement: jours(30.1) });
      expect(abos().at(-1), nom).toEqual(["ACTIF", "2027-01-23", false]);
    }
  });

  it("renouvellement arrêté chez Stripe avant que l'achat soit enregistré : pas annoncé actif, et rachat possible", async () => {
    bd.panne = "rpc:appliquer_acces";
    expect((await carte("pro", "a", "sub_1")).ok).toBe(false);
    bd.panne = ""; bd.arrets = ["sub_1"]; bd.illisible = true;
    expect((await carte("pro", "a", "sub_1")).ok).toBe(false); // Stripe renverra l'achat
    bd.illisible = false;
    expect((await carte("pro", "a", "sub_1")).ok).toBe(true);
    expect([abos(), profil().date_expiration_abonnement]).toEqual([[["ACTIF", "2027-01-23", false]], jours(30 + 3 / 24)]);
    expect(bd.emails[0]).toContain("se renouvelle manuellement");
    expect((await essai(checkoutStripe, "pro")).status).toBe(200);
  });

  it("rappel avant expiration : seulement si l'accès s'arrête vraiment à cette date", async () => {
    const cas: [string, string, string | null, boolean, number][] = [
      ["finit ce jour-là", "PRO", jours(3), false, 1],
      ["finit à minuit", "PRO", "2026-12-28T00:00:00Z", false, 1],
      ["prolongé par un autre paiement", "ELITE", jours(33), false, 0],
      ["sans date de fin", "ELITE", null, false, 0],
      ["renouvelé par carte", "PRO", jours(3), true, 0],
    ];
    for (const [nom, statut, fin, auto, attendu] of cas) {
      membre(statut, fin); bd.emails = [];
      bd.tables.abonnements = [{ id: "x", user_id: "m1", plan_id: "Performance", statut: "ACTIF", date_fin: "2026-12-27", auto_renouvellement: auto }];
      await rappeler(requete("") as never);
      expect(bd.emails.length, nom).toBe(attendu);
    }
  });

  it("robot de 01h : coupe à la date du profil, jamais un accès sans date de fin, et signale une panne", async () => {
    const m = (id: string, statut: string, fin: string | null) => ({ id, statut_abonnement: statut, date_expiration_abonnement: fin });
    bd.tables.profiles = [m("fini", "PRO", jours(0.5)), m("en cours", "ELITE", jours(0.6)), m("à vie", "ELITE", null), m("gratuit", "GRATUIT", jours(-9))];
    bd.tables.abonnements = [
      { id: "x", user_id: "fini", statut: "ACTIF", date_fin: "2026-12-24" }, { id: "y", user_id: "en cours", statut: "ACTIF", date_fin: "2026-12-25" },
      { id: "z", user_id: "à vie", statut: "ACTIF", date_fin: "2026-12-24" }, { id: "ancienne", user_id: "fini", statut: "EXPIRE", date_fin: "2026-11-24" },
    ];
    for (const panne of ["update:abonnements", "update:profiles"]) {
      bd.panne = panne;
      expect((await nuit("2026-12-24")).status, panne).toBe(500);
    }
    bd.panne = "";
    expect(await (await nuit("2026-12-25")).json()).toMatchObject({ success: true, abonnementsExpires: 2, profilesMisAJour: 1 });
    expect(bd.tables.profiles.map((p) => p.statut_abonnement)).toEqual(["EXPIRE", "ELITE", "ELITE", "GRATUIT"]);
    expect(bd.tables.profiles.map((p) => p.date_expiration_abonnement)).toEqual([null, jours(0.6), null, jours(-9)]);
    expect(bd.tables.abonnements.map((a) => a.statut)).toEqual(["EXPIRE", "ACTIF", "EXPIRE", "EXPIRE"]);
  });

  it("deux achats qui se croisent, à n'importe quelle étape : aucun jour perdu, le dernier renouvellement choisi continue", async () => {
    // b (Pro) acheté avant c (Elite, renouvelé) ; l'un double l'autre à l'étape k.
    for (const [lent, rapide] of [["b", "c"], ["c", "b"]]) for (const subB of [null, "sub_b"]) {
      let etapes = 0;
      for (let k = 0; ; k++, etapes++) {
        const nom = `${lent} doublé à l'étape ${k}, ${subB}`;
        vi.setSystemTime(T0); Object.assign(bd.tables, { transactions: [], abonnements: [] }); Object.assign(bd, { arrets: [], emails: [] });
        membre("PRO", jours(5)); enregistre("b"); plusTard(); enregistre("c"); plusTard();
        const payer = (ref: string) => (ref === "b" ? carte("pro", "b", subB) : carte("elite", "c", "sub_c"));
        let n = k, croise = false;
        bd.avant = async () => { if (n-- === 0) { bd.avant = null; croise = true; expect((await payer(rapide)).ok, nom).toBe(true); } };
        expect((await payer(lent)).ok, nom).toBe(true);
        bd.avant = null;
        if (!croise) break;
        const fin = jours(65 + (subB ? 6 : 3) / 24);
        expect(profil(), nom).toMatchObject({ statut_abonnement: "ELITE", date_expiration_abonnement: fin, plan_id: "elite" });
        expect(bd.arrets, nom).not.toContain("sub_c");
        expect(bd.tables.abonnements.find((a) => a.stripe_subscription_id === "sub_c"), nom).toMatchObject({ statut: "ACTIF", auto_renouvellement: true });
        // Au pire, un renouvellement resté en route s'arrête à son prélèvement suivant, qui ajoute ses jours.
        if (subB && !bd.arrets.includes("sub_b")) { await prelever("in_b", "pro", "sub_b"); expect(bd.arrets, nom).toEqual(["sub_b"]); }
        await nuit("2027-01-29");
        expect(profil().statut_abonnement, nom).toBe("ELITE");
      }
      expect(etapes).toBeGreaterThan(7);
    }
  });

  it("deux achats traités en retard, dans l'ordre : le second est bien le plus récent", async () => {
    enregistre("b"); plusTard(); enregistre("c"); plusTard();
    await carte("pro", "b"); await carte("pro", "c", "sub_c");
    expect([bd.arrets, abos()]).toEqual([[], [["EXPIRE", "2027-01-23", false], ["ACTIF", "2027-02-22", true]]]);
  });

  it("renouvellement sans ligne d'abonnement : elle est recréée, donc annulable", async () => {
    bd.panne = "upsert:abonnements";
    expect((await carte("pro", "a", "sub_1")).ok).toBe(false);
    vi.setSystemTime(new Date(jours(30)));
    expect((await prelever("in_1")).ok).toBe(false); // Stripe renverra la facture
    bd.panne = "";
    expect((await prelever("in_1")).ok).toBe(true);
    expect(profil().date_expiration_abonnement).toBe(jours(60 + 3 / 24));
    expect(bd.tables.abonnements).toMatchObject([{ user_id: "m1", plan_id: "Performance", statut: "ACTIF", date_fin: "2027-02-22", auto_renouvellement: true, stripe_subscription_id: "sub_1", stripe_customer_id: "cus_1" }]);
    expect(bd.emails).toHaveLength(1);
    expect((await carte("pro", "a", "sub_1")).ok).toBe(true); // premier achat enfin repris : même renouvellement
    expect([bd.arrets, profil().date_expiration_abonnement]).toEqual([[], jours(60 + 3 / 24)]);
    bd.tables.abonnements = []; bd.arrets = ["sub_1"]; // déjà annulé chez Stripe : pas de ligne à recréer
    expect((await prelever("in_2")).ok).toBe(true);
    expect(bd.tables.abonnements).toEqual([]);
  });

  it("la même facture livrée deux fois en même temps ne compte qu'une fois", async () => {
    await carte("pro", "a", "sub_1");
    await Promise.all([prelever("in_1"), prelever("in_1")]);
    await prelever("in_1");
    expect([profil().date_expiration_abonnement, bd.tables.transactions.length]).toEqual([jours(60 + 3 / 24), 2]);
  });

  it("carte refusée puis acceptée après l'expiration : l'accès revient et reste annulable", async () => {
    await carte("pro", "a", "sub_1");
    membre("EXPIRE", null); bd.tables.abonnements[0].statut = "EXPIRE"; // cron de 01h
    vi.setSystemTime(new Date(jours(33)));
    await prelever("in_1");
    expect(profil()).toMatchObject({ statut_abonnement: "PRO", date_expiration_abonnement: jours(63) });
    expect(abos()).toEqual([["ACTIF", "2027-02-25", true]]);
    expect((await annuler()).status).toBe(404); // le compte connecté (admin) n'a rien à annuler
    expect(bd.arrets).toEqual([]);
  });

  it("passage à Elite : l'ancien renouvellement est arrêté", async () => {
    await carte("pro", "a", "sub_1");
    await carte("elite", "b", "sub_2");
    expect(bd.arrets).toEqual(["sub_1"]);
    expect(profil()).toMatchObject({ statut_abonnement: "ELITE", date_expiration_abonnement: jours(60 + 6 / 24) });
    expect(abos()).toEqual([["EXPIRE", "2027-01-23", false], ["ACTIF", "2027-02-22", true]]);
    demander("elite");
    await activateSubscriptionFromPaystack(paiement(13643900));
    expect(bd.arrets).toEqual(["sub_1", "sub_2"]);
  });

  it("arrêt impossible sur le moment : l'ancien prélèvement ajoute ses jours sans toucher à Elite, puis s'arrête", async () => {
    await carte("pro", "a", "sub_1");
    bd.refusArret = true;
    await carte("elite", "b");
    expect(abos()).toEqual([["EXPIRE", "2027-01-23", true], ["ACTIF", "2027-02-22", false]]);
    bd.refusArret = false;
    await prelever("in_1");
    expect(bd.arrets).toEqual(["sub_1"]);
    expect(profil()).toMatchObject({ statut_abonnement: "ELITE", date_expiration_abonnement: jours(90 + 3 / 24), plan_id: "elite" });
    expect(abos()).toEqual([["EXPIRE", "2027-01-23", false], ["ACTIF", "2027-03-24", false]]);
    expect(bd.emails[2]).toContain("Ces jours s'ajoutent à votre accès en cours. Vous recevrez un rappel");
    expect(bd.emails[2]).toContain("Plan Elite — Accès Elite");
  });

  it("annulation par le membre : possible même expiré, et une panne de Stripe est dite", async () => {
    bd.tables.abonnements = [
      { id: "x", user_id: "admin", statut: "EXPIRE", auto_renouvellement: true, stripe_subscription_id: "sub_1" },
      { id: "y", user_id: "m1", statut: "ACTIF", auto_renouvellement: true, stripe_subscription_id: "sub_autre" },
    ];
    bd.refusArret = true;
    expect((await annuler()).status).toBe(500);
    expect(bd.tables.abonnements[0].auto_renouvellement).toBe(true);
    bd.refusArret = false;
    expect((await annuler()).status).toBe(200);
    expect([bd.arrets, bd.tables.abonnements.map((a) => a.auto_renouvellement)]).toEqual([["sub_1"], [false, true]]);
    bd.tables.abonnements[0].auto_renouvellement = true; bd.refusArret = true; // déjà arrêté chez Stripe
    expect((await annuler()).status).toBe(200);
    bd.panne = "select:abonnements";
    expect((await annuler()).status).toBe(500);
  });

  it("avant de payer : refus clair, sans page de paiement ni ligne en attente", async () => {
    const cas: [string, string | null, boolean, string, number, RegExp?][] = [
      ["ELITE", jours(10), false, "pro", 409, /accès Elite est actif jusqu'au 3 janvier 2027.*Pack Pro ensuite/],
      ["ELITE", jours(10), true, "pro", 409, /Pack Elite se renouvelle automatiquement. Annulez d'abord.*Pack Pro après le 3 janvier 2027/],
      ["ELITE", jours(10), false, "elite", 200],
      ["PRO", jours(10), true, "pro", 409, /se renouvelle déjà automatiquement/],
      ["PRO", jours(10), true, "elite", 200],
      ["PRO", jours(-1), false, "starter", 200],
      ["ELITE", null, false, "elite", 409, /pas de date de fin/],
      ["GRATUIT", null, false, "starter", 200],
    ];
    paystack.mockImplementation(async () => Response.json({ status: true, data: { authorization_url: "https://paiement.essai" } }));
    for (const route of [checkoutStripe, initierPaystack]) for (const [statut, fin, auto, id, attendu, texte] of cas) {
      membre(statut, fin); bd.tables.transactions = [];
      bd.tables.abonnements = [{ id: "x", user_id: "m1", statut: "ACTIF", auto_renouvellement: auto, stripe_subscription_id: "sub_1" }];
      const r = await essai(route, id);
      expect([r.status, bd.tables.transactions.length], `${statut} → ${id}`).toEqual([attendu, attendu === 200 ? 1 : 0]);
      if (texte) expect((await r.json()).error).toMatch(texte);
    }
    for (const panne of ["select:profiles", "select:abonnements"]) {
      bd.panne = panne;
      expect(await (await essai(checkoutStripe, "starter")).json(), panne).toEqual({ error: "Paiement indisponible pour le moment. Réessayez." });
    }
  });

  it("« Valider » reprend la période d'une activation interrompue, et refuse si la carte se renouvelle", async () => {
    const formulaire = () => { const f = new FormData(); f.set("id", "t1"); return f; };
    const cliquer = async () => {
      paystack.mockResolvedValueOnce(Response.json({ status: true, data: paiement(9970500) }));
      return new URL((await valider(requete(formulaire()))).headers.get("location")!).searchParams;
    };
    // Déjà compté : l'accès ne bouge plus, même prolongé ou devenu permanent depuis.
    for (const [statut, fin] of [["PRO", jours(35)], ["ELITE", jours(65)], ["ELITE", null]] as const) {
      demander("pro"); ligne().metadata.acces = { debut: jours(0), fin: jours(35), statut: "PRO" }; membre(statut, fin);
      expect((await cliquer()).get("success")).toBe(statut);
      expect(profil()).toMatchObject({ statut_abonnement: statut, date_expiration_abonnement: fin });
      expect(ligne().statut).toBe("SUCCES");
    }
    demander("pro"); // compte permanent, paiement jamais compté
    expect((await cliquer()).get("error")).toBe("acces_permanent");
    demander("starter"); membre("PRO", jours(5));
    paystack.mockReset().mockResolvedValueOnce(Response.json({ status: true, data: paiement(4263700) }));
    expect((await valider(requete(formulaire()))).headers.get("location")).toContain("retrogradation");
    for (const panne of ["rpc:appliquer_acces", "update:transactions"]) {
      demander("pro"); membre("PRO", jours(5)); bd.panne = panne;
      expect((await cliquer()).get("error"), panne).toMatch(/^erreur_/);
      expect(ligne().statut).toBe("EN_ATTENTE");
      bd.panne = "";
      expect((await cliquer()).get("success"), panne).toBe("PRO");
      expect(profil().date_expiration_abonnement, panne).toBe(jours(35));
    }
    demander("pro");
    bd.tables.abonnements = [{ id: "x", user_id: "m1", statut: "EXPIRE", auto_renouvellement: true, stripe_subscription_id: "sub_1" }];
    expect((await cliquer()).get("error")).toBe("renouvellement_carte");
  });
});
