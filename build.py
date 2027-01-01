#!/usr/bin/env python3
"""Build jinsb-source/ into jinsb-source/public/repo.json + packages/*.json."""
import base64, hashlib, json, os, re, shutil, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "public")
KINDS = {"switch", "slider", "text", "choice", "note"}
INDEX = ("id", "name", "version", "author", "description", "section", "only", "app")

src = json.load(open(os.path.join(ROOT, "source.json"), encoding="utf-8"))
tweaks_dir = os.path.join(ROOT, "tweaks")
packages = []

for name in sorted(os.listdir(tweaks_dir)):
    d = os.path.join(tweaks_dir, name)
    pkg_path = os.path.join(d, "package.json")
    js_path = os.path.join(d, "tweak.js")
    if not os.path.isfile(pkg_path):
        continue
    p = json.load(open(pkg_path, encoding="utf-8"))
    for k in ("id", "name", "version"):
        assert isinstance(p.get(k), str) and p[k], f"{name}: missing {k}"
    assert re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}", p["id"]), f"{name}: bad id"
    assert os.path.isfile(js_path), f"{name}: missing tweak.js"
    for r in p.get("prefs", []):
        assert r.get("kind") in KINDS, f"{name}: bad pref kind"
        if r["kind"] != "note":
            assert r.get("key"), f"{name}: missing pref key"
    js = open(js_path, encoding="utf-8").read()
    icon = os.path.join(d, "icon.png")
    packages.append((p, js, icon if os.path.isfile(icon) else None))

if os.path.isdir(OUT):
    shutil.rmtree(OUT)
os.makedirs(os.path.join(OUT, "packages"), exist_ok=True)
os.makedirs(os.path.join(OUT, "icons"), exist_ok=True)

repo = {"name": src["name"], "description": src.get("description", ""), "packages": []}
icon_name = src.get("icon")
if icon_name:
    src_icon_path = os.path.join(ROOT, icon_name)
    if os.path.isfile(src_icon_path):
        shutil.copyfile(src_icon_path, os.path.join(OUT, icon_name))
        repo["icon"] = src.get("icon_url") or icon_name
for p, js, icon in packages:
    body = {k: p[k] for k in INDEX if k in p}
    body["prefs"] = p.get("prefs", [])
    body["script"] = js
    data = json.dumps(body, ensure_ascii=False, indent=1).encode("utf-8")
    rel = f"packages/{p['id']}-{p['version']}.json"
    with open(os.path.join(OUT, rel), "wb") as f:
        f.write(data)
    entry = {k: p[k] for k in INDEX if k in p}
    entry["file"] = rel
    entry["sha256"] = hashlib.sha256(data).hexdigest()
    if icon:
        shutil.copyfile(icon, os.path.join(OUT, "icons", p["id"] + ".png"))
        entry["icon"] = f"icons/{p['id']}.png"
    repo["packages"].append(entry)

with open(os.path.join(OUT, "repo.json"), "w", encoding="utf-8") as f:
    json.dump(repo, f, ensure_ascii=False, indent=1)

print(f"Built {OUT}/repo.json with {len(packages)} tweak(s).")
