const FALLBACK_LOGO = "./assets/logo-fallback.svg";
let cachedIndex = null;

export async function getCatalogIndex(forceRefresh = false) {
  if (cachedIndex && !forceRefresh) return cachedIndex;
  const res = await fetch("./catalog/index.json", { cache: "no-store" });
  if (!res.ok) throw new Error(`Falha ao carregar index.json (${res.status})`);
  cachedIndex = await res.json();
  return cachedIndex;
}

export async function loadCategoryPart(categoryId, part = 1) {
  const index = await getCatalogIndex();
  const cat = index.categories.find((c) => c.id === categoryId);
  if (!cat || !cat.parts?.length) {
    return { category: null, items: [], part: 1, totalParts: 0 };
  }

  const partMeta = cat.parts.find((p) => p.part === part) || cat.parts[0];
  const cleanPath = partMeta.file.replace(/^\.\//, "");
  const res = await fetch(`./${cleanPath}`);
  if (!res.ok) throw new Error(`Falha ao carregar parte ${partMeta.part} (${res.status})`);

  const data = await res.json();
  const items = (data.items || []).map((item) => ({
    ...item,
    logo: item.logo || FALLBACK_LOGO,
  }));

  return {
    category: cat,
    items,
    part: data.part,
    totalParts: data.total_parts,
  };
}

export function bindImageFallback(imgEl, fallback = FALLBACK_LOGO) {
  if (!imgEl) return;
  imgEl.addEventListener(
    "error",
    () => {
      if (imgEl.dataset.fallbackApplied) return;
      imgEl.dataset.fallbackApplied = "1";
      imgEl.src = fallback;
    },
    { once: true }
  );
}
