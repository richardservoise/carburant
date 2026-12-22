"""Régénère brands.json (enseigne -> ids de stations) depuis OpenStreetMap.
Usage : python3 tools/enseignes.py [export-overpass.json]"""
import collections, json, pathlib, sys, urllib.parse, urllib.request

ALIAS = {"e. leclerc": "E.Leclerc", "leclerc": "E.Leclerc", "total": "TotalEnergies",
         "u": "Système U", "station u": "Système U", "esso express": "Esso Express"}

if len(sys.argv) > 1:
    data = json.load(open(sys.argv[1]))
else:
    q = '[out:json][timeout:100];nwr["ref:FR:prix-carburants"];out tags;'
    req = urllib.request.Request("https://overpass-api.de/api/interpreter",
                                 urllib.parse.urlencode({"data": q}).encode(),
                                 {"User-Agent": "fuel-app/1.0"})
    data = json.load(urllib.request.urlopen(req, timeout=110))

ids = {}
for e in data["elements"]:
    t = e["tags"]
    b = t.get("brand") or t.get("name") or t.get("operator")
    if not b:
        continue
    b = b.split(";")[0].strip()[:40]
    for r in t["ref:FR:prix-carburants"].split(";"):
        if r.strip().isdigit():
            ids[int(r)] = ALIAS.get(b.lower(), b)
if len(ids) < 5000:
    sys.exit(f"Seulement {len(ids)} stations reçues : brands.json laissé tel quel.")
out = collections.defaultdict(list)
for i, b in sorted(ids.items()):
    out[b].append(i)
pathlib.Path(__file__).parent.parent.joinpath("brands.json").write_text(
    json.dumps(out, ensure_ascii=False, separators=(",", ":")))
print(len(ids), "stations,", len(out), "enseignes")
