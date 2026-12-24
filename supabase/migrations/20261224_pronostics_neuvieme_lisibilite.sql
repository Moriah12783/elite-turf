-- 9e cheval et lisibilité de la course, montrés à côté de la sélection
-- (docs/superpowers/specs/2026-12-24-affichage-neuvieme-lonaci-design.md).
--
-- ⚠️ À appliquer À LA MAIN, sur GO de Steph, AVANT le merge du code. Le code
-- tolère l'absence des colonnes (rien ne s'affiche, les brouillons restent créés),
-- mais tant qu'elles manquent chaque 9e cheval du jour est perdu.
--
-- neuvieme_cheval : numéro montré À PART aux abonnés Elite. Jamais dans
--   `selection`, jamais compté dans `resultat`. NULL sur PRO et GRATUIT. Ces deux
--   règles sont tenues par le code (`neuviemeValide`), pas par une contrainte :
--   l'admin et l'import modifient `selection` et `niveau_acces` sans connaître
--   cette colonne, une contrainte croisée ferait échouer leurs enregistrements.
-- lisibilite : 1 très ouverte, 2 ouverte, 3 lisible, 4 très lisible.
--
-- Sécurité : mêmes politiques RLS que `selection` (une ligne ELITE n'est lisible
-- que par le service role et les admins). Colonnes vides et sans défaut : ajout
-- instantané, aucune ligne réécrite.
ALTER TABLE public.pronostics
  ADD COLUMN IF NOT EXISTS neuvieme_cheval smallint,
  ADD COLUMN IF NOT EXISTS lisibilite smallint;

ALTER TABLE public.pronostics DROP CONSTRAINT IF EXISTS pronostics_neuvieme_cheval_check;
ALTER TABLE public.pronostics ADD CONSTRAINT pronostics_neuvieme_cheval_check
  CHECK (neuvieme_cheval IS NULL OR neuvieme_cheval BETWEEN 1 AND 30);

ALTER TABLE public.pronostics DROP CONSTRAINT IF EXISTS pronostics_lisibilite_check;
ALTER TABLE public.pronostics ADD CONSTRAINT pronostics_lisibilite_check
  CHECK (lisibilite IS NULL OR lisibilite BETWEEN 1 AND 4);

COMMENT ON COLUMN public.pronostics.neuvieme_cheval IS
  '9e cheval montré à part aux abonnés Elite ; hors sélection, hors résultat. NULL = aucun.';
COMMENT ON COLUMN public.pronostics.lisibilite IS
  'Lisibilité de la course : 1 très ouverte, 2 ouverte, 3 lisible, 4 très lisible. NULL = inconnue.';

-- PostgREST garde le schéma en mémoire : sans cette ligne, les colonnes peuvent rester « inconnues ».
NOTIFY pgrst, 'reload schema';

-- Vérification :
--   select column_name, data_type from information_schema.columns
--   where table_schema = 'public' and table_name = 'pronostics' and column_name in ('neuvieme_cheval', 'lisibilite');
