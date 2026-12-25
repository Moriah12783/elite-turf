/**
 * Contrôle des liens internes : toute adresse écrite dans le code doit mener à
 * une page, une route ou un fichier qui existe.
 *
 * Pourquoi : « Se connecter pour souscrire » a mené à une page introuvable du
 * 24/03/2026 au 25/12/2026. Ni TypeScript ni le build ne vérifient une adresse
 * écrite en texte ; ce contrôle le fait (voir liens-internes.test.ts).
 */

const CALCUL = /\$\{(?:[^{}]|\{[^{}]*\})*\}/.source;

/**
 * Tout texte qui commence par « /mot », seul ou après le nom du site (écrit ou
 * calculé), et tout lien Markdown « ](/…) ». `revalidatePath` vide un cache : ce
 * n'est pas un lien.
 */
const ADRESSE = new RegExp(
  `(?<!revalidatePath\\()(?:["'\`]|\\]\\()(?:https:\\/\\/(?:www\\.)?elite-turf\\.fr|${CALCUL})?(\\/[a-z][\\w-](?:${CALCUL}|[^"'\`)\\s<>\\\\$])*)`,
  "g",
);

/** Les commentaires racontent souvent d'anciennes adresses. Effacés, sans décaler les lignes. */
const sansCommentaires = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\/|(^|[\s;{(,])\/\/[^\n]*/g, (tout, avant = "") =>
    avant + tout.slice(avant.length).replace(/[^\n]/g, " "));

export interface Adresse { chemin: string; ligne: number }

/** Adresses internes d'un fichier source. Une partie calculée (« ${…} ») devient « * ». */
export function adressesInternes(source: string): Adresse[] {
  const code = sansCommentaires(source);
  return Array.from(code.matchAll(ADRESSE), (m) => ({
    chemin: m[1].replace(new RegExp(CALCUL, "g"), "*").replace(/[?#].*$/, "").replace(/(.)\/$/, "$1"),
    ligne: code.slice(0, m.index).split("\n").length,
  }));
}

/** « app/(auth)/connexion/page.tsx » → « /connexion » ; null si le fichier n'est pas une page ni une route. */
export function adresseDuFichier(fichier: string): string | null {
  if (fichier === "app/sitemap.ts") return "/sitemap.xml";
  const m = /^app\/(.*?)\/?(?:page|route)\.tsx?$/.exec(fichier);
  if (!m) return null;
  return "/" + m[1].split("/").filter((s) => s && !/^\(.*\)$/.test(s)).join("/");
}

const segments = (chemin: string) => chemin.split("/").filter(Boolean);
const echapper = (texte: string) => texte.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

/**
 * Vrai si l'adresse mène à une route ou un fichier public. « [slug] » accepte une
 * valeur, « [...slug] » toute la suite. Une partie entièrement calculée (« * »)
 * demande une page « [slug] » ou un nom de fichier, pas une page fixe voisine.
 */
export function adresseExiste(chemin: string, existantes: string[]): boolean {
  const demande = segments(chemin);
  return existantes.some((route) => {
    const attendu = segments(route);
    const suite = attendu.findIndex((s) => s.startsWith("[..."));
    if (suite >= 0 ? demande.length <= suite : demande.length !== attendu.length) return false;
    return (suite >= 0 ? attendu.slice(0, suite) : attendu).every((s, i) => {
      if (/^\[.*\]$/.test(s)) return true;
      if (demande[i] === "*" && !/\.\w+$/.test(s)) return false;
      return new RegExp(`^${echapper(demande[i]).replace(/\*/g, ".*")}$`).test(s);
    });
  });
}
