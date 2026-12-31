import argparse
import hashlib
import ipaddress
import json
import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

DEFAULT_FALLBACK = "./assets/logo-fallback.svg"
HTTPS_UPGRADE_ALLOWLIST = {"www.tmsimg.com", "tmsimg.com"}

# Ajuste aqui para a ordem exata das chaves do seu JSON bruto
DEFAULT_FIELD_ALIASES = {
    "container_keys": ["items", "channels", "catalog", "entries", "streams", "data"],
    "id": ["id", "stream_id", "tvg-id", "tvg_id", "tmdb_id", "slug"],
    "title": ["title", "name", "tvg-name", "tvg_name", "label"],
    "category": ["category", "category_name", "group", "group-title", "group_title", "genre"],
    "logo": [
        "logo",
        "stream_icon",
        "tvg-logo",
        "tvg_logo",
        "poster",
        "backdrop",
        "thumb",
        "thumbnail",
        "icon",
        "image",
    ],
    "sources": ["sources", "streams", "urls", "url", "stream_url", "m3u8", "link"],
    "kind": ["type", "stream_type", "media_type", "kind"],
}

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


def get_by_path(data: dict, path: str):
    cur = data
    for part in path.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


def pick_field(item: dict, aliases: list[str], default=None):
    for key in aliases:
        val = get_by_path(item, key) if "." in key else item.get(key)
        if val is not None and val != "":
            return val
    return default


def normalize_sources(raw_sources) -> list[str]:
    if raw_sources is None:
        return []
    if isinstance(raw_sources, str):
        s = raw_sources.strip()
        return [s] if s else []
    if isinstance(raw_sources, list):
        out = []
        for entry in raw_sources:
            if isinstance(entry, str) and entry.strip():
                out.append(entry.strip())
            elif isinstance(entry, dict):
                url = pick_field(entry, ["url", "stream_url", "src", "href", "link"])
                if isinstance(url, str) and url.strip():
                    out.append(url.strip())
        return out
    if isinstance(raw_sources, dict):
        url = pick_field(raw_sources, ["url", "stream_url", "src", "href", "link"])
        return [url.strip()] if isinstance(url, str) and url.strip() else []
    return []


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


def extract_items(raw_data, container_keys: list[str]) -> list[dict]:
    if isinstance(raw_data, list):
        return [x for x in raw_data if isinstance(x, dict)]
    if isinstance(raw_data, dict):
        for key in container_keys:
            val = get_by_path(raw_data, key) if "." in key else raw_data.get(key)
            if isinstance(val, list):
                return [x for x in val if isinstance(x, dict)]
    return []


def read_json_flex(path: Path):
    for enc in ("utf-8-sig", "utf-8", "latin-1"):
        try:
            return json.loads(path.read_text(encoding=enc))
        except UnicodeDecodeError:
            continue
    return json.loads(path.read_text(encoding="utf-8", errors="replace"))


def ensure_fallback_svg(fallback_path: str) -> None:
    path = Path(fallback_path)
    if path.suffix.lower() != ".svg" or path.is_absolute():
        return
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(FALLBACK_SVG, encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Normaliza, saneia logos e agrupa catálogo JSON por categoria.")
    parser.add_argument("--input", required=True, help="JSON bruto de entrada.")
    parser.add_argument("--out-dir", required=True, help="Diretório de saída (ex.: ./data/filmes).")
    parser.add_argument("--field-map", help="JSON opcional sobrescrevendo aliases de campos.")
    parser.add_argument("--fallback", default=DEFAULT_FALLBACK, help="Fallback local/HTTPS de logo.")
    parser.add_argument("--allow-host", action="append", default=[], help="Hosts HTTP permitidos para HTTPS.")
    parser.add_argument("--keep-raw", action="store_true", help="Mantém campos extras originais no item.")
    parser.add_argument("--create-fallback-svg", action="store_true", help="Cria SVG de fallback se faltar.")
    parser.add_argument("--clean-parts", action="store_true", help="Remove arquivos antigos parte-*.json e *-part-*.json.")
    args = parser.parse_args()

    aliases = {k: list(v) for k, v in DEFAULT_FIELD_ALIASES.items()}
    if args.field_map:
        custom = read_json_flex(Path(args.field_map))
        for k, v in custom.items():
            if isinstance(v, list):
                aliases[k] = v

    allowlist = set(HTTPS_UPGRADE_ALLOWLIST) | {h.strip().lower() for h in args.allow_host if h.strip()}
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    if args.clean_parts:
        for pattern in ("parte-*.json", "*-part-*.json"):
            for old_file in out_dir.glob(pattern):
                old_file.unlink(missing_ok=True)

    if args.create_fallback_svg:
        ensure_fallback_svg(args.fallback)

    raw_data = read_json_flex(Path(args.input))
    items = extract_items(raw_data, aliases["container_keys"])

    stats = {"kept_https": 0, "upgraded_http": 0, "replaced": 0, "duplicates_removed": 0}
    seen = set()
    grouped: dict[str, dict] = {}

    for idx, raw_item in enumerate(items):
        raw_title = pick_field(raw_item, aliases["title"], f"Item {idx + 1}")
        raw_category = pick_field(raw_item, aliases["category"], "Outros")
        title = raw_title.strip() if isinstance(raw_title, str) else f"Item {idx + 1}"
        category = raw_category.strip() if isinstance(raw_category, str) and raw_category.strip() else "Outros"

        raw_logo = pick_field(raw_item, aliases["logo"], "")
        sources = normalize_sources(pick_field(raw_item, aliases["sources"], []))
        kind = pick_field(raw_item, aliases["kind"], "vod")
        raw_id = pick_field(raw_item, aliases["id"], None)

        fp_payload = {"t": slugify(title), "c": slugify(category), "s": sources}
        fp = hashlib.sha1(json.dumps(fp_payload, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
        if fp in seen:
            stats["duplicates_removed"] += 1
            continue
        seen.add(fp)

        logo_url, status = sanitize_logo_url(
            raw_logo if isinstance(raw_logo, str) else None,
            args.fallback,
            allowlist,
        )
        stats[status] += 1

        cat_slug = slugify(category)
        item_out = {
            "id": str(raw_id) if raw_id is not None else fp[:12],
            "title": title,
            "category": category,
            "category_id": cat_slug,
            "kind": str(kind),
            "logo": logo_url,
            "sources": sources,
        }
        if args.keep_raw:
            item_out["raw"] = raw_item

        grouped.setdefault(cat_slug, {"id": cat_slug, "name": category, "items": []})
        grouped[cat_slug]["items"].append(item_out)

    index_categories = []

    for cat_slug in sorted(grouped.keys()):
        bucket = grouped[cat_slug]
        cat_items = bucket["items"]
        filename = f"{cat_slug}.json"
        payload = {
            "category": bucket["name"],
            "category_id": cat_slug,
            "count": len(cat_items),
            "items": cat_items,
        }
        (out_dir / filename).write_text(
            json.dumps(payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

        index_categories.append({
            "id": cat_slug,
            "name": bucket["name"],
            "total_items": len(cat_items),
            "file": filename,
        })

    index_payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "mode": "by_category",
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
