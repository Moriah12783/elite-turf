import { describe, it, expect } from "vitest";
import { aPronosticGratuit, aPronosticReserve, estReserve, libelleNbPronostics, quinteOuvertATous } from "./niveau";

const gratuit = { niveau_acces: "GRATUIT", publie: true };
const pro = { niveau_acces: "PRO", publie: true };
const elite = { niveau_acces: "ELITE", publie: true };

describe("estReserve", () => {
  it("seul GRATUIT est ouvert à tous ; niveau absent ou inconnu → réservé", () => {
    expect(estReserve(gratuit)).toBe(false);
    for (const n of ["STARTER", "PRO", "ELITE", "AUTRE", "", null, undefined]) {
      expect(estReserve({ niveau_acces: n })).toBe(true);
    }
    expect(estReserve(null)).toBe(false);
  });
});

describe("aPronosticReserve / aPronosticGratuit", () => {
  it("un gratuit seul ne verrouille rien", () => {
    expect(aPronosticReserve([gratuit])).toBe(false);
    expect(aPronosticGratuit([gratuit])).toBe(true);
  });
  it("un payant publié verrouille, même à côté d'un gratuit", () => {
    expect(aPronosticReserve([gratuit, pro])).toBe(true);
    expect(aPronosticReserve([elite, pro])).toBe(true);
    expect(aPronosticGratuit([elite, pro])).toBe(false);
  });
  it("un brouillon ne compte jamais", () => {
    expect(aPronosticReserve([{ ...elite, publie: false }, gratuit])).toBe(false);
    expect(aPronosticGratuit([{ ...gratuit, publie: false }])).toBe(false);
  });
  it("aucun pronostic", () => {
    expect(aPronosticReserve(null)).toBe(false);
    expect(aPronosticGratuit(undefined)).toBe(false);
  });
});

describe("libelleNbPronostics", () => {
  it("ne compte plus le gratuit comme un pronostic Elite", () => {
    expect(libelleNbPronostics(0, 0)).toBe("0 pronostic Elite");
    expect(libelleNbPronostics(1, 0)).toBe("1 pronostic Elite");
    expect(libelleNbPronostics(2, 0)).toBe("2 pronostics Elite");
    expect(libelleNbPronostics(0, 1)).toBe("1 pronostic gratuit");
    expect(libelleNbPronostics(0, 2)).toBe("2 pronostics gratuits");
    expect(libelleNbPronostics(1, 1)).toBe("1 pronostic Elite · 1 gratuit");
    expect(libelleNbPronostics(2, 2)).toBe("2 pronostics Elite · 2 gratuits");
  });
});

describe("quinteOuvertATous", () => {
  const avant = { courue: false, datePassee: false };
  it("pronostic payant : fermé avant la course, ouvert une fois courue ou la date passée", () => {
    expect(quinteOuvertATous(elite, avant)).toBe(false);
    expect(quinteOuvertATous(pro, avant)).toBe(false);
    expect(quinteOuvertATous(elite, { courue: true, datePassee: false })).toBe(true);
    expect(quinteOuvertATous(elite, { courue: false, datePassee: true })).toBe(true);
  });
  it("pronostic gratuit : ouvert avant la course", () => {
    expect(quinteOuvertATous(gratuit, avant)).toBe(true);
  });
  it("rien de publié : rien à ouvrir, même une date passée", () => {
    expect(quinteOuvertATous(undefined, { courue: true, datePassee: true })).toBe(false);
  });
});
