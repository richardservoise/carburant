"""Génère carte-clair.json et carte-sombre.json : le style Positron d'OpenFreeMap aux couleurs de l'app.
Usage : python3 tools/carte.py [style-positron.json]"""
import copy, json, pathlib, sys, urllib.request

THEMES = {
    "clair": dict(sol="#f3f4f7", bati="#ebedf1", vert="#e6eaec", eau="#cfdaea", rue="#ffffff", bord="#dde1e8",
                  axe="#ffffff", axe_bord="#c3cad6", rail="#dadee6", limite="#b4bbc8", texte="#3a4252", doux="#7d8696", halo="#f7f8fa"),
    "sombre": dict(sol="#14171d", bati="#1a1e26", vert="#181d22", eau="#0c1522", rue="#232833", bord="#1b2029",
                   axe="#323947", axe_bord="#1b2029", rail="#232833", limite="#3d4555", texte="#b9c0ce", doux="#747d8f", halo="#14171d"),
}
DROP = {"highway-shield-us-interstate", "road_shield_us", "highway-name-path", "airport", "aeroway-taxiway",
        "railway_service", "railway_service_dashline", "railway_transit", "railway_transit_dashline",
        "railway_dashline", "boundary_disputed"}

def color(i, t):
    if i == "background": return t["sol"]
    if i == "water" or i == "waterway": return t["eau"]
    if i in ("park", "landcover_wood"): return t["vert"]
    if i in ("building", "landuse_residential"): return t["bati"]
    if "casing" in i: return t["axe_bord"] if "motorway" in i else t["bord"]
    if "motorway" in i: return t["axe"]
    if i.startswith("highway"): return t["rue"]
    if i.startswith("railway"): return t["rail"]
    if i.startswith("boundary"): return t["limite"]
    return t["sol"] if not i.startswith("aeroway") else t["bati"]

if len(sys.argv) > 1:
    base = json.load(open(sys.argv[1]))
else:
    req = urllib.request.Request("https://tiles.openfreemap.org/styles/positron", headers={"User-Agent": "fuel-app/1.0"})
    base = json.load(urllib.request.urlopen(req, timeout=20))
base["sources"].pop("ne2_shaded", None)
base["layers"] = [l for l in base["layers"] if l["id"] not in DROP]
for name, t in THEMES.items():
    st = copy.deepcopy(base)
    for l in st["layers"]:
        p, i = l.setdefault("paint", {}), l["id"]
        if l["type"] == "symbol":
            if "ref" in json.dumps(l["layout"].get("text-field", "")) and "shield" in i:
                l["layout"].pop("icon-image", None)
                p.update({"text-color": t["doux"], "text-halo-color": t["halo"], "text-halo-width": 2})
                continue
            strong = i.startswith("label_") and "other" not in i and "state" not in i
            l["layout"]["text-field"] = ["coalesce", ["get", "name:fr"], ["get", "name"]]
            p.update({"text-color": t["texte" if strong else "doux"], "text-halo-color": t["halo"], "text-halo-width": 1.2})
        else:
            k = {"background": "background-color", "fill": "fill-color", "line": "line-color"}[l["type"]]
            p[k] = color(i, t)
            if "fill-outline-color" in p: p["fill-outline-color"] = t["bord"]
    pathlib.Path(__file__).parent.parent.joinpath(f"carte-{name}.json").write_text(
        json.dumps(st, ensure_ascii=False, separators=(",", ":")))
print("ok")
