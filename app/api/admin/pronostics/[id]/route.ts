import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { createServiceClient } from "@/lib/supabase/server";
import { requireAdminAuth } from "@/lib/auth/checkAdminAuth";
import { neuviemeValide } from "@/lib/pronostics/complement";

/**
 * PATCH /api/admin/pronostics/[id]
 * Mise à jour d'un pronostic via service client (bypass RLS).
 * Protégé par vérification du rôle ADMIN (Bearer CRON_SECRET OU session admin).
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  // 🔒 Auth admin obligatoire — avant cette PR, le commentaire affirmait
  // "Protégé par vérification du rôle ADMIN" mais le code ne checkait rien.
  const authError = await requireAdminAuth(req);
  if (authError) return authError;

  try {
    const supabase = createServiceClient();
    const body = await req.json();

    // ⚠️ Allow-list : un champ absent d'ICI **et** de l'objet .update() plus bas
    // est ignoré SILENCIEUSEMENT (pas d'erreur, pas de toast, colonne inchangée).
    // Toujours modifier les deux endroits.
    const {
      course_id, niveau_acces, type_pari, confiance,
      analyse_courte, analyse_texte, selection, selection_detail, publie,
      resultat, date_publication, neuvieme_cheval, lisibilite,
    } = body;

    // Validation minimale
    if (!course_id || !selection?.length || !analyse_courte) {
      return NextResponse.json(
        { error: "Champs obligatoires manquants" },
        { status: 400 }
      );
    }

    const { error } = await supabase
      .from("pronostics")
      .update({
        course_id,
        niveau_acces,
        type_pari,
        confiance,
        analyse_courte,
        analyse_texte,
        selection,
        // `undefined` (client qui n'envoie pas le champ) → on ne touche pas la
        // colonne ; `null` (rien de qualifié) → on l'efface volontairement.
        ...(selection_detail === undefined ? {} : { selection_detail }),
        // 9e cheval : ELITE seulement, jamais un cheval de la sélection (→ null).
        // Le formulaire n'envoie le champ que si la colonne existe en base.
        ...(neuvieme_cheval === undefined ? {} : { neuvieme_cheval: neuviemeValide(neuvieme_cheval, selection, niveau_acces) }),
        // Lisibilité : décrit la course, l'éditeur peut seulement la vider (course changée, pronostic gratuit).
        ...(lisibilite === null ? { lisibilite: null } : {}),
        publie,
        resultat,
        date_publication,
        updated_at: new Date().toISOString(),
      })
      .eq("id", params.id);

    if (error) {
      console.error("[PATCH /api/admin/pronostics] Supabase error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Invalider le cache Next.js pour que les pages admin reflètent les changements
    revalidatePath("/admin/pronostics");
    revalidatePath(`/admin/pronostics/${params.id}/modifier`);
    revalidatePath("/pronostics");

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("[PATCH /api/admin/pronostics] Unexpected error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/**
 * DELETE /api/admin/pronostics/[id]
 * Protégé par vérification du rôle ADMIN (Bearer CRON_SECRET OU session admin).
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  // 🔒 Auth admin obligatoire
  const authError = await requireAdminAuth(req);
  if (authError) return authError;

  try {
    const supabase = createServiceClient();
    const { error } = await supabase.from("pronostics").delete().eq("id", params.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    revalidatePath("/admin/pronostics");
    revalidatePath("/pronostics");
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
