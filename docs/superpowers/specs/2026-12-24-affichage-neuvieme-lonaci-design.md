# Affichage abonnés : 9e cheval, lisibilité, heures limites, score réel

Date : 24/12/2026. Demande de Steph : « Préparer l'affichage ».
État : préparé sur une branche, rien n'est en ligne.

## Ce que voit l'abonné

| Élément | Qui | Quand |
|---|---|---|
| 9e cheval, à part, encadré en pointillés | Elite | Le moteur en donne un, il n'est pas dans la sélection |
| Lisibilité (« course très ouverte » à « course très lisible ») | Starter, Pro, Elite | Le moteur donne un indice |
| Heures limites LONACI (kiosque, en ligne) en GMT | Starter, Pro, Elite | `courses.jouable_afrique = true`, avant le départ |
| Score réel, sans puis avec le 9e | Starter, Pro, Elite (9e : Elite) | Résultat posé et arrivée complète |

Écrans : accueil, `/pronostics`, fiche pronostic, fiche course. Le guide de l'espace membre explique les quatre éléments.

## Règles

- Le 9e cheval ne compte jamais dans la sélection, dans `resultat` ni dans les statistiques publiques. Deux scores séparés.
- Aucun pourcentage, aucune probabilité, pas de nom de moteur (spec du 16/10/2026, §9).
- Kiosque : environ 30 min avant le départ, observé dans un point de vente, non officiel. En ligne : 3 min. Source unique : `lib/turf/lonaci-fermeture.ts`.
- Passé l'heure du kiosque, on écrit « sans doute fermé » : le délai n'est pas officiel. Seul le pari en ligne est dit « fermé ».
- Dès le départ, ou si la course est annulée : plus aucun conseil de jeu ni heure limite.
- Sélection remplacée, niveau baissé ou course changée : le 9e cheval est vidé (`complementPerime`, éditeur admin).
- Visiteur, abonnement expiré ou niveau insuffisant : rien n'est lu en base, rien n'est affiché.

## Données

Deux colonnes sur `pronostics` : `neuvieme_cheval`, `lisibilite`
(`supabase/migrations/20261224_pronostics_neuvieme_lisibilite.sql`).
Le robot des brouillons les écrit après avoir créé les brouillons : un échec
n'empêche jamais les brouillons d'exister, et l'e-mail le dit.
L'éditeur admin permet de changer ou d'effacer le 9e cheval.

## Mise en ligne, dans cet ordre

1. Appliquer la migration à la main, sur GO de Steph.
2. Vérifier les deux colonnes (requête en fin de migration).
3. Fusionner : le site se déploie.

Dans l'autre ordre, rien ne casse (lecture tolérante), mais le 9e cheval des
brouillons créés entre-temps est perdu.

## Hors périmètre

- Compte à rebours, notification ou envoi automatique avant la fermeture.
- Historique du score « avec le 9e » dans `/performances`.
