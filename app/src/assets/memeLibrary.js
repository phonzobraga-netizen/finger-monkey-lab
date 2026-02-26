import { ASSET_CONFIG } from "../config.js";
import { inferGestureKeyFromFileName } from "../vision/poseDetector.js";

function sanitizeFileName(rawName) {
  if (typeof rawName !== "string") return "";
  const trimmed = rawName.trim();
  if (!trimmed) return "";
  const normalized = trimmed.replaceAll("\\", "/");
  const parts = normalized.split("/");
  const fileName = parts[parts.length - 1];
  if (!fileName || fileName === "." || fileName === "..") return "";
  return fileName;
}

function isSupportedImage(name) {
  const lower = String(name || "").toLowerCase();
  return ASSET_CONFIG.supportedImageExt.some((ext) => lower.endsWith(ext));
}

function uniqueBy(items, keyGetter) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = keyGetter(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function classifyGestureAsset(fileName, url, sourcePath = null) {
  return {
    fileName,
    url,
    sourcePath,
    inferredGestureKey: inferGestureKeyFromFileName(fileName)
  };
}

export function resolveAssetMapWithOverrides(gestureImages, overrides = {}) {
  return gestureImages.map((asset) => {
    const selected = overrides[asset.fileName];
    return {
      ...asset,
      selectedGestureKey: selected || asset.inferredGestureKey || null
    };
  });
}

export async function loadMemeAssets({
  desktopApi = globalThis.window?.desktopAPI,
  locationHref = globalThis.window?.location?.href || "http://localhost/",
  fetchImpl = globalThis.fetch
} = {}) {
  async function loadManifestViaFetch() {
    if (typeof fetchImpl !== "function") return null;
    try {
      const manifestUrl = new URL("./public/memes/manifest.json", locationHref).toString();
      const response = await fetchImpl(manifestUrl, { cache: "no-store" });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  }

  const rootAssets =
    desktopApi && typeof desktopApi.listMemeAssets === "function" ? await desktopApi.listMemeAssets() : null;
  const fileUrl = desktopApi && typeof desktopApi.toFileUrl === "function" ? desktopApi.toFileUrl.bind(desktopApi) : null;

  if (rootAssets && Array.isArray(rootAssets.gestureFiles) && rootAssets.gestureFiles.length > 0 && fileUrl) {
    const gestureImages = uniqueBy(
      rootAssets.gestureFiles
        .filter((item) => sanitizeFileName(item?.name) && isSupportedImage(item?.name))
        .map((item) => {
          const fileName = sanitizeFileName(item.name);
          return classifyGestureAsset(fileName, fileUrl(item.absPath), item.absPath);
        }),
      (item) => item.fileName.toLowerCase()
    );

    if (!gestureImages.length) {
      throw new Error("No usable gesture images found in root meme directory.");
    }

    const bannerImage = rootAssets.bannerFile ? fileUrl(rootAssets.bannerFile.absPath) : null;
    const logoImage = rootAssets.logoFile ? fileUrl(rootAssets.logoFile.absPath) : null;

    return {
      source: "root_meme_dir",
      gestureImages,
      bannerImage,
      logoImage
    };
  }

  const manifest =
    desktopApi && typeof desktopApi.loadMemeManifest === "function"
      ? await desktopApi.loadMemeManifest()
      : await loadManifestViaFetch();

  if (!manifest) {
    throw new Error("No asset source available. Provide root meme files or a readable manifest.");
  }
  const names = uniqueBy(
    (Array.isArray(manifest?.images) ? manifest.images : [])
      .map((name) => sanitizeFileName(name))
      .filter((name) => name && isSupportedImage(name)),
    (name) => name.toLowerCase()
  );

  if (!names.length) {
    throw new Error("Meme manifest has no usable images.");
  }

  const gestureImages = names.map((fileName) =>
    classifyGestureAsset(
      fileName,
      new URL(`./public/memes/${encodeURIComponent(fileName)}`, locationHref).toString(),
      null
    )
  );

  return {
    source: desktopApi ? "manifest_fallback" : "manifest_web_fallback",
    gestureImages,
    bannerImage: new URL(ASSET_CONFIG.fallbackBanner, locationHref).toString(),
    logoImage: new URL(ASSET_CONFIG.fallbackLogo, locationHref).toString()
  };
}

export function summarizeGestureAssets(mappedAssets) {
  const summary = {
    mapped: 0,
    ignored: 0,
    unresolved: 0
  };

  for (const item of mappedAssets) {
    if (item.selectedGestureKey === "ignore") {
      summary.ignored += 1;
    } else if (item.selectedGestureKey) {
      summary.mapped += 1;
    } else {
      summary.unresolved += 1;
    }
  }

  return summary;
}
