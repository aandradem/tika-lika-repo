import argparse
import hashlib
import json
import logging
import os
import re
import unicodedata
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

logger = logging.getLogger(__name__)

DEFAULT_M3U_PATH = Path("data/lista.m3u")
DEFAULT_OUT_DIR = Path("data")
DEFAULT_CACHE_PATH = Path("data/tmdb_cache.json")
DEFAULT_TMDB_MAX = int(os.getenv("TMDB_MAX_CONSULTAS", "80"))
DEFAULT_CHUNK_SIZE = 1500

SERIES_RE = re.compile(r"^(.*?)\s*[.\-_\s]*[Ss](\d{1,2})\s*[Ee](\d{1,3})\b", re.IGNORECASE)
SERIES_EXT_RE = re.compile(
    r"(\b[Ss]\d{1,2}\s*[Ee]\d{1,3}\b|\b\d{1,2}x\d{2,3}\b|\btemporada\s*\d+|\bep(?:is[oó]dio)?\.?\s*\d+)",
    re.IGNORECASE,
)
YEAR_RE = re.compile(r"\b(19\d{2}|20\d{2})\b")
ATTR_RE = re.compile(r'([\w-]+)=(?:"([^"]*)"|\'([^\']*)\'|([^\s,]+))')
QUALITY_NOISE_RE = re.compile(
    r"\b(4K|UHD|FHD|FULL\s*HD|HD|SD|H\.?264|H\.?265|HEVC|AVC|AAC|AC3|60FPS|30FPS|2160P|1080P|720P|480P|DUAL|DUB|DUBLADO|LEG|LEGENDADO|PT-?BR|CAM|TS|HDCAM)\b",
    re.IGNORECASE,
)


@dataclass
class CatalogConfig:
    m3u_path: Path = DEFAULT_M3U_PATH
    out_dir: Path = DEFAULT_OUT_DIR
    cache_path: Path = DEFAULT_CACHE_PATH
    epg_path: Path | None = None
    use_tmdb: bool = True
    tmdb_max: int = DEFAULT_TMDB_MAX
    chunk_size: int = DEFAULT_CHUNK_SIZE


def slug_id(prefix: str, text: str) -> str:
    h = hashlib.sha256(text.lower().strip().encode("utf-8")).hexdigest()[:16]
    clean = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:32]
    return f"{prefix}-{clean}-{h}"


