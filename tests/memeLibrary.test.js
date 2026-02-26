import test from "node:test";
import assert from "node:assert/strict";
import {
  loadMemeAssets,
  resolveAssetMapWithOverrides,
  summarizeGestureAssets
} from "../app/src/assets/memeLibrary.js";

function makeDesktopApiRootFirst() {
  return {
    async listMemeAssets() {
      return {
        gestureFiles: [
          { name: "finger in mouth.jpg", absPath: "C:\\meme\\finger in mouth.jpg" },
          { name: "index finger up.jpg", absPath: "C:\\meme\\index finger up.jpg" },
          { name: "INDEX FINGER UP.JPG", absPath: "C:\\meme\\INDEX FINGER UP.JPG" },
          { name: "notes.txt", absPath: "C:\\meme\\notes.txt" }
        ],
        bannerFile: { name: "banner.jpg", absPath: "C:\\meme\\banner.jpg" },
        logoFile: { name: "logo.jpg", absPath: "C:\\meme\\logo.jpg" }
      };
    },
    toFileUrl(absPath) {
      return `file:///${absPath.replaceAll("\\", "/")}`;
    },
    async loadMemeManifest() {
      return { images: ["fallback.jpg"] };
    }
  };
}

test("loadMemeAssets uses root meme dir first and dedupes supported images", async () => {
  const assets = await loadMemeAssets({
    desktopApi: makeDesktopApiRootFirst(),
    locationHref: "file:///app/index.html"
  });

  assert.equal(assets.source, "root_meme_dir");
  assert.equal(assets.gestureImages.length, 2);
  assert.equal(assets.gestureImages[0].inferredGestureKey, "finger_in_mouth");
  assert.equal(assets.gestureImages[1].inferredGestureKey, "index_finger_up");
  assert.ok(assets.bannerImage.startsWith("file:///"));
  assert.ok(assets.logoImage.startsWith("file:///"));
});

test("loadMemeAssets falls back to manifest when root assets unavailable", async () => {
  const desktopApi = {
    async listMemeAssets() {
      return {
        gestureFiles: [],
        bannerFile: null,
        logoFile: null
      };
    },
    async loadMemeManifest() {
      return {
        images: ["finger in mouth.jpg", "finger in mouth.jpg", "index finger up.jpg", "bad.gif"]
      };
    }
  };

  const assets = await loadMemeAssets({
    desktopApi,
    locationHref: "file:///app/index.html"
  });

  assert.equal(assets.source, "manifest_fallback");
  assert.equal(assets.gestureImages.length, 2);
  assert.equal(assets.gestureImages[0].inferredGestureKey, "finger_in_mouth");
  assert.equal(assets.gestureImages[1].inferredGestureKey, "index_finger_up");
});

test("loadMemeAssets works without desktopAPI using fetch manifest fallback", async () => {
  const fetchImpl = async () => ({
    ok: true,
    async json() {
      return { images: ["finger in mouth.jpg", "index finger up.jpg"] };
    }
  });

  const assets = await loadMemeAssets({
    desktopApi: null,
    fetchImpl,
    locationHref: "http://localhost/app/index.html"
  });

  assert.equal(assets.source, "manifest_web_fallback");
  assert.equal(assets.gestureImages.length, 2);
  assert.equal(assets.gestureImages[0].inferredGestureKey, "finger_in_mouth");
});

test("asset mapping helpers resolve overrides and summarize status", () => {
  const gestureImages = [
    { fileName: "finger in mouth.jpg", inferredGestureKey: "finger_in_mouth" },
    { fileName: "mystery.jpg", inferredGestureKey: null },
    { fileName: "skip.jpg", inferredGestureKey: null }
  ];

  const mapped = resolveAssetMapWithOverrides(gestureImages, {
    "mystery.jpg": "index_finger_up",
    "skip.jpg": "ignore"
  });
  const summary = summarizeGestureAssets(mapped);

  assert.equal(summary.mapped, 2);
  assert.equal(summary.ignored, 1);
  assert.equal(summary.unresolved, 0);
});
