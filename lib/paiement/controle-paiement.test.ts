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
  Object.assign(process.env, { STRIPE_SECRET_KEY: "sk_test_x", PAYSTACK_SECRET_KEY: "sk_test_x" });
  return { tables: {} as Record<string, any[]>, panne: "", emails: [] as string[], stripe: 0 };
});

vi.mock("@/lib/supabase/server", () => {
  const client = () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "admin" } } }),
      admin: { getUserById: async () => ({ data: { user: { email: "membre@essai.fr" } } }) },
    },
    from: (table: string) => {
      const filtres: [string, unknown][] = [];
      let action = "select", valeurs: Ligne = {}, une = false;
      const executer = () => {
        if (bd.panne === `${action}:${table}`) return { data: null, error: { message: "panne" } };
        const t = (bd.tables[table] ??= []);
        if (action === "insert") {
          if (table === "webhook_events" && t.some((l) => l.event_id === valeurs.event_id)) return { data: null, error: { code: "23505" } };
          const ligne = { id: `${table}-${t.length + 1}`, ...valeurs };
          t.push(ligne);
          return { data: une ? ligne : [ligne], error: null };
        }
        const vues = t.filter((l) => filtres.every(([c, v]) => l[c] === v));
        if (action === "update") vues.forEach((l) => Object.assign(l, valeurs));
        if (!une) return { data: vues, error: null };
        return vues.length > 1 ? { data: null, error: { code: "PGRST116", message: "plusieurs lignes" } } : { data: vues[0] ?? null, error: null };
      };
      const q: any = {
        select: () => q, limit: () => q, not: () => q,
        single: () => { une = true; return q; }, maybeSingle: () => { une = true; return q; },
        eq: (c: string, v: unknown) => { filtres.push([c, v]); return q; },
        insert: (v: Ligne) => { action = "insert"; valeurs = v; return q; },
        update: (v: Ligne) => { action = "update"; valeurs = v; return q; },
        then: (ok: any, ko: any) => Promise.resolve(executer()).then(ok, ko),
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
    subscriptions = { retrieve: async () => ({ metadata: { user_id: "m1", plan_id: "starter", plan_nom: "Starter", duree_jours: "7" } }) };
  },
}));
const envoi = vi.hoisted(() => async (m: { subject: string; html: string }) => { bd.emails.push(m.html); return true; });
vi.mock("@/lib/email", () => ({ sendEmail: envoi, sendEmailDetailed: async (m: any) => ({ ok: await envoi(m) }) }));
vi.mock("@/lib/abonnements/confirmation", () => ({ envoyerConfirmationAbonnement: async () => ({ ok: true }) }));
vi.mock("@/lib/plans/resolve", () => ({ resolvePlanUuid: async () => "uuid-formule" }));

import { PLAN_CONFIG } from "@/types";
import { ecartMontantPaystack, encaisseMaisRefuse, transactionDejaTraitee } from "./controle-paiement";
import { activateSubscriptionFromPaystack } from "@/lib/paystack/activate";
import { activateRenewalFromInvoice, activateSubscriptionFromStripeSession } from "@/lib/stripe/activate";
import { POST as webhookPaystack } from "@/app/api/paystack/webhook/route";
import { POST as initierPaystack } from "@/app/api/paystack/initier/route";
import { POST as checkoutStripe } from "@/app/api/paiement/stripe/checkout/route";
import { POST as valider } from "@/app/api/admin/paiements/valider/route";
import { POST as relancer } from "@/app/api/admin/paiements/relance/route";

const T0 = new Date("2026-12-24T12:00:00Z");
const jours = (n: number) => new Date(T0.getTime() + n * 86400e3).toISOString();
const profil = () => bd.tables.profiles[0];
const ligne = () => bd.tables.transactions[0];
const plan = (id: string) => PLAN_CONFIG.find((p) => p.id === id)!;
const requete = (corps: BodyInit, headers = {}) => new NextRequest("http://localhost/x", { method: "POST", body: corps, headers });
const paystack = vi.fn();

const demander = (id: string, statut = "EN_ATTENTE", prix = plan(id).prix_fcfa) => {
  bd.tables.transactions = [{ id: "t1", reference_operateur: "ET-PS-1", user_id: "m1", methode: "ORANGE_MONEY", statut, montant_fcfa: prix,
    metadata: { plan_id: id, plan_nom: plan(id).nom, provider: "paystack" } }];
};
const paiement = (amount: number, currency = "XOF", status = "success") =>
  ({ reference: "ET-PS-1", status, amount, currency, channel: "mobile_money", gateway_response: "Approved" });

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  Object.assign(bd, { panne: "", emails: [], stripe: 0, tables: {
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

  it("encaissé mais refusé : seulement un échec que Paystack dit réussi", () => {
    expect(encaisseMaisRefuse({ statut: "ECHEC", metadata: { paystack_status: "success" } })).toBe(true);
    expect(encaisseMaisRefuse({ statut: "ECHEC", metadata: { paystack_status: "abandoned" } })).toBe(false);
    expect(encaisseMaisRefuse({ statut: "ECHEC", metadata: null })).toBe(false);
    expect(encaisseMaisRefuse({ statut: "SUCCES", metadata: { paystack_status: "success" } })).toBe(false);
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
      demander(id);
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
    for (const panne of ["update:profiles", "update:transactions"]) {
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
    bd.tables.transactions = [{ id: "t1", reference_operateur: "ET-STRIPE-1", user_id: "m1", statut, montant_fcfa: 42637, devise: "EUR", methode: "STRIPE" }];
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
    for (const panne of ["select:transactions", "update:profiles", "update:transactions"]) {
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
