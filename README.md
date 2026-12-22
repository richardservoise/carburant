# Carburant

Les stations les moins chères autour de moi. Sans pub, sans compte, sans serveur.

- Prix : flux instantané officiel (data.economie.gouv.fr), interrogé directement par le navigateur.
- Rentabilité : litres achetés moins litres brûlés pour le trajet (itinéraires IGN ; vol d'oiseau × 1,4 en attendant). À moins de 0,2 L d'écart, la station la plus proche l'emporte.
- Enseignes : `brands.json`, tiré d'OpenStreetMap (ODbL). Pour le mettre à jour : `python3 tools/enseignes.py`.
- Carte : OpenFreeMap (données OpenStreetMap), affichée par MapLibre. Couleurs : `python3 tools/carte.py`.
- Recherche de lieu : IGN / Géoplateforme.
- Préférences et derniers résultats : uniquement dans le navigateur (localStorage).

Lancer en local : `python3 -m http.server 8123`, puis http://localhost:8123
