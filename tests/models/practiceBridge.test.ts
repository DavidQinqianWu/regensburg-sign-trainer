import test from "node:test";
import assert from "node:assert/strict";
import * as T from "three";
import { practiceBridge } from "#web/models/scenery/practiceBridge.ts";
import { practiceMap, passage } from "#core/practice/practiceMap.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import { mapPoint, local } from "#core/algorithms/roads/geometry.ts";

const net = roadNetwork(practiceMap().city);
test("both directions meet a simulated limit before the bridge, with no at-grade junction", () => {
  const signs = practiceMap().traffic.signs.filter((s) => s.code === "265-3.8");
  assert.deepEqual(signs.map((s) => s.heading).sort(), [0, 180]);
  assert.ok(passage.clearance > 3.8);
  for (const sign of signs) {
    const { ahead, right } = local(
      mapPoint(sign),
      passage.center,
      (sign.heading! * Math.PI) / 180,
    );
    assert.ok(ahead < -passage.length / 2 && right > 3.5);
  }
  assert.ok(
    net.junctions.every(
      ([x, z]) =>
        Math.abs(x - passage.center[0]) > 50 ||
        Math.abs(z - passage.center[1]) > passage.length / 2,
    ),
  );
});
const group = practiceBridge(net, passage);
const [structure, shadow] = group.children;
assert.ok(structure instanceof T.Mesh && shadow instanceof T.Mesh);

function at(dx: number, dz: number, above: number) {
  const x = passage.center[0] + dx,
    z = passage.center[1] + dz;
  return new T.Vector3(x, net.height([x, z]) + above, z);
}
const up = new T.Vector3(0, 1, 0);

test("the stone arch clears both lanes across the whole incline and both sidewalks", () => {
  assert.equal(net.nearest(passage.center).way?.id, 4);
  for (const z of [-14, 0, 14]) {
    for (let i = -22; i <= 22; i++) {
      const x = i / 4;
      const roof: T.Intersection | undefined = new T.Raycaster(
        at(x, z, 0),
        up,
      ).intersectObject(structure)[0];
      assert.ok(roof);
      assert.ok(
        roof.distance >= (Math.abs(x) <= 3.5 ? passage.clearance : 2.4),
      );
      if (x === 0) assert.ok(roof.distance > passage.clearance + 0.6);
      if (Math.abs(x) === 3.5)
        assert.ok(roof.distance < passage.clearance + 0.05);
    }
  }
  for (const x of [-5.5, -3.5, 0, 3.5, 5.5]) {
    for (const y of [0.2, 1.35, Math.abs(x) <= 3.5 ? 4.2 : 2.4]) {
      const a = at(x, 20, y),
        dir = at(x, -20, y).sub(a);
      const ray = new T.Raycaster(a, dir.clone().normalize(), 0, dir.length());
      assert.equal(
        ray.intersectObject(structure).length,
        0,
        "open sight-line at x=" + x,
      );
    }
  }
});

test("supports are beyond the pavement and both approach ramps reach ground level", () => {
  for (const side of [-1, 1]) {
    for (const z of [-14, 0, 14]) {
      const ray = new T.Raycaster(at(0, z, 0.12), new T.Vector3(side, 0, 0));
      const wall: T.Intersection | undefined =
        ray.intersectObject(structure)[0];
      assert.ok(wall && wall.distance > 5.5 && wall.distance < 6.2);
      let previous = Infinity;
      for (const offset of [9, 20, 35, 49.99]) {
        const point = at(offset * side, z, 10);
        const deck: T.Intersection | undefined = new T.Raycaster(
          point,
          up.clone().negate(),
        ).intersectObject(structure)[0];
        assert.ok(deck);
        const rise: number = 10 - deck.distance;
        assert.ok(rise < previous);
        previous = rise;
      }
      assert.ok(Math.abs(previous + 0.16) < 0.01);
    }
  }
});

test("two compact untextured batches leave the road marking depth free", () => {
  assert.equal(group.children.length, 2);
  let bytes = 0;
  for (const { geometry, material } of [structure, shadow]) {
    assert.ok(material instanceof T.MeshBasicMaterial);
    assert.equal(material.map, null);
    assert.equal(geometry.groups.length, 0);
    bytes += geometry.index.array.byteLength;
    for (const name of Object.keys(geometry.attributes))
      bytes += geometry.getAttribute(name).array.byteLength;
  }
  assert.ok(bytes < 32000);
  assert.equal(shadow.material.blending, T.MultiplyBlending);
  assert.ok(shadow.material.premultipliedAlpha);
  assert.ok(
    shadow.material.transparent &&
      !shadow.material.depthWrite &&
      shadow.material.forceSinglePass,
  );
  const pos = shadow.geometry.getAttribute("position");
  const color = shadow.geometry.getAttribute("color");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      z = pos.getZ(i);
    const y = pos.getY(i) - net.height([x, z]);
    assert.ok(
      (y > 0 && y < 0.02) ||
        (y > 0.12 && y < 0.14 && Math.abs(x - passage.center[0]) >= 3.5),
    );
    if (Math.abs(z - passage.center[1]) === passage.length / 2)
      assert.equal(color.getX(i), 1);
    else assert.ok(color.getX(i) < 1);
  }
});
