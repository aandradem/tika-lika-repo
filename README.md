# TIKAPLAY (`tika-lika`)

Player de streaming responsivo em Dark Mode (`#07090d` / `#10141c` com destaque `#e50914`) com atualização automática do catálogo IPTV via **GitHub Actions** e **Python**.

## Estrutura do Repositório

```text
tika-lika/
├── .github/
│   └── workflows/
│       └── atualizar-catalogo.yml
├── data/
│   ├── canais.json
│   ├── filmes.json
│   ├── series.json
│   └── revisao.json
├── scripts/
│   └── gerar_catalogo.py
├── tests/
│   └── test_gerar_catalogo.py
├── .gitignore
├── index.html
├── style.css
├── app.js
└── README.md
```

## Como configurar no GitHub (sem ambiente local)

1. Suba todos os arquivos deste pacote na branch `main` do repositório.
2. Em **Settings → Secrets and variables → Actions**, crie:
   - `M3U_FONTE_URL` *(obrigatório)*: URL pura da playlist (`http://...` ou `https://...`, **sem** `${{ secrets... }}`).
   - `M3U_RESERVA_URL` *(opcional)*: URL espelho caso a principal dê timeout no runner.
   - `TMDB_API_KEY` *(opcional)*: chave da API do TMDb para enriquecer sinopses, capas e backdrops.
   - `M3U_USER_AGENT` e `M3U_REFERER` *(opcionais)*: somente se o servidor IPTV exigir.
3. Em **Settings → Pages**, ative o GitHub Pages apontando para `main` e pasta `/ (root)`.
4. Vá em **Actions → Atualizar Catálogo TIKAPLAY → Run workflow** para gerar os JSONs automaticamente.
