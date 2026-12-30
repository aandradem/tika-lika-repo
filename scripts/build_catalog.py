import argparse
import hashlib
import ipaddress
import json
import re
import unicodedata
from datetime import datetime, timezone
from math import ceil
from pathlib import Path
from urllib.parse import urlparse

DEFAULT_FALLBACK = "./assets/logo-fallback.svg"
LOGO_KEYS = ("logo", "tvg-logo", "tvg_logo", "poster", "thumb", "icon", "image")
HTTPS_UPGRADE_ALLOWLIST = {"www.tmsimg.com", "tmsimg.com"}

FALLBACK_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="256" height="144" viewBox="0 0 256 144" role="img" aria-label="Sem logo">
  <rect width="256" height="144" rx="16" fill="#141821"/>
  <rect x="78" y="34" width="100" height="64" rx="10" fill="none" stroke="#64748b" stroke-width="4"/>
  <polygon points="118,52 118,80 142,66" fill="#94a3b8"/>
  <text x="128" y="122" fill="#94a3b8" font-family="system-ui, -apple-system, sans-serif" font-size="14" text-anchor="middle">TIKAPLAY</text>
</svg>
"""


def slugify(value: str) -> str:
    normalized = unicodedata.normalize("NFKD", value or "outros")
    ascii_only = normalized.encode("ascii", "ignore").decode("ascii").lower()
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_only).strip("-")
    return slug or "outros"


def _is_ip_host(hostname: str | None) -> bool:
    if not hostname:
        return False
    clean_host = hostname.strip().strip("[]").split("%", 1)[0]
    try:
        ipaddress.ip_address(clean_host)
        return True
    except ValueError:
        return False


def sanitize_logo_url(url: str | None, fallback: str, allowlist: set[str]) -> tuple[str, str]:
    if not url or not isinstance(url, str):
        return fallback, "replaced"
    raw = url.strip()
    if not raw or raw.startswith("data:image/"):
        return fallback, "replaced"
    if raw.startswith(("./", "../", "/")):
        return raw, "kept_https"

    parsed = urlparse(raw)
    scheme = (parsed.scheme or "").lower()
    host = (parsed.hostname or "").lower()
    if not host or _is_ip_host(host):
        return fallback, "replaced"
    if scheme == "https":
        return raw, "kept_https"
    if scheme == "http" and host in allowlist:
        return parsed._replace(scheme="https").geturl(), "upgraded_http"
    return fallback, "replaced"


def sanitize_item_logos(item: dict, fallback: str, allowlist: set[str], stats: dict) -> dict:
    updated = dict(item)
    for key in LOGO_KEYS:
        if key in updated and (isinstance(updated[key], str) or updated[key] is None):
            val, status = sanitize_logo_url(updated[key], fallback, allowlist)
            stats[status] += 1
            updated[key] = val

    if not updated.get("logo"):
        for key in LOGO_KEYS:
            if key != "logo" and updated.get(key):
                updated["logo"] = updated[key]
                break
        if not updated.get("logo"):
            updated["logo"] = fallback
    return updated


def extract_items(raw_data) -> list[dict]:
    if isinstance(raw_data, list):
        return [x for x in raw_data if isinstance(x, dict)]
    if isinstance(raw_data, dict):
        for key in ("items", "channels", "catalog", "entries", "data"):
            if isinstance(raw_data.get(key), list):
                return [x for x in raw_data[key] if isinstance(x, dict)]
    return []


def item_fingerprint(item: dict) -> str:
    title = slugify(str(item.get("title") or item.get("name") or ""))
    cat = slugify(str(item.get("category") or item.get("group") or item.get("group-title") or ""))
    sources = item.get("sources") or item.get("streams") or item.get("url") or ""
    raw = json.dumps({"t": title, "c": cat, "s": sources}, ensure_ascii=False, sort_keys=True)
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()


def ensure_fallback_svg(fallback_path: str) -> None:
    path = Path(fallback_path)
    if path.suffix.lower() != ".svg" or path.is_absolute():
        return
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(FALLBACK_SVG, encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Saneia logos, deduplica e particiona catálogo JSON.")
    parser.add_argument("--input", required=True, help="JSON bruto de entrada.")
    parser.add_argument("--out-dir", required=True, help="Diretório de saída (ex.: ./catalog).")
    parser.add_argument("--chunk-size", type=int, default=200, help="Itens por parte.")
    parser.add_argument("--fallback", default=DEFAULT_FALLBACK, help="Fallback local/HTTPS de logo.")
    parser.add_argument("--allow-host", action="append", default=[], help="Hosts HTTP permitidos para HTTPS.")
    parser.add_argument("--create-fallback-svg", action="store_true", help="Cria SVG de fallback se faltar.")
    args = parser.parse_args()

    allowlist = set(HTTPS_UPGRADE_ALLOWLIST) | {h.strip().lower() for h in args.allow_host if h.strip()}
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    if args.create_fallback_svg:
        ensure_fallback_svg(args.fallback)

    with open(args.input, encoding="utf-8") as f:
        raw_data = json.load(f)

    items = extract_items(raw_data)
    stats = {"kept_https": 0, "upgraded_http": 0, "replaced": 0, "duplicates_removed": 0}
    seen = set()
    grouped: dict[str, dict] = {}

    for item in items:
        fp = item_fingerprint(item)
        if fp in seen:
            stats["duplicates_removed"] += 1
            continue
        seen.add(fp)

        clean_item = sanitize_item_logos(item, args.fallback, allowlist, stats)
        category_name = (
            clean_item.get("category")
            or clean_item.get("group")
            or clean_item.get("group-title")
            or "Outros"
        )
        cat_slug = slugify(str(category_name))
        grouped.setdefault(cat_slug, {"id": cat_slug, "name": str(category_name), "items": []})
        grouped[cat_slug]["items"].append(clean_item)

    chunk_size = max(1, args.chunk_size)
    index_categories = []

    for cat_slug in sorted(grouped.keys()):
        bucket = grouped[cat_slug]
        cat_items = bucket["items"]
        total_parts = max(1, ceil(len(cat_items) / chunk_size))
        parts_meta = []

        for part_idx in range(total_parts):
            slice_items = cat_items[part_idx * chunk_size : (part_idx + 1) * chunk_size]
            filename = f"{cat_slug}-part-{part_idx + 1:02d}.json"
            payload = {
                "category": bucket["name"],
                "category_id": cat_slug,
                "part": part_idx + 1,
                "total_parts": total_parts,
                "count": len(slice_items),
                "items": slice_items,
            }
            (out_dir / filename).write_text(
                json.dumps(payload, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
            parts_meta.append({
                "part": part_idx + 1,
                "count": len(slice_items),
                "file": f"{out_dir.as_posix()}/{filename}",
            })

        index_categories.append({
            "id": cat_slug,
            "name": bucket["name"],
            "total_items": len(cat_items),
            "parts": parts_meta,
        })

    index_payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "chunk_size": chunk_size,
        "total_items": sum(c["total_items"] for c in index_categories),
        "stats": stats,
        "categories": index_categories,
    }
    (out_dir / "index.json").write_text(
        json.dumps(index_payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(json.dumps({"out_dir": str(out_dir), "categories": len(index_categories), "stats": stats}, ensure_ascii=False))


if __name__ == "__main__":
    main()
