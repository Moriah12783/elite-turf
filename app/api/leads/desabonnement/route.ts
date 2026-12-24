/**
 * /api/leads/desabonnement?id=<uuid du contact>   (relances J+2 / J+5, newsletter)
 * /api/leads/desabonnement?t=<jeton du compte>    (newsletter, abonné sans fiche contact)
 *
 * GET  = page de confirmation, ne change rien.
 * POST = désabonnement réel : bouton de la page, ou bouton « Se désabonner » de
 *        la messagerie (en-tête List-Unsubscribe-Post, RFC 8058).
 *
 * Le jeton n'est pas devinable. Le désabonnement vaut pour l'adresse, côté
 * contact et côté compte : voir lib/email/desabonnement.ts.
 */

import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { cheminDesabonnement, desabonner, lireJeton } from "@/lib/email/desabonnement";

export const dynamic = "force-dynamic";

const MSG_INVALIDE = "Ce lien de désabonnement n'est pas valide. Écrivez à contact@elite-turf.fr et nous vous désabonnerons.";
const MSG_ERREUR   = "Une erreur s'est produite : vous n'êtes pas encore désabonné. Réessayez plus tard ou écrivez à contact@elite-turf.fr.";
const MSG_OK       = "Vous êtes désabonné : vous ne recevrez plus nos newsletters, rappels et offres par e-mail. Si vous avez un compte, les messages liés à ce compte ou à votre abonnement continuent d'arriver.";

function page(message: string, status: number): NextResponse {
  const html = `<!DOCTYPE html>
<html lang="fr"><head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Désabonnement — Elite Turf</title>
</head>
<body style="margin:0;background:#F3F4F6;font-family:'Helvetica Neue',Arial,sans-serif;">
  <div style="max-width:480px;margin:60px auto;background:#fff;border:1px solid #E5E7EB;border-radius:12px;padding:32px;text-align:center;">
    <p style="font-family:Georgia,serif;font-size:22px;font-weight:700;margin:0 0 8px;color:#C9A84C;">ELITE <span style="color:#1E3A5F;">TURF</span></p>
    <p style="color:#1F2937;font-size:15px;line-height:1.6;margin:16px 0 0;">${message}</p>
    <a href="https://www.elite-turf.fr" style="display:inline-block;margin-top:24px;color:#C9A84C;font-weight:700;text-decoration:none;">Retour sur Elite Turf →</a>
  </div>
</body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

function confirmPage(action: string): NextResponse {
  const html = `<!DOCTYPE html>
<html lang="fr"><head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Désabonnement — Elite Turf</title>
</head>
<body style="margin:0;background:#F3F4F6;font-family:'Helvetica Neue',Arial,sans-serif;">
  <div style="max-width:480px;margin:60px auto;background:#fff;border:1px solid #E5E7EB;border-radius:12px;padding:32px;text-align:center;">
    <p style="font-family:Georgia,serif;font-size:22px;font-weight:700;margin:0 0 8px;color:#C9A84C;">ELITE <span style="color:#1E3A5F;">TURF</span></p>
    <p style="color:#1F2937;font-size:15px;line-height:1.6;margin:16px 0 24px;">Confirmez que vous ne souhaitez plus recevoir nos newsletters, rappels et offres par e-mail.</p>
    <form method="POST" action="${action}" style="margin:0;">
      <button type="submit" style="display:inline-block;border:0;cursor:pointer;background:#C9A84C;color:#1E3A5F;font-weight:700;font-size:14px;padding:12px 28px;border-radius:10px;">Confirmer le désabonnement</button>
    </form>
    <a href="https://www.elite-turf.fr" style="display:inline-block;margin-top:20px;color:#9CA3AF;font-size:13px;text-decoration:none;">Annuler et retourner sur Elite Turf</a>
  </div>
</body></html>`;
  return new NextResponse(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

// GET = page de confirmation UNIQUEMENT. On ne mute pas l'état sur un GET pour
// éviter les désabonnements automatiques par les prefetchers/scanners de liens
// des messageries (Outlook SafeLinks, proxy Gmail, antivirus) qui suivent les GET.
export async function GET(req: NextRequest) {
  const jeton = lireJeton(req.nextUrl.searchParams);
  if (!jeton) return page(MSG_INVALIDE, 400);
  return confirmPage(cheminDesabonnement(jeton));
}

export async function POST(req: NextRequest) {
  const jeton = lireJeton(req.nextUrl.searchParams);
  if (!jeton) return page(MSG_INVALIDE, 400);

  try {
    const resultat = await desabonner(createServiceClient(), jeton);
    if (resultat === "ok") return page(MSG_OK, 200);
    if (resultat === "inconnu") return page(MSG_INVALIDE, 404);
    return page(MSG_ERREUR, 503);
  } catch (erreur) {
    console.error("[Désabonnement]", erreur);
    return page(MSG_ERREUR, 503);
  }
}
