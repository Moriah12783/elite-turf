import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { APP_URL, sendEmailBatch } from "@/lib/email";
import { entetesDesabonnement } from "@/lib/email/desabonnement";
import { lireListeNewsletter } from "@/lib/email/destinataires-newsletter";
import { templateNewsletterLancement } from "@/lib/email/templates/newsletter-lancement";
import { PROMO } from "@/lib/promo";

async function isAdmin(): Promise<boolean> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return false;
  const adminClient = createServiceClient();
  const { data: profile } = await adminClient
    .from("profiles").select("role").eq("id", user.id).single();
  return profile?.role === "ADMIN";
}

/** Règle commune aux deux newsletters. null = liste illisible, donc aucun envoi. */
async function collectDestinataires() {
  try {
    return (await lireListeNewsletter(createServiceClient(), APP_URL)).destinataires;
  } catch (erreur) {
    console.error("[Newsletter Lancement] liste illisible", erreur);
    return null;
  }
}

const listeIllisible = () => NextResponse.json(
  { error: "La liste des destinataires n'a pas pu être lue : aucun e-mail n'est parti. Réessayez." },
  { status: 503 },
);

export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ error: "Accès refusé" }, { status: 403 });

  const destinataires = await collectDestinataires();
  if (!destinataires) return listeIllisible();
  return NextResponse.json({
    mode:   "dry-run",
    total:  destinataires.length,
    promo:  { reduction: `${PROMO.reductionPct}%`, code: PROMO.code, expire: PROMO.dateExpiration },
    apercu: destinataires.slice(0, 5).map(d => ({ email: d.email, prenom: d.prenom })),
  });
}

export async function POST(req: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Accès refusé" }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const numeroEdition = body?.numeroEdition ?? 1;

  const destinataires = await collectDestinataires();
  if (!destinataires) return listeIllisible();
  if (!destinataires.length) return NextResponse.json({ message: "Aucun destinataire trouvé", envoyes: 0 });

  // Prepare tous les emails (rendering + payload) puis batch send avec throttling
  // unifié via sendEmailBatch. Rate par défaut = 5/sec → safe pour Resend Pro.
  const payloads = destinataires.map((dest) => {
    const { subject, html } = templateNewsletterLancement({
      prenom:         dest.prenom,
      numeroEdition,
      reductionPct:   PROMO.reductionPct,
      dateExpiration: PROMO.dateExpiration,
      codePromo:      PROMO.code,
      lienDesabonnement: dest.lienDesabonnement,
    });
    return {
      to: dest.email, subject, html,
      headers: entetesDesabonnement(dest.lienDesabonnement),
      meta: { prenom: dest.prenom },
    };
  });

  const result = await sendEmailBatch(payloads);

  const echecs = result.details
    .filter((d) => !d.ok)
    .map((d) => ({ email: d.email, raison: d.error || "Refusé par Resend" }));

  console.log(`[Newsletter Lancement] Envoyés: ${result.sent}/${result.total} en ${result.duration_ms}ms, Échecs: ${result.failed}`);
  if (echecs.length) console.error("[Newsletter Lancement] Échecs:", echecs);

  return NextResponse.json({
    mode:    "envoi-reel",
    total:   result.total,
    envoyes: result.sent,
    echecs:  result.failed,
    duration_ms:    result.duration_ms,
    details_echecs: echecs,
  });
}
