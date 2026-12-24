"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw, X } from "lucide-react";

interface Props {
  /** Date de fin (ISO) jusqu'à laquelle l'accès reste actif après annulation, ou null (accès expiré). */
  dateFin: string | null;
  /** Ce qui va se passer si le membre ne fait rien. */
  situation: string;
}

export default function AnnulerRenouvellement({ dateFin, situation }: Props) {
  const [confirming, setConfirming] = useState(false);
  const [loading, setLoading]       = useState(false);
  const [done, setDone]             = useState(false);
  const [error, setError]           = useState<string | null>(null);
  const router                      = useRouter();

  const dateFinFmt = dateFin
    ? new Date(dateFin).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })
    : null;

  async function handleCancel() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/abonnement/annuler-renouvellement", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Une erreur est survenue.");
        setLoading(false);
        return;
      }
      setDone(true);
      setConfirming(false);
      // Accès expiré : la page rechargée n'aurait plus rien à dire, on garde la confirmation.
      if (dateFin) router.refresh();
    } catch {
      setError("Erreur réseau. Réessayez.");
    }
    setLoading(false);
  }

  return (
    <div className="p-4 rounded-xl bg-gold-faint border border-gold-primary/20">
      {done ? (
        <p className="text-status-win text-sm">
          ✓ Renouvellement annulé. Votre carte ne sera plus débitée.
          {dateFinFmt && ` Votre accès reste actif jusqu'au ${dateFinFmt}.`}
        </p>
      ) : (
        <>
          <p className="text-text-primary text-sm font-semibold flex items-center gap-1.5">
            <RefreshCw className="w-3.5 h-3.5 text-gold-primary" />
            Renouvellement automatique activé
          </p>
          <p className="text-text-muted text-xs mt-0.5 mb-2">{situation} Annulable à tout moment, sans frais.</p>

          {!confirming ? (
            <button
              onClick={() => setConfirming(true)}
              className="text-text-muted hover:text-status-loss text-xs underline underline-offset-2 transition-colors"
            >
              Annuler le renouvellement automatique
            </button>
          ) : (
            <div className="space-y-2">
              <p className="text-text-secondary text-xs">
                Confirmer l&apos;annulation ?{" "}
                {dateFinFmt ? `Vous gardez l'accès jusqu'au ${dateFinFmt}, sans nouveau prélèvement.` : "Votre carte ne sera plus débitée."}
              </p>
              <div className="flex gap-2">
                <button
                  onClick={handleCancel}
                  disabled={loading}
                  className="px-3 py-1.5 bg-status-loss/10 hover:bg-status-loss/20 border border-status-loss/30 text-status-loss text-xs font-semibold rounded-lg transition-colors disabled:opacity-60 flex items-center gap-1.5"
                >
                  {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
                  Oui, annuler
                </button>
                <button
                  onClick={() => setConfirming(false)}
                  disabled={loading}
                  className="px-3 py-1.5 bg-bg-elevated hover:bg-bg-hover border border-border text-text-secondary text-xs font-semibold rounded-lg transition-colors disabled:opacity-60"
                >
                  Garder
                </button>
              </div>
              {error && <p className="text-status-loss text-xs">{error}</p>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
