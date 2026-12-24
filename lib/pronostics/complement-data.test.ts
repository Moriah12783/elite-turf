import { describe, it, expect, vi, afterEach } from "vitest";
import { complementPerime, effacerComplement, idsLisibles, lireComplements, lireNonPartants } from "./complement-data";

afterEach(() => vi.restoreAllMocks());

/** Faux client Supabase : garde les appels et rend `reponse` (ou lève). */
function client(reponse: unknown, appels: unknown[][] = []): any {
  const requete: any = {};
  for (const m of ["from", "select", "update", "eq", "in"]) {
    requete[m] = (...args: unknown[]) => { appels.push([m, ...args]); return requete; };
  }
  requete.then = (ok: any, ko: any) => (reponse instanceof Error ? Promise.reject(reponse) : Promise.resolve(reponse)).then(ok, ko);
  return requete;
}

describe("idsLisibles", () => {
  const P = [
    { id: "elite", niveau_acces: "ELITE" },
    { id: "pro", niveau_acces: "PRO" },
    { id: "gratuit", niveau_acces: "GRATUIT" },
  ];
  it("seulement les pronostics payants que l'abonné peut lire", () => {
    expect(idsLisibles(P, "ELITE")).toEqual(["elite", "pro"]);
    expect(idsLisibles(P, "PRO")).toEqual(["pro"]);
    expect(idsLisibles(P, "STARTER")).toEqual(["pro"]);
    expect(idsLisibles(P, "GRATUIT")).toEqual([]);
    expect(idsLisibles(P, "EXPIRE")).toEqual([]);
  });
});

describe("lireComplements", () => {
  it("rend les colonnes par identifiant", async () => {
    const appels: unknown[][] = [];
    const sb = client({ data: [{ id: "a", neuvieme_cheval: 11, lisibilite: 3 }], error: null }, appels);
    expect(await lireComplements(sb, ["a", "b"])).toEqual({ a: { neuvieme_cheval: 11, lisibilite: 3 } });
    expect(appels).toEqual([["from", "pronostics"], ["select", "id, neuvieme_cheval, lisibilite"], ["in", "id", ["a", "b"]]]);
  });

  it("aucun identifiant : aucune requête", async () => {
    const appels: unknown[][] = [];
    expect(await lireComplements(client({ data: [], error: null }, appels), [])).toEqual({});
    expect(appels).toEqual([]);
  });

  it("migration pas encore appliquée : vide, sans bruit", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const sb = client({ data: null, error: { code: "42703", message: "column pronostics.neuvieme_cheval does not exist" } });
    expect(await lireComplements(sb, ["a"])).toEqual({});
    expect(warn).not.toHaveBeenCalled();
  });

  it("autre erreur ou panne réseau : vide, signalé dans les journaux, jamais d'exception", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await lireComplements(client({ data: null, error: { code: "57014", message: "timeout" } }), ["a"])).toEqual({});
    expect(await lireComplements(client(new Error("fetch failed")), ["a"])).toEqual({});
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe("lireNonPartants", () => {
  it("numéros par course", async () => {
    const sb = client({ data: [{ course_id: "c1", numero: 8 }, { course_id: "c1", numero: 14 }, { course_id: "c2", numero: 3 }], error: null });
    expect(await lireNonPartants(sb, ["c1", "c2"])).toEqual({ c1: [8, 14], c2: [3] });
  });
  it("aucune course ou panne : vide", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await lireNonPartants(client({ data: [], error: null }), [])).toEqual({});
    expect(await lireNonPartants(client(new Error("x")), ["c1"])).toEqual({});
  });
});

describe("complementPerime", () => {
  it("sélection remplacée : le 9e tombe, la lisibilité de la course reste", () => {
    expect(complementPerime("ELITE", true)).toEqual({ neuvieme_cheval: null });
  });
  it("même sélection en ELITE : rien à vider", () => {
    expect(complementPerime("ELITE", false)).toEqual({});
  });
  it("niveau baissé avec la même sélection : le 9e tombe ; en GRATUIT, la lisibilité aussi", () => {
    expect(complementPerime("PRO", false)).toEqual({ neuvieme_cheval: null });
    expect(complementPerime("GRATUIT", false)).toEqual({ neuvieme_cheval: null, lisibilite: null });
  });
});

describe("effacerComplement", () => {
  it("vide seulement les colonnes demandées du pronostic visé ; rien à vider = aucune requête", async () => {
    const appels: unknown[][] = [];
    await effacerComplement(client({ error: null }, appels), "p1", {});
    expect(appels).toEqual([]);
    await effacerComplement(client({ error: null }, appels), "p1", { neuvieme_cheval: null });
    expect(appels).toEqual([["from", "pronostics"], ["update", { neuvieme_cheval: null }], ["eq", "id", "p1"]]);
  });
  it("colonne absente : silencieux ; autre erreur ou panne : signalé, jamais d'exception", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const vider = { neuvieme_cheval: null };
    await effacerComplement(client({ error: { code: "PGRST204", message: "colonne inconnue" } }), "p1", vider);
    expect(warn).not.toHaveBeenCalled();
    await effacerComplement(client({ error: { code: "57014", message: "timeout" } }), "p1", vider);
    await effacerComplement(client(new Error("x")), "p1", vider);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
