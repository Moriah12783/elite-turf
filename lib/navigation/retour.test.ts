import { afterEach, describe, expect, it, vi } from "vitest";
import { adresseFormule, allerVers, avecRetour, retourSur } from "./retour";

describe("retourSur : le visiteur reste sur le site", () => {
  it.each(["/abonnements#pro", "/admin/paiements", "/espace-membre/mon-roi", "/abonnements?pays=ml#mobile-money"])(
    "accepte %s", (a) => expect(retourSur(a)).toBe(a));

  it.each(["https://piege.fr", "//piege.fr", "/\\piege.fr", "/\t/piege.fr", "/\n/piege.fr", "/@piege.fr", "javascript:alert(1)", "abonnements", "", null, undefined])(
    "refuse %j", (a) => {
      expect(retourSur(a)).toBe("/");
      expect(retourSur(a, "/espace-membre")).toBe("/espace-membre");
    });

  it("tout ce qui est accepté reste sur le site, vu par un navigateur", () => {
    const morceaux = ["/", "\\", "\t", "\n", "\r", "@", ":", ".", "?", "#", " ", "piege.fr", "%2F", "%5C"];
    for (const a of morceaux) for (const b of morceaux) for (const c of morceaux) {
      const sur = retourSur(`/${a}${b}${c}`);
      expect(new URL(sur, "https://www.elite-turf.fr").origin, JSON.stringify(sur)).toBe("https://www.elite-turf.fr");
    }
  });
});

describe("avecRetour : la destination survit à chaque étape", () => {
  const lire = (lien: string) => new URL(lien, "https://www.elite-turf.fr").searchParams;

  it("bouton → connexion → inscription → connexion ramène à la formule choisie", () => {
    const connexion = avecRetour("/connexion", adresseFormule("pro"), "pro");
    expect(connexion).toBe("/connexion?redirect=%2Fabonnements%23pro&plan=pro");
    const inscription = avecRetour("/inscription", retourSur(lire(connexion).get("redirect")), lire(connexion).get("plan"));
    expect(inscription).toBe("/inscription?redirect=%2Fabonnements%23pro&plan=pro");
    const retourConnexion = avecRetour("/connexion", retourSur(lire(inscription).get("redirect")), lire(inscription).get("plan"));
    expect(retourSur(lire(retourConnexion).get("redirect"))).toBe("/abonnements#pro");
  });

  it("sans destination ni formule, l'adresse reste nue", () => {
    expect(avecRetour("/connexion", null)).toBe("/connexion");
    expect(avecRetour("/inscription", "/", "")).toBe("/inscription");
  });

  it("une destination hors du site est abandonnée, la formule reste", () => {
    expect(avecRetour("/connexion", "//piege.fr", "pro")).toBe("/connexion?plan=pro");
  });
});

describe("allerVers : la page est vraiment rechargée", () => {
  afterEach(() => vi.unstubAllGlobals());
  const depuis = (href: string) => {
    const location = { href, assign: vi.fn(), reload: vi.fn() };
    vi.stubGlobal("window", { location, history: {} });
    return location;
  };

  it("change de page", () => {
    const l = depuis("https://www.elite-turf.fr/completer-profil?redirect=%2Fabonnements#pro");
    allerVers("/abonnements#pro");
    expect(String(l.assign.mock.calls[0][0])).toBe("https://www.elite-turf.fr/abonnements#pro");
    expect(l.reload).not.toHaveBeenCalled();
  });

  it("déjà à cette adresse avec une ancre : recharge", () => {
    const l = depuis("https://www.elite-turf.fr/abonnements#pro");
    allerVers("/abonnements#pro");
    expect(l.reload).toHaveBeenCalledOnce();
    expect(l.assign).not.toHaveBeenCalled();
  });
});
