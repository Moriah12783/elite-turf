/**
 * GET /api/cron/pronostic-gratuit — 9h45 UTC (elite-turf-crons).
 *
 * Publie un pronostic GRATUIT (Tiercé, 5 mieux cotés) s'il n'y en a pas déjà un.
 * Course permise : jouable à la LONACI, kiosque encore ouvert, jamais le Quinté+.
 * Sans course permise ou sans 5 cotes PMU, rien n'est publié : jamais de sélection inventée.
 */
import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { logCronStart } from "@/lib/cron-logger";
import { gratuitDuJour, preparerGratuit } from "@/lib/pronostic-gratuit-data";
import { todayParisISO } from "@/lib/paris-date";
import { requeteInterne, lireReponse } from "@/lib/http/requete-interne";
import { POST as publierPronosticGratuit } from "@/app/api/admin/pronostic-gratuit/route";

export const dynamic = "force-dynamic";

const CRON_SECRET = process.env.CRON_SECRET || "";
// NB : plus d'URL publique ici. La publication passe par un appel EN PROCESSUS
// au handler admin — voir lib/http/requete-interne.ts pour le pourquoi.

export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization") || "";
  if (CRON_SECRET && auth !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const logger = logCronStart("pronostic-gratuit");

  try {
    const supabase = createServiceClient();
    const today    = todayParisISO();

    const dejaPublie = await gratuitDuJour(supabase, today);
    if (dejaPublie) {
      await logger.finish("skip", { reason: "Pronostic gratuit déjà publié aujourd'hui", id: dejaPublie });
      return NextResponse.json({ ok: true, skipped: true, reason: "already_published" });
    }

    const { course: best, selection, analyse, score, nbCourses } = await preparerGratuit(supabase, today, Date.now());
    if (!best) {
      await logger.finish("skip", { reason: "Aucune course Tiercé jouable à la LONACI hors Quinté+" });
      return NextResponse.json({ ok: true, skipped: true, reason: "no_course" });
    }
    if (!selection.length) {
      await logger.finish("skip", { reason: "Moins de 5 cotes PMU : rien n'est inventé", courses: nbCourses });
      return NextResponse.json({ ok: true, skipped: true, reason: "no_cotes" });
    }

    // ── Publier via le handler admin, EN PROCESSUS ────────────────────
    // ⚠️ Surtout pas un `fetch` vers l'URL publique : un Worker Cloudflare qui
    // appelle son propre nom d'hôte reboucle sur l'edge et reçoit une page
    // « error code: 522 » en quelques centaines de millisecondes. C'est ce qui
    // a empêché TOUTE publication du pronostic gratuit du 28/07 au 02/08/2026.
    const res = await publierPronosticGratuit(
      requeteInterne("/api/admin/pronostic-gratuit", {
        course_id:     best.id,
        selection,
        analyse_courte: analyse,
        confiance:     "MOYEN",
      }),
    );

    const { ok, statut, donnees, texte } = await lireReponse(res);

    if (!ok) {
      const erreur = donnees?.error ?? texte ?? `HTTP ${statut}`;
      await logger.finish("failure", { error: erreur, statut, course: best.libelle });
      return NextResponse.json({ error: erreur }, { status: 500 });
    }
    const data = donnees;

    await logger.finish("success", {
      pronostic_id: data.pronostic_id,
      course:       best.libelle,
      hippodrome:   best.hippodrome?.nom,
      selection,
      score,
    });

    return NextResponse.json({ ok: true, pronostic_id: data.pronostic_id, course: best.libelle });

  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erreur inconnue";
    await logger.finish("failure", { error: msg });
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
