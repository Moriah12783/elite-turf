import { describe, it, expect } from "vitest";
import { limitesLonaci, etatLonaci, LONACI_KIOSQUE_MIN, LONACI_EN_LIGNE_MIN } from "./lonaci-fermeture";

const utc = (iso: string) => new Date(iso).getTime();

describe("limitesLonaci", () => {
  it("délais : 30 min en kiosque, 3 min en ligne", () => {
    expect([LONACI_KIOSQUE_MIN, LONACI_EN_LIGNE_MIN]).toEqual([30, 3]);
  });

  it("hiver : départ 13:55 à Paris = 12:55 GMT, kiosque 12:25, en ligne 12:52", () => {
    expect(limitesLonaci("2026-12-22", "13:55:00")).toEqual({
      departMs: utc("2026-12-22T12:55:00Z"),
      kiosqueMs: utc("2026-12-22T12:25:00Z"),
      enLigneMs: utc("2026-12-22T12:52:00Z"),
      departGmt: "12:55", kiosqueGmt: "12:25", enLigneGmt: "12:52",
    });
  });

  it("été : départ 13:55 à Paris = 11:55 GMT, kiosque 11:25, en ligne 11:52", () => {
    expect(limitesLonaci("2026-07-22", "13:55:00")).toMatchObject({ departGmt: "11:55", kiosqueGmt: "11:25", enLigneGmt: "11:52" });
  });

  it("date ou heure illisible : null", () => {
    expect(limitesLonaci("2026-12-22", null)).toBeNull();
    expect(limitesLonaci("2026-12-22", "")).toBeNull();
    expect(limitesLonaci(undefined, "13:55:00")).toBeNull();
    expect(limitesLonaci("22/12/2026", "13:55:00")).toBeNull();
  });
});

describe("etatLonaci", () => {
  const l = limitesLonaci("2026-12-22", "13:55:00")!;
  it("ouvert, puis en ligne seulement, puis fermé ; à l'heure limite pile c'est fermé", () => {
    expect(etatLonaci(l, utc("2026-12-22T12:24:59Z"))).toBe("ouvert");
    expect(etatLonaci(l, utc("2026-12-22T12:25:00Z"))).toBe("en_ligne");
    expect(etatLonaci(l, utc("2026-12-22T12:51:59Z"))).toBe("en_ligne");
    expect(etatLonaci(l, utc("2026-12-22T12:52:00Z"))).toBe("ferme");
    expect(etatLonaci(l, utc("2026-12-22T14:00:00Z"))).toBe("ferme");
  });
});
