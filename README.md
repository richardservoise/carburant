# Carburant

Les stations les moins chères autour de moi. Sans pub, sans compte, sans serveur.

- Prix : flux instantané officiel (data.economie.gouv.fr), interrogé directement par le navigateur.
- Enseignes : `brands.json`, tiré d'OpenStreetMap (ODbL). Pour le mettre à jour : `python3 tools/enseignes.py`.
- Carte : OpenFreeMap (données OpenStreetMap), affichée par MapLibre. Couleurs : `python3 tools/carte.py`.
- Recherche de lieu : IGN / Géoplateforme.
- Préférences et derniers résultats : uniquement dans le navigateur (localStorage).

Lancer en local : `python3 -m http.server 8123`, puis http://localhost:8123
