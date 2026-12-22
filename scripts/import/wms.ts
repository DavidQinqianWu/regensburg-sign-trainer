import type { Bounds } from "#core/regensburg/groundPhoto.ts";

// A small client for one map server (WMS). It asks what the server offers,
// then requests pictures one by one and waits when the server is busy.
const agent = { "User-Agent": "ground-photo-import/1.0" };
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export type Wms = { server: string; version: string; layer: string; crs: string; formats: string[] };

// Local metres are linear in degrees. Web Mercator is as good across a single
// tile, where it bends by a few millimetres. A projected grid such as UTM is
// not: the picture would arrive turned by a fraction of a degree.
const systems = ["EPSG:4326", "CRS:84", "EPSG:4258", "EPSG:3857", "EPSG:900913"];

export function readCapabilities(server: string, xml: string, wish = /dop20c$/): Wms {
  const version = xml.match(/<(?:WMT_MS_Capabilities|WMS_Capabilities)[^>]*\sversion="([\d.]+)"/)?.[1];
  if (!version) throw Error("No WMS capabilities: " + readable(xml));
  const names = [...xml.matchAll(/<Layer[\s>][\s\S]*?<Name>([^<]+)<\/Name>/g)].map((m) => m[1]!.trim());
  const layer = names.find((n) => wish.test(n)) ?? names.find((n) => /dop/i.test(n) && !/(cir|info|_?ir$|umring)/i.test(n));
  if (!layer) throw Error("No aerial photo among the layers: " + names.join(", "));
  const offered = new Set([...xml.matchAll(/<(?:SRS|CRS)>([^<]+)</g)].flatMap((m) => m[1]!.trim().split(/\s+/)));
  const crs = systems.find((s) => offered.has(s));
  if (!crs) throw Error("No usable coordinate system among: " + [...offered].join(", "));
  const formats = [...(xml.match(/<GetMap>[\s\S]*?<\/GetMap>/)?.[0] ?? "").matchAll(/<Format>([^<]+)</g)].map((m) => m[1]!.trim());
  return { server, version, layer, crs, formats };
}

export function mapUrl(wms: Wms, bounds: Bounds, pixels: number, format: "image/jpeg" | "image/png") {
  const { west, south, east, north } = bounds;
  const modern = wms.version >= "1.3";
  let box = [west, south, east, north];
  // Since 1.3.0 the axes follow the coordinate system: latitude comes first.
  if (modern && /^EPSG:(4326|4258)$/.test(wms.crs)) box = [south, west, north, east];
  if (/3857|900913/.test(wms.crs)) {
    const radius = 6378137;
    const y = (lat: number) => radius * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
    box = [(west * radius * Math.PI) / 180, y(south), (east * radius * Math.PI) / 180, y(north)];
  }
  return withQuery(wms.server, {
    SERVICE: "WMS",
    VERSION: wms.version,
    REQUEST: "GetMap",
    LAYERS: wms.layer,
    STYLES: "",
    [modern ? "CRS" : "SRS"]: wms.crs,
    BBOX: box.map((n) => n.toFixed(9)).join(","),
    WIDTH: String(pixels),
    HEIGHT: String(pixels),
    FORMAT: format,
  });
}
function withQuery(server: string, query: Record<string, string>) {
  const url = new URL(server);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return url.href;
}
const readable = (text: string) => text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);

class Refused extends Error {}
/** Four attempts with growing pauses. A plain refusal is final at once. */
export async function get(url: string, pause = 2000): Promise<{ type: string; bytes: Buffer }> {
  for (let attempt = 0; ; attempt++)
    try {
      const response = await fetch(url, { headers: agent, signal: AbortSignal.timeout(60_000) });
      const bytes = Buffer.from(await response.arrayBuffer());
      if (response.ok) return { type: response.headers.get("content-type") ?? "", bytes };
      const problem = `${response.status} ${new URL(url).host} ${readable(bytes.toString("utf8", 0, 2000))}`;
      if (response.status < 500 && response.status !== 429) throw new Refused(problem);
      const asked = Number(response.headers.get("retry-after")) * 1000;
      if (asked > 0) await wait(Math.min(asked, 60_000));
      throw Error(problem);
    } catch (e) {
      const { message, cause } = e as Error;
      if (e instanceof Refused || attempt === 3) throw Error(cause ? `${message}: ${(cause as Error).message}` : message);
      await wait(pause * 2 ** attempt);
    }
}

export async function openWms(server: string, pause?: number) {
  // Version 1.1.1 has no trap in the order of the axes. A server that only
  // knows a later version answers with that one.
  const { bytes } = await get(withQuery(server, { SERVICE: "WMS", VERSION: "1.1.1", REQUEST: "GetCapabilities" }), pause);
  return readCapabilities(server, bytes.toString());
}

export async function picture(wms: Wms, bounds: Bounds, pixels: number, format: "image/jpeg" | "image/png", pause?: number) {
  const { type, bytes } = await get(mapUrl(wms, bounds, pixels, format), pause);
  const size = format === "image/jpeg" ? jpegSize(bytes) : pngSize(bytes);
  // Errors arrive as XML with status 200.
  if (!size) throw Error(`Not a picture (${type}): ${readable(bytes.toString("utf8", 0, 2000))}`);
  if (size[0] !== pixels || size[1] !== pixels) throw Error(`Picture of ${size.join(" × ")} pixels instead of ${pixels}`);
  return bytes;
}

/** Width and height from the header, undefined if the bytes are no JPEG. */
export function jpegSize(b: Uint8Array): [number, number] | undefined {
  if (b[0] !== 0xff || b[1] !== 0xd8) return;
  for (let k = 2; k + 8 < b.length && b[k] === 0xff; k += 2 + b[k + 2]! * 256 + b[k + 3]!) {
    const marker = b[k + 1]!;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [b[k + 7]! * 256 + b[k + 8]!, b[k + 5]! * 256 + b[k + 6]!];
  }
}
const pngSize = (b: Buffer): [number, number] | undefined => (b.length > 24 && b.readUInt32BE(0) === 0x89504e47 ? [b.readUInt32BE(16), b.readUInt32BE(20)] : undefined);
