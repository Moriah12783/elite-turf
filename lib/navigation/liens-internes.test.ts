/**
 * Un lien interne vers une page qui n'existe pas fait échouer ce test, avec le
 * fichier et la ligne à corriger.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BLOG_ARTICLES } from "@/lib/blog-data";
import { adresseDuFichier, adresseExiste, adressesInternes } from "./liens-internes";

/** Fichiers qui appellent un autre site (PMU, Geny, LONACI, Paystack, Radar) : leurs adresses ne sont pas les nôtres. */
const AUTRES_SITES =
  /^lib\/(geny|lonaci-api|pmu-|sync\/|brouillons-quinte\/pmu|calibration\/radar-client|paystack\/activate|ai-pronostics\/source-crawlers\/)|^app\/api\/courses\/\[id\]\/allocations\//;

/** Textes en « / » qui ne sont pas des liens : débuts d'adresse comparés, « il/elle ». */
const PAS_DES_LIENS: Record<string, string[]> = {
  "middleware.ts": ["/api", "/auth", "/api/cron", "/api/ingest"],
  "components/layout/UpgradePromoBanner.tsx": ["/paiement"],
  "components/layout/WhatsAppFloatingButton.tsx": ["/auth", "/paiement"],
  "components/marketing/SiteLeadPopup.tsx": ["/paiement", "/espace"],
  "components/acteurs/ActeurDetailPage.tsx": ["/elle"],
  "lib/seo/hippodromes-fusionnes.ts": ["/blog/decouvrir-hippodrome"],
};

/** Pages manquantes connues, à créer. Retirer la ligne une fois la page en ligne. */
const PAGES_A_CREER: string[] = [
  "/nouveau-mot-de-passe", // arrivée du lien « Mot de passe oublié », jamais créée
];

const lister = (dossier: string): string[] =>
  readdirSync(dossier, { withFileTypes: true }).flatMap((f) =>
    f.isDirectory() ? lister(`${dossier}/${f.name}`) : `${dossier}/${f.name}`,
  );

const sources = [...["app", "components", "lib"].flatMap(lister), "middleware.ts"].filter(
  (f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f),
);
const existantes = [
  ...sources.map(adresseDuFichier).filter((a): a is string => a !== null),
  ...lister("public").map((f) => f.slice("public".length)),
];
const liens = sources
  .filter((fichier) => !AUTRES_SITES.test(fichier))
  .flatMap((fichier) => adressesInternes(readFileSync(fichier, "utf8")).map((a) => ({ ...a, fichier })))
  .filter((l) => !PAS_DES_LIENS[l.fichier]?.includes(l.chemin));
const dire = (l: (typeof liens)[number]) => `${l.chemin} (${l.fichier}:${l.ligne})`;

