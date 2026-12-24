import Link from "next/link";
import Image from "next/image";
import { Clock, MapPin, Users, ChevronRight, Calendar, Globe2 } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/server";
import { resolveAfrique } from "@/lib/pmu-api";
import { estReserve } from "@/lib/pronostics/niveau";
import { isCourseEligible, hasPariNational, isCourseVedette } from "@/lib/turf/course-eligibility";

const CATEGORIE_COLORS: Record<string, string> = {
  PLAT:     "bg-blue-500/10 text-blue-400 border-blue-500/20",
  TROT:     "bg-purple-500/10 text-purple-400 border-purple-500/20",
  OBSTACLE: "bg-orange-500/10 text-orange-400 border-orange-500/20",
};

const ALL_IMAGES = [
  "/images/heroes/hero-courses.jpg",
  "/images/heroes/hero-pronostics.jpg",
  "/images/heroes/hero-performances.jpg",
  "/images/heroes/hero-a-propos.jpg",
  "/images/heroes/hero-legal.jpg",
  "/images/heroes/hero-guide.jpg",
  "/images/heroes/hero-blog.jpg",
  "/images/heroes/hero-abonnements.jpg",
  "/images/heroes/hero-contact.jpg",
];

// idx assure qu'on n'affiche jamais 2 fois la même image dans la grille (max 3 cartes)
function hippoImage(nom: string, idx: number = 0): string {
  const n = nom.toLowerCase();
  let seed = 0;
  if (n.includes("vincenn"))                                            seed = 1;
  else if (n.includes("longchamp"))                                     seed = 0;
  else if (n.includes("saint-cloud") || n.includes("saint cloud"))      seed = 2;
  else if (n.includes("chantilly"))                                     seed = 3;
  else if (n.includes("abidjan") || n.includes("dakar") || n.includes("marrakech") || n.includes("casabl")) seed = 5;
  else if (n.includes("deauville") || n.includes("la teste") || n.includes("clairef")) seed = 6;
  else if (n.includes("fontaine") || n.includes("maisons") || n.includes("compiegne") || n.includes("compiègne")) seed = 7;
  else if (n.includes("lyon") || n.includes("parilly") || n.includes("bordeaux") || n.includes("toulouse")) seed = 8;
  else seed = n.charCodeAt(0) % ALL_IMAGES.length;
  return ALL_IMAGES[(seed + idx) % ALL_IMAGES.length];
}

/** Retourne l'heure Paris en minutes depuis minuit (gère DST) */
function getNowParisMins(): number {
  const fmt = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hour12: false,
  });
  const parts = fmt.formatToParts(new Date());
  const h = parseInt(parts.find(p => p.type === "hour")!.value);
  const m = parseInt(parts.find(p => p.type === "minute")!.value);
  return h * 60 + m;
}

/** Retourne true si la course est terminée (départ > 40 min passé) */
function isCourseFinished(heureDepart: string, nowMins: number): boolean {
  const [h, m] = (heureDepart || "23:59").substring(0, 5).split(":").map(Number);
  return nowMins - (h * 60 + m) > 40;
}

/** Retourne la date du jour en heure Paris (YYYY-MM-DD) */
function getTodayParis(): string {
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date()).split("/").reverse().join("-");
}

