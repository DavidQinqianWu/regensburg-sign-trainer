import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, unlink } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { mapPoint } from "#core/algorithms/roads/geometry.ts";
import { chamfer, coverCell, coverReach, createGroundCover, housesByTile, loadGroundIndex, photoBounds, photoMargin, tilesAlong } from "#core/regensburg/groundPhoto.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import { packLine } from "#core/regensburg/surroundings.ts";
import { surveyRoute } from "../../scripts/import/surveyRoute.ts";
import { jpegSize, mapUrl, readCapabilities } from "../../scripts/import/wms.ts";

const capabilities = (version: string, crs = "EPSG:25832 EPSG:4326") => {
  const [root, tag] = version < "1.3" ? ["WMT_MS_Capabilities", "SRS"] : ["WMS_Capabilities", "CRS"];
  return `<?xml version="1.0"?><${root} version="${version}"><Service><Name>WMS</Name></Service><Capability><Request><GetMap><Format>image/png</Format><Format>image/jpeg</Format></GetMap></Request>
<Layer><Title>DOP</Title>${crs.split(" ").map((c) => `<${tag}>${c}</${tag}>`).join("")}<Layer><Name>by_dop20cir</Name></Layer><Layer queryable="1"><Name>by_dop20c</Name></Layer><Layer><Name>by_dop20_info</Name></Layer></Layer></Capability></${root}>`;
};

test("the corners of a picture are the corners of its tile plus the margin", () => {
  const b = photoBounds(-28, 20);
  const northWest = mapPoint({ lat: b.north, lng: b.west }),
    southEast = mapPoint({ lat: b.south, lng: b.east });
  const near = (a: number[], c: number[]) => a.forEach((v, k) => assert.ok(Math.abs(v - c[k]!) < 1e-4, `${a} ${c}`));
  near(northWest, [-28 * tileSize - photoMargin, 20 * tileSize - photoMargin]);
  near(southEast, [-27 * tileSize + photoMargin, 21 * tileSize + photoMargin]);
});

test("the axis order follows the version of the map server", () => {
  const b = photoBounds(-28, 20);
  const box = (version: string, crs?: string) => {
    const wms = readCapabilities("https://maps.example/wms?token=1", capabilities(version, crs));
    assert.equal(wms.layer, "by_dop20c");
    const q = new URL(mapUrl(wms, b, 672, "image/jpeg")).searchParams;
    assert.equal(q.get("token"), "1");
    assert.equal(q.get(version < "1.3" ? "SRS" : "CRS"), wms.crs);
    return q.get("BBOX")!.split(",").map(Number);
  };
  const close = (a: number[], c: number[]) => a.forEach((v, k) => assert.ok(Math.abs(v - c[k]!) < 1e-6));
  close(box("1.1.1"), [b.west, b.south, b.east, b.north]);
  close(box("1.3.0"), [b.south, b.west, b.north, b.east]);
  close(box("1.3.0", "CRS:84"), [b.west, b.south, b.east, b.north]);
  // Web Mercator bends less than a millimetre per metre across one tile.
  const [, south, , north] = box("1.3.0", "EPSG:25832 EPSG:3857") as [number, number, number, number];
  const y = (lat: number) => 6378137 * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  assert.ok(Math.abs((y((b.south + b.north) / 2) - (south + north) / 2) / (north - south)) * 168 < 0.01);
  assert.throws(() => box("1.3.0", "EPSG:25832"), /coordinate system/);
  assert.throws(() => readCapabilities("x", "<html>Blocked by policy</html>"), /Blocked by policy/);
});

test("the pictures cover the route and little else", () => {
  const tiles = tilesAlong(surveyRoute, 130);
  const has = new Set(tiles.map((t) => t.join()));
  assert.equal(has.size, tiles.length);
  assert.ok(tiles.length > 250 && tiles.length < 340, String(tiles.length));
  for (const [x, z] of surveyRoute)
    for (const [dx, dz] of [[0, 0], [129, 0], [-129, 0], [0, 129], [0, -129]] as const)
      assert.ok(has.has([Math.floor((x + dx) / tileSize), Math.floor((z + dz) / tileSize)].join()), `${x} ${z}`);
});

