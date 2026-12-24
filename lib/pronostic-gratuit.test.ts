import { describe, expect, it } from "vitest";
import { buildSelection, confianceValide, coursesGratuit, selectionValide } from "./pronostic-gratuit";

const MATIN = new Date("2026-12-24T09:45:00Z").getTime();
const course = (o: Record<string, unknown> = {}) => ({
  id: "a", date_course: "2026-12-24", heure_depart: "17:02:00", nb_partants: 13,
  paris_disponibles: ["TIERCE", "QUARTE_PLUS"], jouable_afrique: true, nationale: 2, ...o,
});
const partants = (cotes: (number | null)[], cote_source = "pmu") => cotes.map((cote, i) => ({ numero: i + 1, cote, cote_source, non_partant: false }));

describe("confianceValide", () => {
  it("accepte les 4 textes de la base, refuse tout le reste", () => {
    expect(["FAIBLE", "MOYEN", "ELEVE", "TRES_ELEVE"].map(confianceValide)).toEqual(["FAIBLE", "MOYEN", "ELEVE", "TRES_ELEVE"]);
    for (const v of [3, "3", "moyen", "", null, undefined, "toString"]) expect(confianceValide(v)).toBeNull();
  });
});

describe("coursesGratuit", () => {
  it("garde un Tiercé LONACI hors Quinté+, la mieux notée d'abord", () => {
    const r = coursesGratuit([course({ id: "b", nb_partants: 18 }), course({ id: "c", nb_partants: 10 })], MATIN);
    expect(r.map((c) => c.id)).toEqual(["c", "b"]);
  });
  it("écarte le Quinté+ et la Nationale 1, réservés aux abonnés", () => {
    expect(coursesGratuit([course({ paris_disponibles: ["TIERCE", "QUINTE_PLUS"] }), course({ nationale: 1 })], MATIN)).toEqual([]);
  });
  it("écarte une course hors LONACI, sans Tiercé, ou sans heure lisible", () => {
    const refus = [{ jouable_afrique: false }, { jouable_afrique: null }, { paris_disponibles: ["COUPLE"] }, { paris_disponibles: null }, { heure_depart: null }];
    expect(coursesGratuit(refus.map((o) => course(o)), MATIN)).toEqual([]);
  });
  it("écarte une course dont le kiosque ferme : départ 17:02 Paris, limite 15:32 GMT", () => {
    expect(coursesGratuit([course()], new Date("2026-12-24T15:31:59Z").getTime())).toHaveLength(1);
    expect(coursesGratuit([course()], new Date("2026-12-24T15:32:00Z").getTime())).toEqual([]);
  });
});

describe("buildSelection", () => {
  it("les 5 mieux cotés, favori d'abord", () => {
    expect(buildSelection(partants([9, 2, 30, 4, 5, 3, 12]))).toEqual([2, 6, 4, 5, 1]);
  });
  it("cotes par défaut, uniformes ou estimées : aucune sélection", () => {
    expect(buildSelection(partants(Array(12).fill(1.2)))).toEqual([]);
    expect(buildSelection(partants(Array(12).fill(10.5)))).toEqual([]);
    expect(buildSelection(partants([4.2, 5.9, 7.6, 9.3, 11, 12.7], "lonaci"))).toEqual([]);
  });
  it("moins de 5 cotes : aucune sélection, jamais les premiers numéros", () => {
    expect(buildSelection(partants([null, null, null, null, null, null]))).toEqual([]);
    expect(buildSelection(partants([2, 3, 4, 5, null, 0]))).toEqual([]);
  });
  it("un non-partant ne compte pas", () => {
    const p = partants([3, 4, 5, 6, 7, 8]); p[0].non_partant = true;
    expect(buildSelection(p)).toEqual([2, 3, 4, 5, 6]);
  });
});

describe("selectionValide", () => {
  it("3 à 5 partants distincts, rien d'autre", () => {
    const p = partants([2, 3, 4, 5, 6, 7]); p[5].non_partant = true;
    expect(selectionValide([5, 1, 3], p)).toBe(true);
    for (const s of [[1, 2], [1, 2, 3, 4, 5, 1], [1, 1, 2], [1, 2, 6], [1, 2, 99], ["1", 2, 3], null, "123"]) expect(selectionValide(s, p)).toBe(false);
  });
});
