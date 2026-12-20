import assert from "node:assert/strict";
import test from "node:test";
import { missingOfflineKeys } from "#storage/cache-inputs.ts";

test("offline rebuild needs only the cached OSM, elevation and Mapillary inputs", () => {
  const keys = missingOfflineKeys(new Set());
  assert.equal(keys.length, 1 + 4 + 20 + 2 * 56);
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(missingOfflineKeys(new Set(keys)), []);
});

test("preflight lists all missing sources using their existing keys", () => {
  const present = new Set(missingOfflineKeys(new Set()));
  const missing = [
    "osm/map/12.115,49.021,12.148,49.036",
    "overpass/roads/4aefb3d4d58581ecd71079defd00e9416f07d92f7863a13c60adc6bd49e10cb7",
    "terrain/4369/2811",
    "terrain/4371",
    "terrain/4372",
    "mapillary/traffic_sign/14/8746/5628",
    "mapillary/point/14/8746/5628",
  ];
  for (const key of missing) present.delete(key);
  assert.deepEqual(missingOfflineKeys(present), missing);
});
