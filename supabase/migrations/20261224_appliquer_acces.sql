-- Accès payé : ouvert une seule fois par paiement, sans perdre de jours.
--
-- À APPLIQUER AVANT la mise en ligne du code qui l'appelle
-- (lib/abonnements/acces-paiement.ts) : sans cette fonction, aucun paiement par
-- carte ou Paystack n'ouvre d'accès.
--
-- Un paiement prolonge le profil ET marque sa transaction « déjà comptée »
-- (metadata.acces). Écrites séparément, une panne entre les deux faisait perdre
-- ou doubler des jours. Ici, les deux réussissent ou échouent ensemble.
--
-- Les règles (jours restants, niveau gardé) restent dans
-- lib/paiement/reabonnement.ts. Rend false sans rien écrire si le profil a changé
-- depuis la lecture, ou si ce paiement est déjà compté : l'appelant relit.
--
-- N'ajoute qu'une fonction, ne modifie aucune donnée. Retour arrière :
--   DROP FUNCTION public.appliquer_acces(uuid, uuid, text, timestamptz, jsonb, text);
BEGIN;

CREATE OR REPLACE FUNCTION public.appliquer_acces(
  p_transaction    uuid,
  p_membre         uuid,
  p_statut_lu      text,
  p_expiration_lue timestamptz,
  p_acces          jsonb,  -- { debut, fin, statut } ; fin null = accès sans date de fin, laissé tel quel
  p_formule        text    -- null = garder la formule affichée
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  -- Verrou sur le membre : deux paiements simultanés passent l'un après l'autre.
  PERFORM 1 FROM public.profiles
   WHERE id = p_membre
     AND statut_abonnement IS NOT DISTINCT FROM p_statut_lu
     AND date_expiration_abonnement IS NOT DISTINCT FROM p_expiration_lue
   FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public.transactions
     SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('acces', p_acces)
   WHERE id = p_transaction AND user_id = p_membre AND metadata->'acces' IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;

  IF p_acces->>'fin' IS NOT NULL THEN
    UPDATE public.profiles
       SET statut_abonnement          = p_acces->>'statut',
           date_debut_abonnement      = (p_acces->>'debut')::timestamptz,
           date_expiration_abonnement = (p_acces->>'fin')::timestamptz,
           plan_id                    = coalesce(p_formule, plan_id)
     WHERE id = p_membre;
  END IF;
  RETURN true;
END $$;

-- Supabase donne par défaut le droit d'exécuter à tous les rôles.
REVOKE ALL ON FUNCTION public.appliquer_acces(uuid, uuid, text, timestamptz, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.appliquer_acces(uuid, uuid, text, timestamptz, jsonb, text) TO service_role;

COMMIT;
