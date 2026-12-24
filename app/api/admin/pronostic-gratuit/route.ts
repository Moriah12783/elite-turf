/**
 * POST /api/admin/pronostic-gratuit
 *
 * Crée et publie le pronostic gratuit du jour (Tiercé, 5 chevaux, GRATUIT).
 * Appelé par la page admin uniquement : aucune publication automatique.
 *
 * Body : { course_id, selection: number[], analyse_courte, confiance }
 * confiance : FAIBLE, MOYEN, ELEVE ou TRES_ELEVE (MOYEN si absent).
 */
import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { requireAdminAuth } from "@/lib/auth/checkAdminAuth";
import { confianceValide, selectionValide } from "@/lib/pronostic-gratuit";
import { coursePermise, gratuitDuJour } from "@/lib/pronostic-gratuit-data";

// ── POST : créer le pronostic gratuit ───────────────────────────────────────

export async function POST(req: NextRequest) {
  // 🔒 Auth admin : Bearer CRON_SECRET OU session admin (cookie)
  const authError = await requireAdminAuth(req);
  if (authError) return authError;

  const body = await req.json();
  const { course_id, selection, analyse_courte } = body;
  const confiance = confianceValide(body.confiance ?? "MOYEN");

  if (!course_id || !Array.isArray(selection) || selection.length === 0 || !analyse_courte) {
    return NextResponse.json({ error: "Données manquantes" }, { status: 400 });
  }
  if (!confiance) {
    return NextResponse.json({ error: "Confiance inconnue (FAIBLE, MOYEN, ELEVE ou TRES_ELEVE)" }, { status: 400 });
  }

  const supabase = createServiceClient();

  // Tout est relu au moment de publier : la page admin a pu rester ouverte des heures.
  try {
    const permise = await coursePermise(supabase, course_id, Date.now());
    if (!permise) {
      return NextResponse.json({ error: "Course non permise : kiosque fermé, Quinté+, hors LONACI ou annulée" }, { status: 409 });
    }
    if (!selectionValide(selection, permise.partants)) {
      return NextResponse.json({ error: "Il faut 3 à 5 chevaux, tous partants. Un cheval choisi est peut-être devenu non-partant : rechargez la page" }, { status: 400 });
    }
    if (await gratuitDuJour(supabase, permise.course.date_course)) {
      return NextResponse.json({ error: "Un pronostic gratuit est déjà publié pour cette journée" }, { status: 409 });
    }
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Lecture impossible" }, { status: 500 });
  }

  const { data, error } = await supabase
    .from("pronostics")
    .insert({
      course_id,
      niveau_acces:    "GRATUIT",
      type_pari:       "TIERCE",
      selection,
      confiance,
      analyse_courte,
      analyse_texte:   null,
      resultat:        "EN_ATTENTE",
      publie:          true,
      date_publication: new Date().toISOString(),
      nb_vues:         0,
      nb_likes:        0,
    })
    .select("id")
    .single();

  if (error) {
    console.error("[pronostic-gratuit] Erreur insertion:", error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  console.log(`[pronostic-gratuit] Publié — id: ${data.id} — course: ${course_id}`);
  return NextResponse.json({ ok: true, pronostic_id: data.id });
}