test("the photo keeps its distance from drawn surfaces and fades towards the end of the strip", () => {
  const cover = createGroundCover(-3, 5);
  const [x0, z0] = [-480, 800];
  // A road 6 m wide from north to south, 40 m from the western edge.
  const [w, e] = [x0 + 37, x0 + 43];
  cover.surfaces([w, 0, z0, e, 0, z0, e, 0, z0 + 160, e, 0, z0 + 160, w, 0, z0 + 160, w, 0, z0]);
  cover.surfaces([x0 + 90, -9, z0, x0 + 99, -9, z0, x0 + 99, -9, z0 + 99], (_, y) => y < -5);
  cover.house([[x0 + 100, z0 + 50], [x0 + 110, z0 + 50], [x0 + 110, z0 + 60], [x0 + 100, z0 + 60]]);
  // Two houses close to the road, the second one outside the town.
  for (const z of [z0 + 20, z0 + 120]) cover.house([[e + 5, z], [e + 15, z], [e + 15, z + 10], [e + 5, z + 10]]);
  const bytes = cover.settle((i) => i > -4, (p) => (p[1] < z0 + 100 ? 1 : 0));
  const at = (x: number, z: number) => {
    const [u, v] = [Math.floor((x - x0 + photoMargin) / coverCell), Math.floor((z - z0 + photoMargin) / coverCell)];
    const k = (v * cover.cells + u) * 4;
    return { gap: (bytes[k]! / 255) * coverReach, rim: bytes[k + 1]! / 255, yard: bytes[k + 2]! / 255 };
  };
  assert.equal(at(x0 + 40, z0 + 80).gap, 0);
  assert.equal(at(x0 + 105, z0 + 55).gap, 0);
  for (const d of [1, 2, 3]) {
    assert.ok(Math.abs(at(e + d, z0 + 80).gap - d) < 0.3);
    assert.ok(Math.abs(at(w - d, z0 + 80).gap - d) < 0.3);
    assert.ok(Math.abs(at(x0 + 105, z0 + 60 + d).gap - d) < 0.3);
  }
  // In a town the ground between pavement and house is paved, not a photo.
  assert.equal(at(e + 2.5, z0 + 25).yard, 1);
  assert.equal(at(e + 2.5, z0 + 125).yard, 0);
  assert.equal(at(e + 30, z0 + 25).yard, 0);
  // The tunnel leaves no trace, and the west has no photo.
  assert.equal(at(x0 + 97, z0 + 20).gap, coverReach);
  assert.ok(at(x0 + 1, z0 + 80).rim < 0.1);
  assert.equal(at(x0 + 60, z0 + 80).rim, 1);
  assert.equal(at(x0 + 159, z0 + 80).rim, 1);
  assert.equal(cover.stale, false);
  cover.surfaces([w, 0, z0, e, 0, z0, e, 0, z0 + 160]);
  assert.equal(cover.stale, false, "Nothing new was drawn");
});

test("distances are right in every direction", () => {
  const n = 21,
    d = new Float32Array(n * n).fill(Infinity);
  d[10 * n + 10] = 0;
  chamfer(d, n, 0.5);
  for (const [u, v] of [[0, 10], [20, 10], [10, 0], [10, 20], [0, 0], [20, 20], [20, 0], [0, 20], [14, 3]] as const)
    assert.ok(Math.abs(d[v * n + u]! / (Math.hypot(u - 10, v - 10) * 0.5) - 1) < 0.09);
});

test("a house on the border belongs to both pictures", () => {
  const outline = packLine([[158, 10], [170, 10], [170, 20], [158, 20]]);
  const tiles = housesByTile([[1, 0, 0, 0, "", outline]], (i) => i < 2);
  assert.deepEqual([...tiles.keys()].sort(), ["0:0", "1:0"]);
});

test("missing photos are no error", async () => {
  assert.equal(await loadGroundIndex(async () => new Response("no", { status: 404 })), undefined);
  assert.equal(await loadGroundIndex(async () => new Response("<!doctype html>")), undefined);
  assert.equal(await loadGroundIndex(async () => new Response('{"tiles":[]}')), undefined);
  assert.equal(await loadGroundIndex(async () => Promise.reject(Error("offline"))), undefined);
});

// A JPEG header with the asked size, padded to a plausible length.
function fakeJpeg(size: number) {
  const bytes = Buffer.alloc(3000);
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, size >> 8, size & 255, size >> 8, size & 255, 1]).copy(bytes);
  return bytes;
}
test("the import asks politely, retries, continues and never names anyone", async () => {
  assert.deepEqual(jpegSize(fakeJpeg(672)), [672, 672]);
  let busy = 2,
    maps = 0,
    open = 0,
    most = 0;
  const agents = new Set<string>();
  const serve = (request: IncomingMessage, response: ServerResponse) => {
    const q = new URL(request.url!, "http://x").searchParams;
    agents.add(request.headers["user-agent"]!);
    if (q.get("REQUEST") === "GetCapabilities") return response.end(capabilities("1.3.0"));
    maps++;
    most = Math.max(most, ++open);
    setTimeout(() => {
      open--;
      if (busy-- > 0) return response.writeHead(503).end("busy");
      response.writeHead(200, { "Content-Type": "image/jpeg" }).end(fakeJpeg(Number(q.get("WIDTH"))));
    }, 1);
  };
  const server = createServer(serve).listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  const out = await mkdtemp(join(tmpdir(), "ground-"));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/wms`;
    const run = () => promisify(execFile)(process.execPath, ["scripts/import/ground.ts", "--server", url, "--out", out, "--pause", "0"]);
    await run();
    const index = JSON.parse(await readFile(join(out, "index.json"), "utf8"));
    const count = tilesAlong(surveyRoute, 130).length;
    assert.equal(index.tiles.length, count);
    assert.equal(index.pixels, 672);
    assert.equal((await readdir(out)).filter((f) => f.endsWith(".jpg")).length, count);
    assert.equal(maps, count + 2, "Samples are kept and two busy answers repeated");
    assert.ok(most <= 2);
    assert.deepEqual([...agents], ["ground-photo-import/1.0"]);
    // Only what is missing is loaded again.
    await unlink(join(out, `${index.tiles[3].join("_")}.jpg`));
    maps = 0;
    await run();
    assert.equal(maps, 1);
  } finally {
    server.close();
    await rm(out, { recursive: true });
  }
});
