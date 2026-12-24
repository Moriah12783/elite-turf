-- Fiche membre : colonnes que le membre peut modifier lui-même.
--
-- Appliquée en base le 24/12/2026, sur GO de Steph. Aucun code à changer.
--
-- La politique RLS « Users can update own profile » limite la LIGNE (la sienne),
-- pas les COLONNES. Le seul écran qui écrit avec les droits du membre est
-- « Modifier mon profil » (components/membre/ProfileEditForm.tsx) : nom,
-- téléphone, pays. Tout le reste (inscription, paiement, abonnement, rôle,
-- désabonnement) passe par le service role ou par handle_new_user, que ces
-- droits ne concernent pas.
--
-- Pour ouvrir une colonne de plus au membre :
--   GRANT UPDATE (colonne) ON public.profiles TO authenticated;
-- Retour arrière : GRANT INSERT, UPDATE, DELETE ON public.profiles TO authenticated;
BEGIN;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.profiles FROM anon, authenticated;
GRANT UPDATE (nom_complet, phone, pays) ON public.profiles TO authenticated;

COMMIT;
