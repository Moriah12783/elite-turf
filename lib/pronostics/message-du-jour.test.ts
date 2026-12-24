import { describe, it, expect } from "vitest";
import { ligneConfiance, titreDuJour } from "./message-du-jour";

describe("titreDuJour", () => {
  it("nomme le vrai pari, plus « Quinté+ » d'office", () => {
    expect(titreDuJour("TIERCE")).toBe("Tiercé du jour");
    expect(titreDuJour("QUARTE")).toBe("Quarté+ du jour");
    expect(titreDuJour("QUINTE_PLUS")).toBe("Quinté+ du jour");
  });
  it("pari absent ou inconnu : titre neutre", () => {
    for (const v of [null, undefined, "", "AUTRE"]) expect(titreDuJour(v)).toBe("Pronostic du jour");
  });
});

describe("ligneConfiance", () => {
  it("lit la confiance en texte, sur 4 étoiles comme le site", () => {
    expect(ligneConfiance("FAIBLE")).toBe("★☆☆☆ Confiance : *Faible*");
    expect(ligneConfiance("MOYEN")).toBe("★★☆☆ Confiance : *Moyen*");
    expect(ligneConfiance("ELEVE")).toBe("★★★☆ Confiance : *Élevé*");
    expect(ligneConfiance("TRES_ELEVE")).toBe("★★★★ Confiance : *Très élevé*");
  });
  it("niveau inconnu : aucune ligne, rien d'inventé", () => {
    for (const v of [null, undefined, "", 3, "HAUTE"]) expect(ligneConfiance(v)).toBe("");
  });
});
