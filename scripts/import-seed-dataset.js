#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 1) {
    const part = argv[i];
    if (part === "--accept-license") {
      args.acceptLicense = true;
      continue;
    }
    const [key, value] = part.split("=");
    if (key.startsWith("--")) {
      args[key.slice(2)] = value ?? argv[i + 1];
      if (value == null) i += 1;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  const projectRoot = process.cwd();
  const manifestPath = path.join(projectRoot, "datasets", "seed-manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const sourceId = String(args.source || "");

  if (!args.acceptLicense) {
    throw new Error("License not accepted. Re-run with --accept-license.");
  }
  if (!sourceId) {
    throw new Error("Missing --source <id>.");
  }

  const source = (manifest.sources || []).find((item) => item.id === sourceId);
  if (!source) {
    throw new Error(`Unknown source id: ${sourceId}`);
  }

  const outDir = path.join(projectRoot, "datasets", "seed-cache");
  await mkdir(outDir, { recursive: true });
  const outPath = path.join(outDir, `${sourceId}.json`);

  const payload = {
    importedAt: Date.now(),
    source,
    records: []
  };

  await writeFile(outPath, JSON.stringify(payload, null, 2), "utf8");
  const checksum = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  console.log(`Imported seed metadata only to ${outPath}`);
  console.log(`sha256=${checksum}`);
}

main().catch((error) => {
  console.error(`Seed import failed: ${error.message || String(error)}`);
  process.exit(1);
});
