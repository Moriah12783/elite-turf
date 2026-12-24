import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { APP_URL } from "@/lib/email";
import { compterSegments, lireListeNewsletter } from "@/lib/email/destinataires-newsletter";

/**
 * GET /api/newsletter/counts
 * Nombre de destinataires par segment, avec la MÊME règle que les envois :
 * le chiffre affiché avant de confirmer est celui des e-mails qui partiront.
 */
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const adminClient = createServiceClient();
  const { data: profile } = await adminClient
    .from("profiles").select("role").eq("id", user.id).single();
  if (!profile || profile.role !== "ADMIN") {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }

  try {
    const { destinataires, desabonnes } = await lireListeNewsletter(adminClient, APP_URL);
    return NextResponse.json({ ...compterSegments(destinataires), desabonnes });
  } catch (erreur) {
    console.error("[Newsletter] compteur illisible", erreur);
    return NextResponse.json({ error: "Liste des destinataires illisible" }, { status: 503 });
  }
}