def normalize_key(text: str) -> str:
    s = unicodedata.normalize("NFKD", text or "")
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    s = QUALITY_NOISE_RE.sub(" ", s.lower())
    s = re.sub(r"\[[^\]]*\]|\([^\)]*\)", " ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return re.sub(r"\s+", " ", s)


def detect_quality(text: str) -> str:
    t = text.upper()
    if any(k in t for k in ("4K", "UHD", "2160P")):
        return "4K"
    if any(k in t for k in ("FHD", "1080P", "FULL HD")):
        return "FHD"
    if any(k in t for k in ("HD", "720P")):
        return "HD"
    return "SD"


def detect_audio(text: str) -> str:
    t = text.upper()
    if "DUAL" in t:
        return "DUAL"
    if any(k in t for k in ("LEG", "LEGENDADO")):
        return "LEG"
    if any(k in t for k in ("DUB", "DUBLADO", "PT-BR", "NACIONAL")):
        return "PT-BR"
    return ""


def clean_title(raw: str) -> str:
    t = QUALITY_NOISE_RE.sub("", raw or "")
    t = re.sub(r"[\[\(\{].*?[\]\)\}]", "", t)
    t = re.sub(r"\s{2,}", " ", t)
    return t.strip(" -_|•:")


def atomic_write_json(path: Path, data: object, minify: bool = True) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    payload = (
        json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        if minify
        else json.dumps(data, ensure_ascii=False, indent=2)
    )
    tmp_path.write_text(payload, encoding="utf-8")
    os.replace(tmp_path, path)


def load_cache(cache_path: Path) -> dict:
    if not cache_path.exists():
        return {}
    try:
        parsed = json.loads(cache_path.read_text(encoding="utf-8"))
        if isinstance(parsed, dict):
            return parsed
        logger.warning("Cache em %s inválido: esperado objeto JSON; reiniciando.", cache_path)
    except Exception as exc:
        logger.warning("Cache corrompido em %s (%s); reiniciando.", cache_path, exc)
    return {}


def _fetch_json(url: str, timeout: int = 8) -> dict:
    with urllib.request.urlopen(url, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def tmdb_lookup(title: str, kind: str, year: str, cache: dict, api_key: str, budget: list[int]) -> dict:
    if not api_key or not title:
        return {}
    key = f"v2|{kind}|{title.lower()}|{year}"
    if key in cache:
        return cache[key]
    if budget[0] <= 0:
        return {}

    budget[0] -= 1
    endpoint = "tv" if kind == "serie" else "movie"
    params = {"api_key": api_key, "language": "pt-BR", "query": title}
    if year:
        params["first_air_date_year" if endpoint == "tv" else "year"] = year

    url = f"https://api.themoviedb.org/3/search/{endpoint}?{urllib.parse.urlencode(params)}"
    try:
        data = _fetch_json(url)
        results = data.get("results") or []
        if not results:
            cache[key] = {}
            return {}
        hit = results[0]
        media_id = hit.get("id")

        ficha = {
            "direcao": "",
            "elenco": [],
            "generos": [],
            "duracao": "",
            "classificacao": "",
            "pais": "",
            "idioma": (hit.get("original_language") or "").upper(),
        }

        if media_id and budget[0] > 0:
            budget[0] -= 1
            detail_url = (
                f"https://api.themoviedb.org/3/{endpoint}/{media_id}"
                f"?{urllib.parse.urlencode({'api_key': api_key, 'language': 'pt-BR', 'append_to_response': 'credits'})}"
            )
            try:
                det = _fetch_json(detail_url)
                ficha["generos"] = [g.get("name") for g in (det.get("genres") or []) if g.get("name")][:4]
                credits = det.get("credits") or {}
                crew = credits.get("crew") or []
                directors = [c.get("name") for c in crew if c.get("job") in ("Director", "Creator") and c.get("name")]
                ficha["direcao"] = ", ".join(dict.fromkeys(directors))[:120]
                ficha["elenco"] = [c.get("name") for c in (credits.get("cast") or []) if c.get("name")][:6]
                runtime = det.get("runtime") or (det.get("episode_run_time") or [None])[0]
                if runtime:
                    ficha["duracao"] = f"{runtime} min"
                countries = det.get("origin_country") or []
                if countries:
                    ficha["pais"] = ", ".join(countries[:2])
            except Exception:
                pass

        poster = f"https://image.tmdb.org/t/p/w500{hit['poster_path']}" if hit.get("poster_path") else ""
        backdrop = f"https://image.tmdb.org/t/p/w1280{hit['backdrop_path']}" if hit.get("backdrop_path") else ""
        info = {
            "titulo": hit.get("name") or hit.get("title") or title,
            "sinopse": hit.get("overview") or "",
            "capa": poster,
            "backdrop": backdrop,
            "ano": (hit.get("first_air_date") or hit.get("release_date") or year)[:4],
            "ficha_tecnica": ficha,
        }
        cache[key] = info
        return info
    except Exception:
        return {}


def _unescape_title(raw_title: str) -> str:
    t = raw_title.strip()
    if len(t) >= 2 and t[0] == t[-1] and t[0] in ('"', "'"):
        t = t[1:-1]
    return t.replace('\\"', '"').replace("\\'", "'")


def parse_m3u(path: Path) -> list[dict]:
    lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
    items = []
    meta = None

    for line in lines:
        s = line.strip()
        if not s:
            continue
        if s.startswith("#EXTINF"):
            attrs = {}
            for m in ATTR_RE.finditer(s):
                val = m.group(2) if m.group(2) is not None else (m.group(3) if m.group(3) is not None else m.group(4))
                attrs[m.group(1)] = val or ""
            raw_title = s.split(",", 1)[-1].strip() if "," in s else attrs.get("tvg-name", "Sem título")
            meta = {
                "raw_title": _unescape_title(raw_title),
                "tvg_id": attrs.get("tvg-id", "").strip(),
                "logo": attrs.get("tvg-logo", ""),
                "group": attrs.get("group-title", "Geral").strip() or "Geral",
                "url": "",
                "vlc_opts": [],
            }
        elif s.startswith("#EXTVLCOPT:") and meta is not None:
            meta["vlc_opts"].append(s.split(":", 1)[1].strip())
        elif not s.startswith("#") and meta is not None:
            meta["url"] = s
            items.append(meta)
            meta = None

    return items


def _parse_xmltv_time(raw: str) -> float | None:
    if not raw:
        return None
    m = re.match(r"^(\d{14})(?:\s*([+-]\d{4}))?", raw.strip())
    if not m:
        return None
    dt = datetime.strptime(m.group(1), "%Y%m%d%H%M%S")
    tz = timezone.utc
    if m.group(2):
        sign = 1 if m.group(2)[0] == "+" else -1
        hours = int(m.group(2)[1:3])
        mins = int(m.group(2)[3:5])
        tz = timezone(timedelta(hours=sign * hours, minutes=sign * mins))
    return dt.replace(tzinfo=tz).timestamp()


def build_epg_map(epg_path: Path | None, target_tvg_ids: set[str]) -> dict:
    if not epg_path or not epg_path.exists() or not target_tvg_ids:
        return {}
    now_ts = datetime.now(timezone.utc).timestamp()
    buckets: dict[str, list[tuple[float, float, str]]] = {}

    try:
        for _, elem in ET.iterparse(epg_path, events=("end",)):
            if elem.tag != "programme":
                continue
            ch = (elem.attrib.get("channel") or "").strip()
            if ch not in target_tvg_ids:
                elem.clear()
                continue
            start_ts = _parse_xmltv_time(elem.attrib.get("start", ""))
            stop_ts = _parse_xmltv_time(elem.attrib.get("stop", ""))
            title_el = elem.find("title")
            title = (title_el.text or "").strip() if title_el is not None else ""
            if start_ts is not None and stop_ts is not None and title and stop_ts >= now_ts - 3600:
                buckets.setdefault(ch, []).append((start_ts, stop_ts, title))
            elem.clear()
    except Exception as exc:
        logger.warning("Falha ao ler EPG %s: %s", epg_path, exc)
        return {}

    epg_out: dict[str, dict] = {}
    for ch, progs in buckets.items():
        progs.sort(key=lambda x: x[0])
        atual = None
        proximo = None
        for st, sp, title in progs:
            if st <= now_ts < sp:
                atual = {"titulo": title, "inicio_ts": st, "fim_ts": sp}
            elif st > now_ts and proximo is None:
                proximo = {"titulo": title, "inicio_ts": st, "fim_ts": sp}
                break
        if atual or proximo:
            epg_out[ch] = {"atual": atual, "proximo": proximo}
    return epg_out


def classify_strict(item: dict) -> str:
    g = normalize_key(item.get("group", ""))
    u = (item.get("url") or "").lower()
    t = item.get("raw_title", "")

    if "/series/" in u:
        return "serie"
    if "/movie/" in u or "/movies/" in u:
        return "filme"
    if "/live/" in u:
        return "canal"

    if SERIES_RE.search(t) or SERIES_EXT_RE.search(t):
        return "serie"

    has_serie = any(k in g for k in ("serie", "series", "novela", "dorama", "anime", "temporada", "minisserie", "sitcom"))
    has_filme = any(k in g for k in ("filme", "filmes", "vod", "cinema", "lancamento", "colecao", "coletanea", "saga", "4k", "dublado", "legendado"))
    has_canal = any(
        k in g
        for k in (
            "canal", "canais", "ao vivo", "tv aberta", "noticias", "esportes",
            "infantil", "documentario", "variedades", "musica", "religioso",
            "aberto", "fechado", "premiere", "telecine", "hbo", "combate",
        )
    )

    if has_serie and not has_filme:
        return "serie"
    if has_filme and not has_serie:
        return "filme"
    if has_canal and not has_filme and not has_serie:
        return "canal"

    if re.search(r"\.(mp4|mkv|avi|mov)(\?.*)?$", u):
        return "filme"
    if re.search(r"\.(m3u8|ts)(\?.*)?$", u):
        return "canal"

    return "revisao"


def write_chunked_catalog(out_dir: Path, name: str, items: list[dict], chunk_size: int) -> dict:
    part_dir = out_dir / name
    part_dir.mkdir(parents=True, exist_ok=True)
    parts: list[str] = []

    for idx in range(0, len(items), chunk_size):
        part_name = f"parte-{idx // chunk_size + 1:02d}.json"
        atomic_write_json(part_dir / part_name, items[idx : idx + chunk_size], minify=True)
        parts.append(f"./data/{name}/{part_name}")

    index_payload = {
        "total": len(items),
        "chunk_size": chunk_size,
        "parts": parts,
    }
    atomic_write_json(part_dir / "index.json", index_payload, minify=True)
    return index_payload


def build_catalog(cfg: CatalogConfig) -> None:
    if not cfg.m3u_path.exists():
        raise FileNotFoundError(f"Arquivo não encontrado: {cfg.m3u_path}")

    api_key = os.getenv("TMDB_API_KEY", "").strip() if cfg.use_tmdb else ""
    entries = parse_m3u(cfg.m3u_path)
    cache = load_cache(cfg.cache_path)
    tmdb_budget = [max(0, cfg.tmdb_max)]

    canais_map: dict[str, dict] = {}
    filmes_map: dict[str, dict] = {}
    series_map: dict[str, dict] = {}
    revisao_list: list[dict] = []
    target_tvg_ids: set[str] = set()

    merged_canais = 0
    merged_filmes = 0
    merged_episodios = 0

    for e in entries:
        tipo = classify_strict(e)
        raw_title = e["raw_title"]
        group = e["group"]
        url = e["url"].strip()
        logo = e["logo"]
        tvg_id = e.get("tvg_id", "")
        qualidade = detect_quality(raw_title)
        audio = detect_audio(raw_title)
        year_m = YEAR_RE.search(raw_title)
        year = year_m.group(1) if year_m else ""

        if tipo == "revisao":
            revisao_list.append({
                "titulo": raw_title,
                "grupo": group,
                "url": url,
                "capa": logo,
                "motivo": "Grupo/URL ambíguo ou misto",
            })
            continue

        if tipo == "canal":
            if tvg_id:
                target_tvg_ids.add(tvg_id)
            base_title = clean_title(raw_title) or raw_title
            key = normalize_key(base_title) or base_title.lower()
            if key not in canais_map:
                canais_map[key] = {
                    "id": slug_id("ch", key),
                    "tvg_id": tvg_id,
                    "titulo": base_title,
                    "subtitulo": f"{group} • Ao Vivo",
                    "tipo": "canal",
                    "grupo": group,
                    "ano": year,
                    "qualidade": qualidade,
                    "audio": audio,
                    "ao_vivo": True,
                    "capa": logo,
                    "url": url,
                    "urls": [url] if url else [],
                    "sinopse": f"Canal ao vivo da categoria {group}.",
                }
            elif url and url not in canais_map[key]["urls"]:
                canais_map[key]["urls"].append(url)
                merged_canais += 1

        elif tipo == "filme":
            base_title = clean_title(YEAR_RE.sub("", raw_title)) or raw_title
            norm_title = normalize_key(base_title) or base_title.lower()
            key = f"{norm_title}|{year}"
            if key not in filmes_map:
                extra = tmdb_lookup(base_title, "filme", year, cache, api_key, tmdb_budget)
                ficha = extra.get("ficha_tecnica") or {
                    "direcao": "",
                    "elenco": [],
                    "generos": [group],
                    "duracao": "",
                    "classificacao": "",
                    "pais": "",
                    "idioma": audio,
                }
                filmes_map[key] = {
                    "id": slug_id("mv", key),
                    "titulo": extra.get("titulo") or base_title,
                    "subtitulo": " • ".join(filter(None, [group, extra.get("ano") or year])),
                    "tipo": "filme",
                    "grupo": group,
                    "ano": extra.get("ano") or year,
                    "qualidade": qualidade,
                    "audio": audio,
                    "capa": extra.get("capa") or logo,
                    "backdrop": extra.get("backdrop") or logo,
                    "url": url,
                    "urls": [url] if url else [],
                    "sinopse": extra.get("sinopse") or f"Filme da categoria {group}.",
                    "ficha_tecnica": ficha,
                }
            elif url and url not in filmes_map[key]["urls"]:
                filmes_map[key]["urls"].append(url)
                merged_filmes += 1

        else:
            m = SERIES_RE.search(raw_title)
            if m:
                serie_name = clean_title(m.group(1)) or m.group(1).strip()
                season_num = int(m.group(2))
                ep_num = int(m.group(3))
            else:
                serie_name = clean_title(raw_title) or raw_title
                season_num = 1
                ep_num = 1

            s_key = normalize_key(serie_name) or serie_name.lower()
            if s_key not in series_map:
                extra = tmdb_lookup(serie_name, "serie", year, cache, api_key, tmdb_budget)
                ficha = extra.get("ficha_tecnica") or {
                    "direcao": "",
                    "elenco": [],
                    "generos": [group],
                    "duracao": "",
                    "classificacao": "",
                    "pais": "",
                    "idioma": audio,
                }
                series_map[s_key] = {
                    "id": slug_id("sr", s_key),
                    "titulo": extra.get("titulo") or serie_name,
                    "subtitulo": group,
                    "tipo": "serie",
                    "grupo": group,
                    "ano": extra.get("ano") or year,
                    "qualidade": qualidade,
                    "audio": audio,
                    "capa": extra.get("capa") or logo,
                    "backdrop": extra.get("backdrop") or logo,
                    "sinopse": extra.get("sinopse") or f"Série da categoria {group}.",
                    "ficha_tecnica": ficha,
                    "temporadas": {},
                }

            seasons = series_map[s_key]["temporadas"]
            seasons.setdefault(season_num, {})
            ep_key = f"s{season_num:02d}e{ep_num:02d}"
            if ep_key not in seasons[season_num]:
                seasons[season_num][ep_key] = {
                    "id": f"ep-{s_key}-{ep_key}",
                    "numero": ep_num,
                    "titulo": f"Ep. {ep_num:02d} • T{season_num:02d}",
                    "duracao": "",
                    "capa": logo,
                    "url": url,
                    "urls": [url] if url else [],
                }
            elif url and url not in seasons[season_num][ep_key]["urls"]:
                seasons[season_num][ep_key]["urls"].append(url)
                merged_episodios += 1

    series_list = []
    for s in series_map.values():
        temp_list = []
        for num in sorted(s["temporadas"].keys()):
            eps = sorted(s["temporadas"][num].values(), key=lambda x: x["numero"])
            temp_list.append({"numero": num, "titulo": f"Temporada {num}", "episodios": eps})
        s["temporadas"] = temp_list
        series_list.append(s)

    seen_urls: set[str] = set()
    for s in series_list:
        for t in s["temporadas"]:
            for ep in t["episodios"]:
                for u in ep.get("urls") or ([ep["url"]] if ep.get("url") else []):
                    if u:
                        seen_urls.add(u.strip())

    def reserve_and_filter(items: list[dict]) -> list[dict]:
        out = []
        for it in items:
            urls = [u.strip() for u in (it.get("urls") or ([it["url"]] if it.get("url") else [])) if u]
            if urls and all(u in seen_urls for u in urls):
                continue
            fresh = [u for u in urls if u not in seen_urls]
            for u in fresh:
                seen_urls.add(u)
            if fresh:
                it["urls"] = fresh
                it["url"] = fresh[0]
            out.append(it)
        return out

    filmes_final = reserve_and_filter(list(filmes_map.values()))
    canais_final = reserve_and_filter(list(canais_map.values()))

    atomic_write_json(cfg.out_dir / "canais.json", canais_final, minify=True)
    atomic_write_json(cfg.out_dir / "filmes.json", filmes_final, minify=True)
    atomic_write_json(cfg.out_dir / "series.json", series_list, minify=True)
    atomic_write_json(cfg.out_dir / "revisao.json", revisao_list, minify=True)

    filmes_idx = write_chunked_catalog(cfg.out_dir, "filmes", filmes_final, cfg.chunk_size)
    series_idx = write_chunked_catalog(cfg.out_dir, "series", series_list, cfg.chunk_size)

    epg_map = build_epg_map(cfg.epg_path, target_tvg_ids)
    atomic_write_json(cfg.out_dir / "epg.json", epg_map, minify=True)

    home_payload = {
        "prateleiras": [
            {"titulo": "Filmes em destaque", "itens": filmes_final[:16]},
            {"titulo": "Séries em destaque", "itens": series_list[:16]},
            {"titulo": "TV ao vivo", "itens": canais_final[:16]},
        ]
    }
    atomic_write_json(cfg.out_dir / "home.json", home_payload, minify=True)

    manifest = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "canais": {"total": len(canais_final), "endpoint": "./data/canais.json"},
        "filmes": filmes_idx,
        "series": series_idx,
        "epg": {"total_canais": len(epg_map), "endpoint": "./data/epg.json"},
    }
    atomic_write_json(cfg.out_dir / "manifest.json", manifest, minify=True)

    if cfg.use_tmdb:
        atomic_write_json(cfg.cache_path, cache, minify=True)

    usadas = max(0, cfg.tmdb_max) - tmdb_budget[0]
    print("=== RELATÓRIO ===")
    print(f"Canais:  {len(canais_final)} (variantes mescladas: {merged_canais})")
    print(f"Filmes:  {len(filmes_final)} em {len(filmes_idx['parts'])} parte(s)")
    print(f"Séries:  {len(series_list)} em {len(series_idx['parts'])} parte(s)")
    print(f"EPG:     {len(epg_map)} canais com grade")
    print(f"Revisão: {len(revisao_list)} itens ambíguos")
    if cfg.use_tmdb:
        print(f"TMDb:    {usadas} novas consultas (cache: {len(cache)} itens)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Gera os JSONs particionados do catálogo TIKAPLAY.")
    parser.add_argument("--m3u", type=Path, default=DEFAULT_M3U_PATH)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--cache", type=Path, default=DEFAULT_CACHE_PATH)
    parser.add_argument("--epg", type=Path, default=None)
    parser.add_argument("--chunk-size", type=int, default=DEFAULT_CHUNK_SIZE)
    parser.add_argument("--no-tmdb", action="store_true")
    parser.add_argument("--tmdb-max", type=int, default=DEFAULT_TMDB_MAX)
    args = parser.parse_args()
    cfg = CatalogConfig(
        m3u_path=args.m3u,
        out_dir=args.out_dir,
        cache_path=args.cache,
        epg_path=args.epg,
        use_tmdb=not args.no_tmdb,
        tmdb_max=args.tmdb_max,
        chunk_size=args.chunk_size,
    )
    build_catalog(cfg)


if __name__ == "__main__":
    main()
