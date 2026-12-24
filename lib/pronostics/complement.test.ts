import { describe, it, expect } from "vitest";
import {
  complementAbonne, libelleLisibilite, neuviemeValide, phraseAbsents, phraseScore, rangEnPlus, scoreSelection,
  type EntreeComplement,
} from "./complement";

const HUIT = [16, 2, 9, 8, 7, 5, 3, 13];
const AVANT = new Date("2026-12-22T11:45:00Z").getTime();
/** Le Quinté+ du 22/12/2026 : 13:55 à Paris, Nationale 1, pris par la LONACI. */
const COURSE = { date_course: "2026-12-22", heure_depart: "13:55:00", jouable_afrique: true, arrivee_officielle: null, arrivee_rangs: null };

function complement(e: Partial<EntreeComplement> = {}) {
  return complementAbonne({
    niveauAcces: "ELITE", abonnement: "ELITE", selection: HUIT, typePari: "QUINTE_PLUS", resultat: "EN_ATTENTE",
    colonnes: { neuvieme_cheval: 11, lisibilite: 3 }, course: COURSE, noms: { 11: "JALON DU GERS" }, maintenantMs: AVANT, ...e,
  });
}

describe("complementAbonne — avant la course", () => {
  it("abonné Elite : 9e à part, lisibilité en mots, heures LONACI, pas de score", () => {
    expect(complement()).toEqual({
      taille: 8,
      lisibilite: "course lisible",
      neuvieme: { numero: 11, nom: "JALON DU GERS", nonPartant: false },
      partie: false,
      absents: [],
      limites: expect.objectContaining({ kiosqueGmt: "12:25", enLigneGmt: "12:52", departGmt: "12:55" }),
      score: null,
    });
  });

  it("sans accès : rien (visiteur, abonné Pro devant un Elite, abonnement expiré, niveau inconnu)", () => {
    for (const abonnement of ["GRATUIT", "STARTER", "PRO", "EXPIRE", ""]) expect(complement({ abonnement })).toBeNull();
    expect(complement({ niveauAcces: "PRO", abonnement: "GRATUIT" })).toBeNull();
    expect(complement({ niveauAcces: "AUTRE" })).toBeNull();
  });

  it("pronostic gratuit : jamais de complément, même pour un abonné Elite", () => {
    expect(complement({ niveauAcces: "GRATUIT" })).toBeNull();
  });

  it("pronostic Pro : lisibilité et heures, jamais le 9e cheval, même si la base en contient un", () => {
    const c = complement({ niveauAcces: "PRO", abonnement: "PRO", selection: HUIT.slice(0, 6) })!;
    expect(c.neuvieme).toBeNull();
    expect(c.lisibilite).toBe("course lisible");
    expect(c.limites).not.toBeNull();
    expect(JSON.stringify(c)).not.toContain("11,");
    expect(JSON.stringify(c)).not.toContain("JALON");
  });

  it("9e cheval déjà dans la sélection publiée (Steph l'a ajouté) : pas de 9e à part", () => {
    expect(complement({ colonnes: { neuvieme_cheval: 13, lisibilite: 3 } })!.neuvieme).toBeNull();
  });

  it("colonnes absentes (migration pas encore appliquée) : seulement les heures LONACI", () => {
    const c = complement({ colonnes: undefined })!;
    expect(c).toMatchObject({ lisibilite: null, neuvieme: null, score: null });
    expect(c.limites).not.toBeNull();
  });

  it("course que la LONACI ne prend pas, ou pas encore évaluée : aucune heure limite", () => {
    expect(complement({ course: { ...COURSE, jouable_afrique: false } })!.limites).toBeNull();
    expect(complement({ course: { ...COURSE, jouable_afrique: null } })!.limites).toBeNull();
  });

  it("départ donné : plus d'heures limites ; rien d'autre à montrer = null", () => {
    const depart = new Date("2026-12-22T12:55:00Z").getTime();
    expect(complement({ maintenantMs: depart })!.limites).toBeNull();
    expect(complement({ maintenantMs: depart, colonnes: null })).toBeNull();
  });

  it("entre le départ et le résultat : plus aucun conseil de remplacement", () => {
    const c = complement({ maintenantMs: new Date("2026-12-22T13:30:00Z").getTime(), nonPartants: [8] })!;
    expect(c).toMatchObject({ partie: true, absents: [], limites: null, score: null });
    expect(phraseAbsents(c)).toBeNull();
  });

  it("le départ compte aussi pour une course que la LONACI ne prend pas", () => {
    const course = { ...COURSE, jouable_afrique: false };
    expect(complement({ course, nonPartants: [8] })).toMatchObject({ partie: false, absents: [8], limites: null });
    expect(complement({ course, nonPartants: [8], maintenantMs: new Date("2026-12-22T13:30:00Z").getTime() })).toMatchObject({ partie: true, absents: [] });
  });

  it("course annulée : ni heure limite ni conseil de remplacement", () => {
    expect(complement({ course: { ...COURSE, statut: "ANNULE" }, nonPartants: [8] })).toMatchObject({ partie: true, limites: null, absents: [] });
    expect(complement({ course: { ...COURSE, statut: "PROGRAMME" } })!.limites).not.toBeNull();
  });

  it("un cheval de la sélection non partant : signalé ; le 9e non partant aussi", () => {
    expect(complement({ nonPartants: [8, 14] })!.absents).toEqual([8]);
    expect(complement({ nonPartants: [11] })!.neuvieme).toEqual({ numero: 11, nom: "JALON DU GERS", nonPartant: true });
  });

  it("sélection vide ou absente : rien", () => {
    expect(complement({ selection: [] })).toBeNull();
    expect(complement({ selection: null })).toBeNull();
  });
});

