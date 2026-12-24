/**
 * Les formules de test ouvrent un vrai accès payant pour 1 € ou 1 FCFA : seul
 * l'administrateur peut démarrer leur paiement. Ce test appelle les trois vraies
 * routes, avec une base et des prestataires factices qui notent chaque appel.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const etat = vi.hoisted(() => {
  // Lus au chargement des routes : à fixer avant tout import.
  process.env.CRON_SECRET = "secret-cron-de-test";
  process.env.STRIPE_SECRET_KEY = "sk_test_factice";
  process.env.PAYSTACK_SECRET_KEY = "sk_test_factice";
  process.env.CINETPAY_API_KEY = "factice";
  process.env.CINETPAY_SITE_ID = "factice";
  return {
    session:  null as string | null,
    panne:    false,
    lectures: [] as string[],
    inserts:  [] as string[],
    appels:   [] as string[],
  };
});

const ROLES: Record<string, string> = { admin: "ADMIN", membre: "USER" };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: etat.session ? { id: etat.session } : null } }) },
  }),
  createServiceClient: () => ({
    from: (table: string) => ({
      insert: async () => { etat.inserts.push(table); return { error: null }; },
      select: (colonnes: string) => ({
        eq: (_c: string, id: string) => ({
          single: async () => {
            etat.lectures.push(`${table}.${colonnes}`);
            if (etat.panne && colonnes === "role") return { data: null, error: { message: "panne" } };
            return { data: { role: ROLES[id], nom_complet: "Essai" }, error: null };
          },
        }),
      }),
    }),
  }),
}));

import { PLAN_CONFIG } from "@/types";
import { estFormuleDeTest } from "./formule-test";
import { POST as stripe } from "@/app/api/paiement/stripe/checkout/route";
import { POST as paystack } from "@/app/api/paystack/initier/route";
import { POST as cinetpay } from "@/app/api/paiement/initier/route";

const ROUTES = [["stripe", stripe], ["paystack", paystack], ["cinetpay", cinetpay]] as const;
const TESTS = ["test", "test-paystack"];
const VRAIES = ["starter", "pro", "elite"];

beforeEach(() => {
  Object.assign(etat, { session: null, panne: false, lectures: [], inserts: [], appels: [] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (url: string | URL) => {
    etat.appels.push(new URL(String(url)).host);
    const corps = { id: "cs_1", url: "https://paiement.essai/ok", status: true, code: "201",
      data: { authorization_url: "https://paiement.essai/ok", payment_url: "https://paiement.essai/ok" } };
    return new Response(JSON.stringify(corps), { status: 200, headers: { "content-type": "application/json" } });
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const appeler = async (route: (r: NextRequest) => Promise<Response>, planId: string, userId = "membre", entetes = {}) => {
  const r = await route(new NextRequest("https://www.elite-turf.fr/api", {
    method: "POST", headers: { "content-type": "application/json", ...entetes },
    body: JSON.stringify({ planId, userId, userEmail: "essai@essai.fr" }),
  }));
  return { statut: r.status, corps: await r.json() };
};

describe("formules de test réservées à l'administrateur", () => {
  it("toute formule active moins chère que Starter est reconnue comme formule de test", () => {
    const starter = PLAN_CONFIG.find((p) => p.id === "starter")!;
    for (const plan of PLAN_CONFIG.filter((p) => p.actif)) {
      expect(estFormuleDeTest(plan), plan.id).toBe(plan.prix_eur < starter.prix_eur || plan.prix_fcfa < starter.prix_fcfa);
    }
  });

  for (const [nom, route] of ROUTES) {
    for (const planId of TESTS) {
      it(`${nom}, ${planId} : refusé sans trace à tout autre que l'administrateur`, async () => {
        const inconnue = await appeler(route, "formule-inexistante");
        const essais: [string | null, string, object][] = [
          [null, "membre", {}],
          ["membre", "membre", {}],
          ["membre", "admin", {}], // se fait passer pour l'administrateur dans le corps
          [null, "admin", { authorization: "Bearer mauvais" }],
        ];
        for (const [session, userId, entetes] of essais) {
          etat.session = session;
          expect(await appeler(route, planId, userId, entetes)).toEqual(inconnue);
        }
        etat.session = "admin"; etat.panne = true; // rôle illisible : refus
        expect(await appeler(route, planId)).toEqual(inconnue);
        expect(inconnue.statut).toBe(404);
        expect(etat.inserts).toEqual([]);
        expect(etat.appels).toEqual([]);
      });

      it(`${nom}, ${planId} : permis à l'administrateur connecté`, async () => {
        etat.session = "admin";
        const r = await appeler(route, planId, "admin");
        expect([r.statut, r.corps.paymentUrl]).toEqual([200, "https://paiement.essai/ok"]);
        expect(etat.inserts).toEqual(["transactions"]);
        expect(etat.appels).toHaveLength(1);
      });
    }

    it(`${nom} : une vraie formule reste ouverte à tous, sans lecture du rôle`, async () => {
      for (const planId of VRAIES) {
        expect((await appeler(route, planId)).statut).toBe(200);
      }
      expect(etat.inserts).toHaveLength(3);
      expect(etat.appels).toHaveLength(3);
      expect(etat.lectures).toEqual(Array(3).fill("profiles.nom_complet"));
    });
  }
});
