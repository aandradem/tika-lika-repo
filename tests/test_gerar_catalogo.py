import json
from pathlib import Path

from scripts import gerar_catalogo as gc


def test_parse_m3u_attrs_vlc_and_malformed(tmp_path: Path) -> None:
    m3u = tmp_path / "lista.m3u"
    m3u.write_text(
        "\n".join([
            "#EXTM3U",
            "http://orphan.example/stream.m3u8",
            '#EXTINF:-1 tvg-logo="https://img/a.png" group-title=Canais,Canal A',
            "#EXTVLCOPT:http-user-agent=VLC",
            "https://live.example/a.m3u8",
            "#EXTINF:-1 group-title='Filmes 2025',Filme \\\"Teste\\\"",
            "https://vod.example/filme.mp4",
        ]),
        encoding="utf-8",
    )
    items = gc.parse_m3u(m3u)
    assert len(items) == 2
    assert items[0]["group"] == "Canais"
    assert items[0]["vlc_opts"] == ["http-user-agent=VLC"]
    assert items[1]["raw_title"] == 'Filme "Teste"'


def test_classify_strict_and_normalize_key() -> None:
    assert (
        gc.classify_strict({"raw_title": "Show S01E01", "logo": "", "group": "Geral", "url": "", "vlc_opts": []})
        == "serie"
    )
    assert (
        gc.classify_strict(
            {"raw_title": "Filmes e Séries", "logo": "", "group": "Filmes e Séries", "url": "http://x", "vlc_opts": []}
        )
        == "revisao"
    )
    assert gc.normalize_key("Ação 1080P DUAL (2024)") == "acao 2024"


def test_slug_id_avoids_short_md5_collision() -> None:
    id_a = gc.slug_id("mv", "Matrix 1999")
    id_b = gc.slug_id("mv", "Matrix 1999")
    id_c = gc.slug_id("mv", "Matrix 2003")
    assert id_a == id_b
    assert id_a != id_c
    assert len(id_a.split("-")[-1]) == 16


def test_load_cache_rejects_non_dict_and_corrupt_json(tmp_path: Path, caplog) -> None:
    bad = tmp_path / "cache.json"
    bad.write_text("[1, 2, 3]", encoding="utf-8")
    assert gc.load_cache(bad) == {}
    assert any("esperado objeto JSON" in rec.message for rec in caplog.records)

    corrupt = tmp_path / "corrupt.json"
    corrupt.write_text("{invalido", encoding="utf-8")
    assert gc.load_cache(corrupt) == {}


def test_build_catalog_reserves_secondary_urls_and_atomic_output(tmp_path: Path) -> None:
    shared_backup = "https://shared.example/backup.m3u8"
    m3u = tmp_path / "lista.m3u"
    m3u.write_text(
        "\n".join([
            "#EXTM3U",
            '#EXTINF:-1 group-title="Séries",Serie X S01E01',
            shared_backup,
            '#EXTINF:-1 group-title="Séries",Serie X S01E01',
            "https://series.example/x-s01e01-alt.m3u8",
            '#EXTINF:-1 group-title="Filmes",Filme Y 2024',
            "https://series.example/x-s01e01-alt.m3u8",
        ]),
        encoding="utf-8",
    )
    out_dir = tmp_path / "out"
    cache_path = tmp_path / "cache.json"
    cfg = gc.CatalogConfig(m3u_path=m3u, out_dir=out_dir, cache_path=cache_path)
    gc.build_catalog(cfg)

    series = json.loads((out_dir / "series.json").read_text(encoding="utf-8"))
    filmes = json.loads((out_dir / "filmes.json").read_text(encoding="utf-8"))
    assert len(series) == 1
    assert "https://series.example/x-s01e01-alt.m3u8" in series[0]["temporadas"][0]["episodios"][0]["urls"]
    assert filmes == []
    assert list(out_dir.glob("*.tmp")) == []