export default async function CoursesSection() {
  const supabase  = createServiceClient();
  const today     = getTodayParis();
  const nowMins   = getNowParisMins();

  const { data: rawCourses } = await supabase
    .from("courses")
    .select(`
      id, libelle, heure_depart, numero_reunion, numero_course,
      categorie, distance_metres, nb_partants, statut, paris_disponibles, nationale, jouable_afrique,
      hippodrome:hippodromes(nom, pays),
      pronostics(id, niveau_acces, publie)
    `)
    .eq("date_course", today)
    .order("heure_depart", { ascending: true })
    .limit(20);

  // Toutes les courses du jour avec paris disponibles (indépendamment du statut)
  const allAfrique = ((rawCourses || []) as any[])
    .filter((c: any) => Array.isArray(c.paris_disponibles) && c.paris_disponibles.length > 0)
    .filter((c: any) => {
      const h = Array.isArray(c.hippodrome) ? c.hippodrome[0] : c.hippodrome;
      return isCourseEligible({
        hippodromeNom: h?.nom,
        nbPartants:    c.nb_partants,
        aPronostic:    c.pronostics?.some((p: any) => p.publie),
        aPariNational: hasPariNational(c.paris_disponibles),
      });
    });

  // Courses à venir / en cours
  const upcoming = allAfrique.filter((c: any) => !isCourseFinished(c.heure_depart, nowMins));

  // Si des courses sont encore à venir → on les affiche, sinon → dernières du jour
  // Mise en avant : vedettes (+ pari national) d'abord, puis ordre horaire.
  const base = upcoming.length > 0 ? upcoming : allAfrique;
  const estVedette = (c: any) => isCourseVedette({
    hippodromeNom: (Array.isArray(c.hippodrome) ? c.hippodrome[0] : c.hippodrome)?.nom,
    aPariNational: hasPariNational(c.paris_disponibles),
  });
  const courses = [...base].sort((a, b) => Number(estVedette(b)) - Number(estVedette(a))).slice(0, 3);

  const header = (
    <div className="flex items-center justify-between mb-10">
      <div>
        <div className="flex items-center gap-2 mb-2">
          <Calendar className="w-5 h-5 text-gold-primary" />
          <span className="text-gold-light text-sm font-medium uppercase tracking-wider">
            Aujourd&apos;hui
          </span>
        </div>
        <h2 className="font-serif text-2xl sm:text-3xl font-bold text-text-primary">
          Programme des Courses
        </h2>
      </div>
      <Link
        href="/programme"
        className="hidden sm:flex items-center gap-1 text-gold-primary hover:text-gold-light text-sm font-medium transition-colors"
      >
        Tout voir <ChevronRight className="w-4 h-4" />
      </Link>
    </div>
  );

  // Aucune course aujourd'hui → état vide
  if (!courses.length) {
    return (
      <section className="py-16 sm:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {header}
          <div className="card-base p-10 text-center">
            <Globe2 className="w-10 h-10 text-gold-primary mx-auto mb-3 opacity-60" />
            <p className="text-text-secondary text-sm">
              Le programme des courses sera disponible à partir de 8h00 (heure de Paris).
            </p>
            <Link
              href="/courses"
              className="mt-4 inline-flex items-center gap-1 text-gold-primary text-sm font-medium hover:text-gold-light transition-colors"
            >
              Voir toutes les courses <ChevronRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </section>
    );
  }

  // Toutes terminées → afficher un bandeau discret
  const allFinished = upcoming.length === 0 && allAfrique.length > 0;

  return (
    <section className="py-16 sm:py-20">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {header}

        {/* Bandeau "toutes terminées" */}
        {allFinished && (
          <div className="mb-5 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-bg-elevated border border-border text-text-muted text-sm">
            <span className="w-2 h-2 rounded-full bg-text-muted flex-shrink-0" />
            Toutes les courses du jour sont terminées — résultats ci-dessous.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
          {courses.map((course: any, idx: number) => {
            const hipNom     = course.hippodrome?.nom || "Hippodrome";
            const pays       = course.hippodrome?.pays || "France";
            const nationale  = resolveAfrique(course).nationaleLabel;
            // Un gratuit prime sur un payant de la même course : il est ouvert à tous.
            const publies     = (course.pronostics || []).filter((p: any) => p.publie);
            const pronoPublie = publies.find((p: any) => !estReserve(p)) ?? publies[0];
            const numero     = `R${course.numero_reunion}C${course.numero_course}`;
            const heure      = (course.heure_depart || "").substring(0, 5);

            return (
              <Link
                key={course.id}
                href={`/courses`}
                className="card-base overflow-hidden group cursor-pointer flex flex-col"
              >
                {/* Image hippodrome */}
                <div className="relative overflow-hidden h-32 rounded-t-xl">
                  <Image
                    src={hippoImage(hipNom, idx)}
                    alt={hipNom}
                    fill
                    sizes="(max-width: 768px) 100vw, 33vw"
                    loading="lazy"
                    className="object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-bg-card via-bg-card/20 to-transparent rounded-t-xl" />

                  {/* Heure */}
                  <div className="absolute top-3 right-3 flex items-center gap-1.5 px-2.5 py-1.5 bg-bg-primary/80 backdrop-blur-sm border border-gold-primary/30 rounded-full">
                    <Clock className="w-3 h-3 text-gold-primary" />
                    <span className="text-gold-light font-semibold text-xs">{heure}</span>
                  </div>

                  {/* Numéro de course */}
                  <div className="absolute top-3 left-3 px-2 py-1 bg-bg-primary/80 backdrop-blur-sm border border-border/60 rounded-md">
                    <span className="text-text-muted text-xs font-mono">{numero}</span>
                  </div>

                  {/* Badge pronostic */}
                  {pronoPublie && (
                    <div className="absolute bottom-3 left-3">
                      <span className={`text-xs px-2.5 py-1 rounded-full font-semibold backdrop-blur-sm ${
                        pronoPublie.niveau_acces === "GRATUIT"
                          ? "bg-status-win/80 text-white border border-status-win/40"
                          : "bg-gold-primary/80 text-bg-primary border border-gold-primary/40"
                      }`}>
                        {pronoPublie.niveau_acces === "GRATUIT" ? "✓ Pronostic gratuit" : "★ Pronostic Premium"}
                      </span>
                    </div>
                  )}
                </div>

                {/* Contenu texte */}
                <div className="p-5 flex flex-col flex-1">
                  <div className="flex items-center gap-1.5 mb-2">
                    <MapPin className="w-3.5 h-3.5 text-text-muted flex-shrink-0" />
                    <span className="text-text-secondary text-xs">
                      {hipNom}
                      <span className="text-text-muted"> · {pays}</span>
                    </span>
                  </div>

                  <h3 className="font-serif font-semibold text-text-primary text-base mb-3 group-hover:text-gold-light transition-colors leading-snug">
                    {course.libelle}
                  </h3>

                  <div className="flex items-center flex-wrap gap-2 mb-4">
                    <span className={`text-xs px-2 py-0.5 rounded-full border ${CATEGORIE_COLORS[course.categorie] || "bg-gray-500/10 text-gray-400 border-gray-500/20"}`}>
                      {course.categorie || "PLAT"}
                    </span>
                    {course.distance_metres > 0 && (
                      <span className="text-xs text-text-muted">{course.distance_metres}m</span>
                    )}
                    {nationale && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                        🌍 {nationale.split(" — ")[0]}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-3 mt-auto border-t border-border/50">
                    <div className="flex items-center gap-1 text-text-muted text-xs">
                      <Users className="w-3.5 h-3.5" />
                      {course.nb_partants || "?"} partants
                    </div>
                    {!pronoPublie && (
                      <span className="text-xs text-text-muted italic">Pronostic en cours…</span>
                    )}
                  </div>
                </div>
              </Link>
            );
          })}
        </div>

        {/* Mobile — voir tout */}
        <div className="mt-6 sm:hidden">
          <Link
            href="/programme"
            className="flex items-center justify-center gap-2 w-full py-3 border border-border hover:border-gold-primary/30 rounded-xl text-text-secondary hover:text-text-primary text-sm font-medium transition-all"
          >
            Voir tout le programme <ChevronRight className="w-4 h-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}
