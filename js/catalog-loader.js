export async function loadCategoryIndex(basePath = "./data/filmes") {
  const cleanBase = basePath.replace(/\/+$/, "");
  const res = await fetch(`${cleanBase}/index.json`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Falha ao carregar index.json (${res.status})`);
  }
  return res.json();
}

export async function loadCategoryItems(entry, basePath = "./data/filmes") {
  const cleanBase = basePath.replace(/\/+$/, "");
  const fileName = entry?.file || `${entry?.id || "outros"}.json`;
  const res = await fetch(`${cleanBase}/${fileName}`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Falha ao carregar categoria ${fileName} (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data.items) ? data.items : [];
}

export async function loadAllCategories(basePath = "./data/filmes") {
  const index = await loadCategoryIndex(basePath);
  const categories = Array.isArray(index.categories) ? index.categories : [];
  const entries = await Promise.all(
    categories.map(async (cat) => ({
      ...cat,
      items: await loadCategoryItems(cat, basePath),
    }))
  );
  return { index, categories: entries };
}
