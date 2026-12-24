import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BLOG_ARTICLES } from "@/lib/blog-data";
import { CLE_CAPTURE, LONGUEUR_SOURCE, dejaCapture, marquerCapture, sourceArticle } from "./capture";

const lire = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

function memoire(initiale: Record<string, string> = {}) {
  const m = new Map(Object.entries(initiale));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}
const refusee = () => { throw new Error("SecurityError"); };

describe("sourceArticle", () => {
  it("nomme l'article d'où vient le contact", () => {
    expect(sourceArticle("quarte-plus")).toBe("blog-quarte-plus");
  });
  it("tient dans la longueur gardée par le serveur, sans confondre deux articles", () => {
    const sources = BLOG_ARTICLES.map((a) => sourceArticle(a.slug));
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.every((s) => s.length <= LONGUEUR_SOURCE)).toBe(true);
    expect(new Set(sources).size).toBe(sources.length);
  });
  it("suit la coupe faite par le serveur", () => {
    expect(lire("app/api/guide/telechargement/route.ts")).toContain(`.slice(0, ${LONGUEUR_SOURCE})`);
  });
});

describe("mémoire de capture", () => {
  it("retient qu'un visiteur a laissé son e-mail", () => {
    const m = memoire();
    expect(dejaCapture(() => m)).toBe(false);
    marquerCapture(() => m);
    expect(m.getItem(CLE_CAPTURE)).toBe("1");
    expect(dejaCapture(() => m)).toBe(true);
  });
  it("ne casse rien si le navigateur refuse l'accès", () => {
    expect(dejaCapture(refusee)).toBe(false);
    expect(() => marquerCapture(refusee)).not.toThrow();
  });
});

// Le formulaire du blog appelait /api/newsletter/subscribe, jamais créée : chaque
// e-mail laissé sous un article était perdu (constaté le 24/12/2026).
describe("aucun écran n'appelle une adresse /api qui n'existe pas", () => {
  const racine = fileURLToPath(new URL("../../", import.meta.url));
  const appels = ["app", "components"].flatMap((dossier) =>
    readdirSync(join(racine, dossier), { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".tsx"))
      .flatMap((f) =>
        [...readFileSync(join(racine, dossier, f), "utf8").matchAll(/fetch\(\s*["'`](\/api\/[^"'`?]+)/g)]
          .map((m) => ({ ecran: `${dossier}/${f}`, adresse: m[1] })),
      ),
  );

  /** « /api/courses/${id}/cotes » correspond au dossier app/api/courses/[courseId]/cotes. */
  function existe(adresse: string): boolean {
    let dossiers = [join(racine, "app")];
    for (const partie of adresse.split("/").filter(Boolean)) {
      dossiers = dossiers.flatMap((d) =>
        readdirSync(d, { withFileTypes: true })
          .filter((e) => e.isDirectory() && (e.name === partie || (partie.includes("${") && e.name.startsWith("["))))
          .map((e) => join(d, e.name)),
      );
    }
    return dossiers.some((d) => existsSync(join(d, "route.ts")));
  }

  it("reconnaît une adresse absente", () => {
    expect(existe("/api/guide/telechargement")).toBe(true);
    expect(existe("/api/newsletter/subscribe")).toBe(false);
  });
  it("tous les appels aboutissent", () => {
    expect(appels.length).toBeGreaterThan(40);
    expect(appels.filter((a) => !existe(a.adresse))).toEqual([]);
  });
});
