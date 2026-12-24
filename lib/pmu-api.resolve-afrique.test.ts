import { describe, it, expect } from "vitest";
import { resolveAfrique } from "./pmu-api";

describe("resolveAfrique", () => {
  it("priorise l'autoritaire quand jouable_afrique est defini", () => {
    expect(
      resolveAfrique({ jouable_afrique: false, nationale: null, paris_disponibles: ["QUINTE_PLUS"] }),
    ).toEqual({ jouable: false, nationaleLabel: null });
    expect(
      resolveAfrique({ jouable_afrique: true, nationale: 1, paris_disponibles: [] }),
    ).toEqual({ jouable: true, nationaleLabel: "Nationale 1 — Quinté+" });
  });

  it("Nationale 2 ou 3 qui propose aussi le Quinte local : le numero LONACI prime", () => {
    // Prix des Cineraires (Cabourg, 23/12/2026) : affichee « Nationale 1 » sur l'accueil.
    const paris = ["COUPLE", "TRIO", "QUARTE", "QUARTE_PLUS", "QUINTE", "TIERCE"];
    expect(resolveAfrique({ jouable_afrique: true, nationale: 2, paris_disponibles: paris }).nationaleLabel).toBe("Nationale 2 — Quarté+");
    expect(resolveAfrique({ jouable_afrique: true, nationale: 3, paris_disponibles: paris }).nationaleLabel).toBe("Nationale 3 — Tiercé");
  });

  it("retombe sur l'heuristique quand jouable_afrique est NULL/absent", () => {
    expect(
      resolveAfrique({ jouable_afrique: null, nationale: null, paris_disponibles: ["QUINTE_PLUS"] }),
    ).toEqual({ jouable: true, nationaleLabel: "Nationale 1 — Quinté+" });
    expect(resolveAfrique({ paris_disponibles: ["SIMPLE_GAGNANT"] })).toEqual({
      jouable: false,
      nationaleLabel: null,
    });
  });
});
