import { createHash } from "node:crypto";
import { link, mkdtemp, rename, rm, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { MapData } from "#core/data/roads.ts";
import type { Traffic } from "#core/data/traffic.ts";

function sha256(bytes: Buffer | string) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function snapshotFiles(city: MapData, traffic: Traffic) {
  if (!city.roads.length || !traffic.signs.length)
    throw Error("Refusing to publish an empty road or sign layer");
  const roads = new Set(city.roads.map((r) => r.id));
  const signs = new Set<string>();
  for (const sign of traffic.signs) {
    if (
      signs.has(sign.id) ||
      !Number.isFinite(sign.lat) ||
      !Number.isFinite(sign.lng) ||
      (sign.candidateWay !== null && !roads.has(sign.candidateWay))
    )
      throw Error("Invalid sign or road reference: " + sign.id);
    signs.add(sign.id);
  }
  const cityBytes = Buffer.from(JSON.stringify(city));
  const trafficBytes = Buffer.from(JSON.stringify(traffic));
  const cityHash = sha256(cityBytes);
  const trafficHash = sha256(trafficBytes);
  const version = sha256(cityHash + ":" + trafficHash);
  const manifest = { version, city: cityHash, traffic: trafficHash };
  return {
    version,
    files: {
      "city.json": cityBytes,
      "traffic.json": trafficBytes,
      "snapshot.json": Buffer.from(JSON.stringify(manifest) + "\n"),
    },
  };
}

type Files = ReturnType<typeof snapshotFiles>["files"];

// Stage on the destination filesystem. Keep originals until the SQL transaction
// has committed. The static loader accepts files only against the final manifest.
export async function publishStatic(
  directory: string,
  transaction: (install: (files: Files) => Promise<void>) => Promise<void>,
) {
  const stage = await mkdtemp(join(directory, ".snapshot-stage-"));
  const installed: { path: string; original?: string }[] = [];
  try {
    await transaction(async (files) => {
      for (const [file, bytes] of Object.entries(files))
        await writeFile(join(stage, file), bytes, { flag: "wx" });
      for (const file of ["city.json", "traffic.json", "snapshot.json"]) {
        const path = join(directory, file);
        const original = join(stage, file + ".old");
        let exists = true;
        try {
          await link(path, original);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          exists = false;
        }
        await rename(join(stage, file), path);
        installed.push({ path, original: exists ? original : undefined });
      }
    });
  } catch (error) {
    // If restoration itself fails, leave the stage directory for recovery.
    for (const { path, original } of installed) {
      if (original) await rename(original, path);
      else await unlink(path);
    }
    await rm(stage, { recursive: true });
    throw error;
  }
  await rm(stage, { recursive: true });
}