describe("complementAbonne — après la course", () => {
  const COURU = { ...COURSE, arrivee_officielle: [9, 16, 11, 2, 7, 4, 1] };

  it("deux scores séparés : 4 sur 5 dans les 8, 5 sur 5 avec le 9e ; plus d'heures limites", () => {
    const c = complement({ course: COURU, resultat: "PARTIEL" })!;
    expect(c.score).toEqual({ topN: 5, trouves: 4, trouvesAvecNeuvieme: 5 });
    expect(c.limites).toBeNull();
    expect(c.absents).toEqual([]);
  });

  it("arrivée connue mais résultat pas encore posé : pas de score", () => {
    expect(complement({ course: COURU, maintenantMs: new Date("2026-12-22T14:00:00Z").getTime() })!.score).toBeNull();
  });

  it("9e non partant : aucun score « avec le 9e »", () => {
    expect(complement({ course: COURU, resultat: "PARTIEL", nonPartants: [11] })!.score!.trouvesAvecNeuvieme).toBeNull();
  });

  it("pronostic Pro : son propre score, sur 6 chevaux, sans 9e", () => {
    const c = complement({ niveauAcces: "PRO", abonnement: "STARTER", selection: [16, 2, 9, 8, 7, 3], course: COURU, resultat: "PARTIEL" })!;
    expect(c).toMatchObject({ taille: 6, score: { topN: 5, trouves: 4, trouvesAvecNeuvieme: null } });
  });
});

