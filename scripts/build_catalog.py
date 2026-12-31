import argparse
import json
import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

CATEGORY_ALIASES = [
    "category", "category_name", "categoria", "categoria_nome",
    "group", "group-title", "group_title", "grupo", "grupo_nome",
    "genre", "genero", "generos", "genres", "section", "secao", "tag"
]

CONTAINER_KEYS = ["items", "data", "results", "entries", "catalog", "movies", "series", "channels", "prateleiras", "itens"]

FALLBACK_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="400" height="225" viewBox="0 0 400 225">
  <rect width="400" height="225" fill="#161e2e"/>
  <text x="200" y="118" fill="#94a3b8" font-family="Arial,sans-serif" font-size="22" text-anchor="middle">TIKAPLAY</text>
</svg>
"""


def slugify(text: str) -> str:
    norm = unicodedata.normalize("NFKD", str(text or ""))
    ascii_txt = norm.encode("ascii", "ignore").decode("ascii").lower()
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_txt).strip("-")
    return slug or "outros"


def pick_category(item: dict) -> str:
    if not isinstance(item, dict):
        return "Outros"
    for key in CATEGORY_ALIASES:
        val = item.get(key)
        if isinstance(val, list) and val:
            val = val[0]
        if isinstance(val, dict):
            val = val.get("name") or val.get("nome") or val.get("title")
        if isinstance(val, str):
            txt = val.strip()
            if txt and txt.lower() not in {"none", "null", "n/a", "outros", "geral", "uncategorized"}:
                return txt.split("|")[0].split("/")[0].strip()
    ft = item.get("ficha_tecnica")
    if isinstance(ft, dict):
        gens = ft.get("generos") or ft.get("genres")
        if isinstance(gens, list) and gens:
            return str(gens[0]).strip()
    return "Outros"


def extract_items(payload) -> list[dict]:
    if isinstance(payload, list):
        out = []
        for entry in payload:
            if isinstance(entry, dict) and isinstance(entry.get("itens"), list):
                grp = entry.get("titulo") or entry.get("nome") or ""
                for sub in entry["itens"]:
                    if isinstance(sub, dict) and grp and not any(sub.get(k) for k in CATEGORY_ALIASES):
                        sub = {**sub, "categoria": grp}
                    out.append(sub)
            elif isinstance(entry, dict):
                out.append(entry)
        return out
    if isinstance(payload, dict):
        for key in CONTAINER_KEYS:
            val = payload.get(key)
            if isinstance(val, list):
                return extract_items(val)
    return []


def build_by_category(
    input_path: Path,
    out_dir: Path,
    clean_old: bool = True,
    clean_parts: bool = False,
    create_fallback_svg: bool = False,
) -> dict:
    raw = json.loads(input_path.read_text(encoding="utf-8"))
    items = extract_items(raw)
    out_dir.mkdir(parents=True, exist_ok=True)

    if clean_old:
        for old in out_dir.glob("*.json"):
            old.unlink()
    if clean_parts:
        for old in out_dir.glob("parte-*.json"):
            old.unlink()

    if create_fallback_svg:
        svg_path = out_dir / "fallback-cover.svg"
        if not svg_path.exists():
            svg_path.write_text(FALLBACK_SVG, encoding="utf-8")

    buckets: dict[str, dict] = {}
    for item in items:
        cat_name = pick_category(item)
        cat_id = slugify(cat_name)
        if cat_id not in buckets:
            buckets[cat_id] = {"id": cat_id, "name": cat_name, "file": f"{cat_id}.json", "items": []}
        buckets[cat_id]["items"].append(item)

    categories_meta = []
    for cat_id in sorted(buckets.keys(), key=lambda k: (k == "outros", buckets[k]["name"].lower())):
        b = buckets[cat_id]
        (out_dir / b["file"]).write_text(
            json.dumps({"id": b["id"], "name": b["name"], "items": b["items"]}, ensure_ascii=False),
            encoding="utf-8"
        )
        categories_meta.append({
            "id": b["id"],
            "name": b["name"],
            "total_items": len(b["items"]),
            "file": b["file"]
        })

    index_obj = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "mode": "by_category",
        "total_items": len(items),
        "categories": categories_meta
    }
    (out_dir / "index.json").write_text(json.dumps(index_obj, ensure_ascii=False, indent=2), encoding="utf-8")
    return index_obj


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--no-clean", action="store_true")
    parser.add_argument("--clean-parts", action="store_true")
    parser.add_argument("--create-fallback-svg", action="store_true")
    args = parser.parse_args()
    res = build_by_category(
        Path(args.input),
        Path(args.out_dir),
        clean_old=not args.no_clean,
        clean_parts=args.clean_parts,
        create_fallback_svg=args.create_fallback_svg,
    )
    print(f"OK: {res['total_items']} itens em {len(res['categories'])} categorias -> {args.out_dir}")


if __name__ == "__main__":
    main()
