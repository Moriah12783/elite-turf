"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Save, Send, Eye, EyeOff, CheckCircle2, XCircle } from "lucide-react";
import Link from "next/link";
import toast from "react-hot-toast";
import SelectionRolesEditor, { type SelectionRolesValue } from "@/components/admin/SelectionRolesEditor";
import { buildSelectionDetail, parseSelectionRoles } from "@/lib/pronostics/selection-detail";
import { ANALYSE_COURTE_MAX } from "@/lib/pronostics/analyse-courte";
import { libelleLisibilite, neuviemeValide, rangEnPlus } from "@/lib/pronostics/complement";

type CourseOption = {
  id: string;
  libelle: string;
  date_course: string;
  heure_depart: string;
  hippodrome: { nom: string } | null;
};

interface Props {
  pronostic: any;
  courses: CourseOption[];
}

export default function ModifierPronosticClient({ pronostic, courses }: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [selection, setSelection] = useState<number[]>(pronostic.selection || []);
  // Recharge la hiérarchie déjà stockée (y compris les rôles du pipeline, repris
  // verbatim) pour qu'un simple réenregistrement ne dégrade rien.
  const dejaStocke = parseSelectionRoles(pronostic.selection_detail);
  const [roles, setRoles] = useState<SelectionRolesValue>(() => dejaStocke);

  // 9e cheval montré à part (Elite). `undefined` = colonne absente de la base
  // (migration du 24/12/2026) : le champ est masqué et n'est pas envoyé.
  const colonneNeuvieme = pronostic.neuvieme_cheval !== undefined;
  const [neuvieme, setNeuvieme] = useState<string>(pronostic.neuvieme_cheval ? String(pronostic.neuvieme_cheval) : "");

  const [form, setForm] = useState({
    course_id: pronostic.course_id || "",
    niveau_acces: pronostic.niveau_acces || "GRATUIT",
    type_pari: pronostic.type_pari || "TIERCE",
    confiance: pronostic.confiance || "ELEVE",
    analyse_courte: pronostic.analyse_courte || "",
    analyse_texte: pronostic.analyse_texte || "",
    publie: pronostic.publie || false,
    resultat: pronostic.resultat || "EN_ATTENTE",
  });

  // La lisibilité décrit la course d'origine et ne va pas sur un pronostic gratuit.
  const garderLisibilite = form.course_id === (pronostic.course_id || "") && form.niveau_acces !== "GRATUIT";
  const lisibilite = garderLisibilite ? libelleLisibilite(pronostic.lisibilite) : null;

  const numeroNeuvieme = neuvieme.trim() === "" ? null : Number(neuvieme);
  const neuviemeDejaJoue = numeroNeuvieme !== null && selection.indexOf(numeroNeuvieme) !== -1;
  const neuviemeRefuse = form.niveau_acces === "ELITE" && numeroNeuvieme !== null && !neuviemeDejaJoue
    && neuviemeValide(numeroNeuvieme, selection, "ELITE") === null;

  const handleSave = async (publie: boolean) => {
    if (!form.course_id || selection.length === 0 || !form.analyse_courte) {
      toast.error("Remplissez tous les champs obligatoires");
      return;
    }
    if (colonneNeuvieme && neuviemeRefuse) {
      toast.error("Le cheval montré à part doit être un numéro de 1 à 30");
      return;
    }
    setLoading(true);
    const etaitBrouillon = !pronostic.publie; // brouillon → publié = première publication
    try {
      const res = await fetch(`/api/admin/pronostics/${pronostic.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          course_id: form.course_id,
          niveau_acces: form.niveau_acces,
          type_pari: form.type_pari,
          confiance: form.confiance,
          analyse_courte: form.analyse_courte,
          analyse_texte: form.analyse_texte,
          selection,
          selection_detail: buildSelectionDetail({
            selection,
            roles: roles.roles,
            pivot: roles.pivot,
            couple: roles.couple,
            // Réinjecte les noms déjà stockés : sans eux, un simple
            // réenregistrement les effacerait de la colonne.
            noms: dejaStocke.noms,
          }),
          ...(colonneNeuvieme ? { neuvieme_cheval: numeroNeuvieme } : {}),
          ...(pronostic.lisibilite && !garderLisibilite ? { lisibilite: null } : {}),
          publie,
          resultat: form.resultat,
          date_publication: publie ? new Date().toISOString() : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      // Notifier les abonnés uniquement lors de la 1ère publication (brouillon → publié)
      if (publie && etaitBrouillon) {
        fetch("/api/admin/pronostics/notifier", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pronosticId: pronostic.id }),
        }).then(async (res) => {
          const d = await res.json();
          if (d.sent > 0) toast.success(`📧 ${d.sent} abonné(s) notifié(s) par email`);
        }).catch(() => {/* non bloquant */});
      }

      toast.success(publie ? "Pronostic publié !" : "Modifications enregistrées");
      router.push("/admin/pronostics");
    } catch {
      toast.error("Erreur lors de l'enregistrement");
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm("Supprimer ce pronostic définitivement ?")) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/pronostics/${pronostic.id}`, { method: "DELETE" });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `HTTP ${res.status}`);
      }
      toast.success("Pronostic supprimé");
      router.push("/admin/pronostics");
    } catch {
      toast.error("Erreur lors de la suppression");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link href="/admin/pronostics" className="p-2 hover:bg-bg-card rounded-lg transition-colors text-text-muted">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="font-serif text-2xl font-bold text-text-primary">Modifier Pronostic</h1>
            <div className="flex items-center gap-2 mt-0.5">
              {form.publie ? (
                <span className="inline-flex items-center gap-1 text-status-win text-xs font-medium">
                  <Eye className="w-3 h-3" /> Publié
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-text-muted text-xs">
                  <EyeOff className="w-3 h-3" /> Brouillon
                </span>
              )}
            </div>
          </div>
        </div>
        <button
          onClick={handleDelete}
          disabled={loading}
          className="px-3 py-2 border border-status-loss/30 hover:border-status-loss/60 text-status-loss text-xs font-medium rounded-xl transition-colors"
        >
          Supprimer
        </button>
      </div>

      <div className="card-base p-6 space-y-6">

        {/* Course selector */}
        <div>
          <label className="block text-text-secondary text-sm font-medium mb-2">
            Course concernée <span className="text-status-loss">*</span>
          </label>
          <select
            value={form.course_id}
            onChange={(e) => {
              const course_id = e.target.value;
              setForm({ ...form, course_id });
              // Le 9e cheval appartient à sa course : vidé sur une autre, repris si on revient.
              setNeuvieme(course_id === (pronostic.course_id || "") && pronostic.neuvieme_cheval ? String(pronostic.neuvieme_cheval) : "");
            }}
            className="w-full px-4 py-3 bg-bg-elevated border border-border rounded-xl text-text-primary text-sm focus:outline-none focus:border-gold-primary transition-colors"
          >
            <option value="">Sélectionner une course…</option>
            {courses.map((c) => {
              const hip = (c.hippodrome as any)?.nom || "?";
              const heure = (c.heure_depart || "").substring(0, 5);
              const date = new Date(c.date_course + "T12:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
              return (
                <option key={c.id} value={c.id}>
                  {date} — {c.libelle} ({hip} {heure})
                </option>
              );
            })}
          </select>
          {form.course_id && !courses.find((c) => c.id === form.course_id) && (
            <p className="mt-1 text-text-muted text-xs">
              Course actuelle hors des 7 derniers jours — ID : <span className="font-mono">{form.course_id.substring(0, 8)}…</span>
            </p>
          )}
        </div>

        {/* Niveau + Type + Confiance */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-text-secondary text-sm font-medium mb-2">Niveau d&apos;accès</label>
            <select
              value={form.niveau_acces}
              onChange={(e) => setForm({ ...form, niveau_acces: e.target.value })}
              className="w-full px-4 py-3 bg-bg-elevated border border-border rounded-xl text-text-primary text-sm"
            >
              <option value="GRATUIT">🟢 Gratuit</option>
              <option value="STARTER">🔰 Starter</option>
              <option value="PRO">⭐ Pro</option>
              <option value="ELITE">👑 Elite</option>
            </select>
          </div>
          <div>
            <label className="block text-text-secondary text-sm font-medium mb-2">Type de pari</label>
            <select
              value={form.type_pari}
              onChange={(e) => setForm({ ...form, type_pari: e.target.value })}
              className="w-full px-4 py-3 bg-bg-elevated border border-border rounded-xl text-text-primary text-sm"
            >
              <option value="SIMPLE">Simple Gagnant</option>
              <option value="COUPLE">Couplé</option>
              <option value="TRIO">Trio</option>
              <option value="TIERCE">Tiercé</option>
              <option value="QUARTE">Quarté+</option>
              <option value="QUINTE_PLUS">Quinté+</option>
            </select>
          </div>
          <div>
            <label className="block text-text-secondary text-sm font-medium mb-2">Confiance</label>
            <select
              value={form.confiance}
              onChange={(e) => setForm({ ...form, confiance: e.target.value })}
              className="w-full px-4 py-3 bg-bg-elevated border border-border rounded-xl text-text-primary text-sm"
            >
              <option value="FAIBLE">⭐ Faible</option>
              <option value="MOYEN">⭐⭐ Moyen</option>
              <option value="ELEVE">⭐⭐⭐ Élevé</option>
              <option value="TRES_ELEVE">⭐⭐⭐⭐ Très élevé</option>
            </select>
          </div>
        </div>

        {/* Résultat */}
        <div>
          <label className="block text-text-secondary text-sm font-medium mb-2">Résultat de la course</label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { value: "EN_ATTENTE", label: "En attente",  classes: "border-border text-text-muted" },
              { value: "GAGNANT",    label: "✓ Gagnant",   classes: "border-status-win/40 text-status-win" },
              { value: "PARTIEL",    label: "~ Partiel",   classes: "border-status-partial/40 text-status-partial" },
              { value: "PERDANT",    label: "✗ Perdant",   classes: "border-status-loss/40 text-status-loss" },
            ].map((r) => (
              <button
                key={r.value}
                type="button"
                onClick={() => setForm({ ...form, resultat: r.value })}
                className={`px-3 py-2 border rounded-xl text-sm font-medium transition-all ${
                  form.resultat === r.value
                    ? r.classes + " bg-bg-elevated"
                    : "border-border text-text-muted hover:border-border/80"
                }`}
              >
                {r.value === "GAGNANT" && form.resultat === "GAGNANT" && <CheckCircle2 className="w-3 h-3 inline mr-1" />}
                {r.value === "PERDANT" && form.resultat === "PERDANT" && <XCircle className="w-3 h-3 inline mr-1" />}
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {/* Sélection + hiérarchie (base / value / coup + pivot) */}
        <SelectionRolesEditor
          courseId={form.course_id}
          selection={selection}
          onSelectionChange={setSelection}
          value={roles}
          onChange={setRoles}
        />

        {/* 9e cheval (Elite) : à part, jamais dans la sélection ni dans le résultat */}
        {colonneNeuvieme && form.niveau_acces === "ELITE" && (
          <div>
            <label htmlFor="neuvieme" className="block text-text-secondary text-sm font-medium mb-2">
              {rangEnPlus(selection.length)} cheval, montré à part aux abonnés Elite
            </label>
            <input
              id="neuvieme"
              type="number"
              inputMode="numeric"
              min={1}
              max={30}
              value={neuvieme}
              onChange={(e) => setNeuvieme(e.target.value)}
              placeholder="N°"
              className="w-28 px-4 py-3 bg-bg-elevated border border-border rounded-xl text-text-primary placeholder-text-muted text-sm"
            />
            <p className={`mt-1 text-xs ${neuviemeDejaJoue || neuviemeRefuse ? "text-status-partial" : "text-text-muted"}`}>
              {neuviemeDejaJoue
                ? `Le n°${numeroNeuvieme} est déjà dans la sélection : aucun cheval ne sera montré à part.`
                : neuviemeRefuse
                  ? "Numéro de 1 à 30 attendu."
                  : "Proposé par Argon. Videz le champ pour ne rien montrer. Il ne compte pas dans le résultat."}
            </p>
          </div>
        )}
        {lisibilite && (
          <p className="text-text-muted text-xs">
            Lisibilité montrée aux abonnés : <span className="text-text-secondary font-medium">{lisibilite}</span>
          </p>
        )}

        {/* Analyse courte */}
        <div>
          <label className="block text-text-secondary text-sm font-medium mb-2">
            Analyse courte (aperçu public) <span className="text-status-loss">*</span>
          </label>
          <textarea
            value={form.analyse_courte}
            onChange={(e) => setForm({ ...form, analyse_courte: e.target.value })}
            maxLength={ANALYSE_COURTE_MAX}
            rows={3}
            className="w-full px-4 py-3 bg-bg-elevated border border-border rounded-xl text-text-primary placeholder-text-muted text-sm"
          />
          <p className="mt-1 text-text-muted text-xs">{form.analyse_courte.length}/{ANALYSE_COURTE_MAX}</p>
        </div>

        {/* Analyse complète */}
        <div>
          <label className="block text-text-secondary text-sm font-medium mb-2">
            Analyse complète (abonnés)
          </label>
          <textarea
            value={form.analyse_texte}
            onChange={(e) => setForm({ ...form, analyse_texte: e.target.value })}
            rows={8}
            className="w-full px-4 py-3 bg-bg-elevated border border-border rounded-xl text-text-primary placeholder-text-muted text-sm resize-none leading-relaxed"
          />
        </div>

        {/* Actions */}
        <div className="flex flex-col sm:flex-row items-center gap-3 pt-2 border-t border-border">
          <button
            type="button"
            onClick={() => handleSave(false)}
            disabled={loading}
            className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-3 border border-border hover:border-gold-primary/40 text-text-primary font-semibold text-sm rounded-xl transition-all"
          >
            <Save className="w-4 h-4" />
            Enregistrer
          </button>
          <button
            type="button"
            onClick={() => handleSave(true)}
            disabled={loading}
            className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-3 bg-gold-primary hover:bg-gold-dark text-bg-primary font-bold text-sm rounded-xl transition-all shadow-gold-sm"
          >
            <Send className="w-4 h-4" />
            {form.publie ? "Mettre à jour (publié)" : "Publier"}
          </button>
          {loading && (
            <span className="w-5 h-5 border-2 border-gold-primary/30 border-t-gold-primary rounded-full animate-spin" />
          )}
        </div>
      </div>
    </div>
  );
}
