/**
 * Page admin : Pronostic Gratuit du Jour
 *
 * Propose la meilleure course permise (Tiercé, jouable à la LONACI, hors Quinté+)
 * et ses 5 mieux cotés, favori d'abord. Sans 5 cotes PMU, aucun cheval n'est pré-sélectionné.
 * L'admin peut modifier la sélection et l'analyse avant de publier.
 */
import { createServiceClient } from "@/lib/supabase/server";
import { Gift, Zap } from "lucide-react";
import PronosticGratuitClient from "./PronosticGratuitClient";
import { gratuitDuJour, preparerGratuit } from "@/lib/pronostic-gratuit-data";
import { todayParisISO } from "@/lib/paris-date";

export const metadata = { title: "Pronostic Gratuit du Jour — Admin" };
export const dynamic  = "force-dynamic";

export default async function PronosticGratuitPage() {
  const supabase = createServiceClient();
  const today    = todayParisISO();

  const existant = await gratuitDuJour(supabase, today);
  if (existant) {
    return (
      <div className="space-y-6">
        <Header />
        <PronosticGratuitClient
          alreadyPublished
          pronosticId={existant}
          course={null}
          partants={[]}
          selection={[]}
          analyse=""
          noCoursesToday={false}
        />
      </div>
    );
  }

  const { course, partants, selection, analyse, score, nbCourses } = await preparerGratuit(supabase, today, Date.now());

  if (!course) {
    return (
      <div className="space-y-6">
        <Header />
        <PronosticGratuitClient
          alreadyPublished={false}
          course={null}
          partants={[]}
          selection={[]}
          analyse=""
          noCoursesToday
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Header score={score ?? undefined} coursesCount={nbCourses} />
      <PronosticGratuitClient
        alreadyPublished={false}
        course={course}
        partants={partants}
        selection={selection}
        analyse={analyse}
        noCoursesToday={false}
      />
    </div>
  );
}

function Header({ score, coursesCount }: { score?: number; coursesCount?: number }) {
  return (
    <div>
      <div className="flex items-center gap-3 mb-1">
        <h1 className="font-serif text-2xl font-bold text-text-primary flex items-center gap-2">
          <Gift className="w-6 h-6 text-gold-primary" />
          Pronostic Gratuit du Jour
        </h1>
        <span className="px-3 py-1 bg-status-win/10 text-status-win border border-status-win/20 rounded-full text-xs font-bold">
          GRATUIT PUBLIC
        </span>
      </div>
      <p className="text-text-secondary text-sm">
        Tiercé 5 chevaux — visible par tous les visiteurs sans inscription.
        {coursesCount !== undefined && (
          <span className="text-text-muted ml-2">
            · {coursesCount} course{coursesCount > 1 ? "s" : ""} Tiercé permise{coursesCount > 1 ? "s" : ""} (LONACI, hors Quinté+)
            {score !== undefined && ` · Score sélection : ${score}`}
          </span>
        )}
      </p>
      <div className="mt-3 flex items-start gap-2 p-3 bg-gold-faint border border-gold-primary/20 rounded-xl">
        <Zap className="w-4 h-4 text-gold-primary flex-shrink-0 mt-0.5" />
        <p className="text-text-secondary text-xs leading-relaxed">
          Le cron publie automatiquement à <strong>9h45 GMT</strong> si aucun pronostic gratuit n&apos;est encore publié et si une course permise a au moins 5 cotes PMU.
          Vous pouvez publier manuellement ici avant cette heure — le cron détectera qu&apos;il est déjà publié et passera.
        </p>
      </div>
    </div>
  );
}
