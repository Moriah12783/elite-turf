import { describe, it, expect } from "vitest";
import { finTitreQuinte, offreFicheCourse } from "./textes-pronostic";
import { buildNotreSelection } from "@/lib/courses/notre-selection";

const gratuit = { niveau_acces: "GRATUIT", publie: true };
const pro = { niveau_acces: "PRO", publie: true };
const elite = { niveau_acces: "ELITE", publie: true };
const champ = (...cotes: Array<number | null>) => cotes.map((cote) => ({ cote, non_partant: false }));
const cotees = champ(2.4, 4.1, 6.5, 9, 14, 22, 35, 48);

describe("offreFicheCourse", () => {
  it("pronostic réservé : « gratuit » porte sur la Sélection stats, jamais sur le pronostic", () => {
    expect(offreFicheCourse([elite, pro], cotees, "France")).toBe("Sélection stats gratuite et pronostic Elite Turf");
  });
  it("pas de pronostic publié : on n'en annonce pas", () => {
    expect(offreFicheCourse([], cotees, "France")).toBe("Sélection stats gratuite");
    expect(offreFicheCourse([{ ...elite, publie: false }], cotees, "France")).toBe("Sélection stats gratuite");
    expect(offreFicheCourse(null, null, null)).toBe("");
  });
  it("un vrai pronostic gratuit est annoncé comme tel", () => {
    expect(offreFicheCourse([gratuit], cotees, "France")).toBe("pronostic Elite Turf gratuit");
    expect(offreFicheCourse([{ ...gratuit, publie: false }], cotees, "France")).toBe("Sélection stats gratuite");
  });
  it("France, cotes pas encore publiées : la sélection est annoncée avec elles", () => {
    const attente = "Sélection stats gratuite dès les premières cotes";
    expect(offreFicheCourse([], champ(null, null, null, null), "France")).toBe(attente);
    expect(offreFicheCourse([], champ(2.4, 4.1, null, null, null), null)).toBe(attente);
    expect(offreFicheCourse([], [], "France")).toBe("");
  });
  it("Maroc, sans cote ou avec les cotes factices de la LONACI : rien de promis", () => {
    expect(offreFicheCourse([], champ(null, null, null, null), "Maroc")).toBe("");
    expect(offreFicheCourse([], champ(1.2, 1.2, 1.2, 1.2, 1.2), "Maroc")).toBe("");
    expect(offreFicheCourse([elite], champ(null, null, null, null), "Maroc")).toBe("pronostic Elite Turf");
  });
  it("les non-partants ne comptent pas", () => {
    const avecNonPartants = champ(2.4, 4.1).concat([1, 2, 3].map(() => ({ cote: null, non_partant: true })));
    expect(offreFicheCourse([], avecNonPartants, "France")).toBe("Sélection stats gratuite");
  });
  it("annonce la Sélection stats comme présente exactement quand la fiche en affiche une", () => {
    for (const partants of [cotees, champ(3, 5, null, null), champ(3, null, null), champ(null), champ(7)]) {
      const affichee = buildNotreSelection(partants.map((p, i) => ({ ...p, numero: i + 1, nom_cheval: "C" + i })) as any).length > 0;
      expect(offreFicheCourse([], partants, "France") === "Sélection stats gratuite").toBe(affichee);
    }
  });
});

describe("finTitreQuinte", () => {
  it("« gratuit » seulement si la sélection se lit sans abonnement", () => {
    expect(finTitreQuinte(true, true)).toBe("pronostic gratuit");
    expect(finTitreQuinte(true, false)).toBe("pronostic gratuit");
    expect(finTitreQuinte(false, false)).toBe("pronostic");
    expect(finTitreQuinte(false, true)).toBe("partants et arrivée");
  });
});