describe("liens internes du site", () => {
  it("le contrôle lit bien tout le site", () => {
    expect(existantes).toEqual(
      expect.arrayContaining(["/", "/connexion", "/abonnements", "/espace-membre/mon-roi", "/og-image.jpg", "/sitemap.xml"]),
    );
    expect(existantes).not.toContain("/guides"); // un dossier de public/ n'est pas une page
    expect(new Set(liens.map((l) => l.chemin)).size).toBeGreaterThan(180);
  });

  it("chaque lien mène à une page qui existe", () => {
    const casses = liens.filter((l) => !PAGES_A_CREER.includes(l.chemin) && !adresseExiste(l.chemin, existantes));
    expect(casses.map(dire)).toEqual([]);
  });

  it("chaque lien vers un article du blog mène à un article publié", () => {
    const articles = BLOG_ARTICLES.map((a) => `/blog/${a.slug}`);
    const casses = liens.filter(
      (l) => /^\/blog\/[^/*]+$/.test(l.chemin) && !existantes.includes(l.chemin) && !articles.includes(l.chemin),
    );
    expect(casses.map(dire)).toEqual([]);
  });

  it("les pages à créer manquent encore", () => {
    expect(PAGES_A_CREER.filter((p) => adresseExiste(p, existantes))).toEqual([]);
  });
});

describe("lecture des adresses", () => {
  const chemins = (source: string) => adressesInternes(source).map((a) => a.chemin);

  it.each([
    ['<Link href="/stats">', "/stats"],
    ["<Link href={connecte ? `/a-propos` : \"/x\"}>", "/a-propos"],
    ["router.push(`/auth/connexion?redirect=/abonnements&plan=${plan.id}`)", "/auth/connexion"],
    ['redirect("/auth/connexion?redirect=/espace-membre");', "/auth/connexion"],
    ['NextResponse.redirect(new URL("/connexion", request.url))', "/connexion"],
    ["redirectTo: `${window.location.origin}/nouveau-mot-de-passe`,", "/nouveau-mot-de-passe"],
    ['<a href="${APP_URL}/abonnements" style="">', "/abonnements"],
    ["voir https://x.fr puis \"https://www.elite-turf.fr/blog/a#b\"", "/blog/a"],
    ["texte [le quinté](/quinte-plus) du jour", "/quinte-plus"],
    ['fetch(\n  "/api/stats")', "/api/stats"],
    ["href={`/blog/${a.slug}/`}", "/blog/*"],
    ['permanentRedirect("/auth/connexion")', "/auth/connexion"],
    ['`${(process.env.NEXT_PUBLIC_APP_URL || "https://www.elite-turf.fr")}/abonnements`', "/abonnements"],
    ['APP_URL + "/pronostics"', "/pronostics"],
    ['link("Les résultats", "/performances")', "/performances"],
    ["return `/admin/courses?${suite}`", "/admin/courses"],
  ])("voit %s", (source, attendu) => expect(chemins(source)[0]).toBe(attendu));

  it("voit les deux branches d'un choix et donne la ligne", () => {
    expect(adressesInternes('\n<Link href={a ? "/x1" : "/x2"}>')).toEqual([{ chemin: "/x1", ligne: 2 }, { chemin: "/x2", ligne: 2 }]);
  });

  it.each(['texte.replace(/"/g, "")', 'className="a/b"', '"https://autre.fr/page"', '// avant : href="/auth/connexion"', '/* "/stats" */', "revalidatePath(`/admin/courses/${id}`)"])(
    "ignore %s", (source) => expect(chemins(source)).toEqual([]));

  it("un commentaire ne décale pas les lignes", () => {
    expect(adressesInternes('/* a\n b */\n// c\nhref="/x1"')).toEqual([{ chemin: "/x1", ligne: 4 }]);
  });

  it("une page se reconnaît à son fichier", () => {
    expect(adresseDuFichier("app/(auth)/connexion/page.tsx")).toBe("/connexion");
    expect(adresseDuFichier("app/(public)/page.tsx")).toBe("/");
    expect(adresseDuFichier("app/auth/callback/route.ts")).toBe("/auth/callback");
    expect(adresseDuFichier("app/(public)/blog/[slug]/page.tsx")).toBe("/blog/[slug]");
    expect(adresseDuFichier("app/sitemap.ts")).toBe("/sitemap.xml");
    expect(adresseDuFichier("app/(auth)/layout.tsx")).toBeNull();
    expect(adresseDuFichier("components/page.tsx")).toBeNull();
  });

  it.each([
    ["/connexion", true], ["/auth/connexion", false], ["/connexion/x", false], ["/blog/mon-article", true], ["/blog/*", true],
    ["/blog", false], ["/connexion*", true], ["/pays-*", true], ["/pays-mali", true], ["/docs/a/b", true], ["/docs", false],
    ["/compte/*", false], ["/img/*", true],
  ])("%s existe : %s", (chemin, attendu) =>
    expect(adresseExiste(chemin, ["/connexion", "/blog/[slug]", "/pays-mali", "/docs/[...suite]", "/compte/profil", "/img/a.jpg"])).toBe(attendu));
});