describe("scoreSelection", () => {
  it("arrivée incomplète (3 chevaux pour un Quinté+) ou absente : null", () => {
    expect(scoreSelection(HUIT, 11, [9, 16, 11], "QUINTE_PLUS")).toBeNull();
    expect(scoreSelection(HUIT, 11, [], "QUINTE_PLUS")).toBeNull();
    expect(scoreSelection(HUIT, 11, null, "QUINTE_PLUS")).toBeNull();
  });

  it("un Tiercé se compte sur 3 places", () => {
    expect(scoreSelection(HUIT, null, [9, 16, 11, 2, 7], "TIERCE")).toEqual({ topN: 3, trouves: 2, trouvesAvecNeuvieme: null });
  });

  it("Couplé : un cheval de plus changerait le nombre de places comparées, donc pas de second score", () => {
    expect(scoreSelection([1, 2, 3, 4], 9, [1, 2, 3, 7, 9], "COUPLE")!.trouvesAvecNeuvieme).toBeNull();
    expect(scoreSelection([1, 2, 3], 7, [1, 2, 3, 7, 9], "SIMPLE")!.trouvesAvecNeuvieme).toBeNull();
  });

  it("ex æquo à la 5e place : jamais plus de 5 trouvés (Prix de Versailles, 08/10/2026)", () => {
    const arrivee = [1, 5, 8, 4, 15, 16];
    const rangs = [1, 2, 3, 4, 5, 5];
    expect(scoreSelection([1, 5, 8, 4, 15, 2, 3, 6], 16, arrivee, "QUINTE_PLUS", rangs)).toEqual({ topN: 5, trouves: 5, trouvesAvecNeuvieme: 5 });
    expect(scoreSelection([1, 5, 8, 15, 2, 3, 6, 7], 16, arrivee, "QUINTE_PLUS", rangs)).toEqual({ topN: 5, trouves: 4, trouvesAvecNeuvieme: 4 });
  });
});

describe("neuviemeValide", () => {
  it("numéro entier de 1 à 30, hors sélection, sur un Elite", () => {
    expect(neuviemeValide(11, HUIT, "ELITE")).toBe(11);
    for (const v of [0, -1, 31, 2.5, NaN, "11", null, undefined, {}]) expect(neuviemeValide(v, HUIT, "ELITE")).toBeNull();
    expect(neuviemeValide(16, HUIT, "ELITE")).toBeNull();
    for (const niveau of ["PRO", "STARTER", "GRATUIT", null]) expect(neuviemeValide(11, HUIT, niveau)).toBeNull();
  });
});

describe("textes", () => {
  it("lisibilité : 4 mots, jamais de pourcentage ni de chiffre", () => {
    expect([1, 2, 3, 4].map(libelleLisibilite)).toEqual(["course très ouverte", "course ouverte", "course lisible", "course très lisible"]);
    for (const v of [0, 5, "3", null, undefined]) expect(libelleLisibilite(v)).toBeNull();
  });

  it("score en toutes lettres", () => {
    const s = (trouves: number) => phraseScore({ topN: 5, trouves, trouvesAvecNeuvieme: null }, 8);
    expect(s(5)).toBe("Les 5 premiers sont dans nos 8 chevaux");
    expect(s(4)).toBe("4 des 5 premiers dans nos 8 chevaux");
    expect(s(1)).toBe("1 des 5 premiers dans nos 8 chevaux");
    expect(s(0)).toBe("Aucun des 5 premiers dans nos 8 chevaux");
    expect(phraseScore({ topN: 3, trouves: 1, trouvesAvecNeuvieme: null }, 1)).toBe("1 des 3 premiers avec notre cheval");
  });

  it("non-partants : le 9e est proposé s'il court", () => {
    expect(phraseAbsents(complement()!)).toBeNull();
    expect(phraseAbsents(complement({ nonPartants: [8] })!)).toBe("Le n°8 est non partant : le n°11 peut prendre sa place.");
    expect(phraseAbsents(complement({ nonPartants: [8, 3] })!)).toBe("Les n°8 et n°3 sont non partants : le n°11 peut prendre une des places.");
    expect(phraseAbsents(complement({ nonPartants: [8, 11] })!)).toBe("Le n°8 est non partant.");
    expect(phraseAbsents(complement({ nonPartants: [8], colonnes: null })!)).toBe("Le n°8 est non partant.");
  });

  it("rang du cheval en plus : 9e après 8 chevaux, 8e après 7", () => {
    expect([rangEnPlus(8), rangEnPlus(7)]).toEqual(["9e", "8e"]);
  });
});
