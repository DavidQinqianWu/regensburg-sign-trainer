import type { MapData } from "./roads.ts";
import type { Traffic } from "./traffic.ts";

async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}

async function readPair(request: typeof fetch) {
  const manifest = await request("snapshot.json", { cache: "no-store" });
  if (!manifest.ok) throw Error("Map manifest unavailable");
  const { version, city, traffic } = await manifest.json();
  if (
    version !==
    (await digest(new TextEncoder().encode(city + ":" + traffic).buffer))
  )
    throw Error("Invalid snapshot manifest");
  async function layer<T>(name: string, hash: string): Promise<T> {
    const response = await request(name + ".json?v=" + version, {
      cache: "no-store",
    });
    if (!response.ok) throw Error("Missing " + name);
    const bytes = await response.arrayBuffer();
    if ((await digest(bytes)) !== hash)
      throw Error("Snapshot mismatch: " + name);
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  const [roads, signs] = await Promise.all([
    layer<MapData>("city", city),
    layer<Traffic>("traffic", traffic),
  ]);
  return { city: roads, traffic: signs, version: version as string };
}

export async function loadSnapshot(request: typeof fetch = fetch) {
  // A static export may have switched between requests. Never mix versions.
  return readPair(request).catch(() => readPair(request));
}
