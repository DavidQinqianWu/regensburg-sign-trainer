import assert from "node:assert/strict";
import test from "node:test";
import { Mesh, Scene, MeshBasicMaterial, MeshStandardMaterial } from "three";
import { streetStart } from "../src/cityStreets.ts";
import { distance } from "../src/roads.ts";
import { footprint, overlaps } from "../src/trafficFootprint.ts";
import { createTrafficModels } from "../src/trafficModels.ts";
import {
  createTrafficSimulation,
  type Actor,
} from "../src/trafficSimulation.ts";
import {
  cityDrive,
  controls,
  cycle,
  model,
  net,
} from "./fixtures/cityDrive.ts";

function drive(street: string, density: number) {
  const { session, tick } = cityDrive();
  const sim = createTrafficSimulation(model, controls, cycle, {
    density,
    seed: 42,
  });
  function start(id: string) {
    const s = streetStart(net, id)!;
    session.spawn(
      net.segments.find((e) => e.road.id === s.way && e.i === s.segment)!,
      s.at,
      s.reverse,
    );
  }
  function advance(dt: number) {
    tick(new Set(), dt);
    sim.step(dt, session);
    return sim.actors.filter(
      (a) => a.kind !== "pedestrian" && a.kind !== "bicycle",
    );
  }
  start(street);
  return { advance, start, session, sim };
}

test("traffic counts motor vehicles only and varies by road and density", () => {
  for (const [density, expected] of [0, 8, 12, 15].entries()) {
    assert.equal(drive("school", density).advance(0).length, expected);
  }
  for (const street of ["central", "ring"]) {
    assert.equal(drive(street, 2).advance(0).length, 20);
    const busy = drive(street, 3);
    const count = busy.advance(0).length;
    assert.ok(count >= 20 && count <= 25);
  }
  const west = drive("west", 2);
  assert.equal(west.advance(0).length, 12);
  assert.equal(west.sim.actors.filter((a) => a.kind === "bicycle").length, 2);
});

test("distant entries activate outside the driver's immediate path and old traffic is retired", () => {
  const { advance, start, session } = drive("central", 2);
  const old = advance(0);
  assert.ok(old.every((a) => distance(a.p, session.p) <= 120));
  start("ginkgo");
  const retired = advance(0);
  assert.ok(retired.every((a) => distance(a.p, session.p) <= 150));
  assert.ok(retired.length < old.length);
  const nearby = advance(0.55);
  const fresh = nearby.filter((a) => !old.some((o) => o.id === a.id));
  assert.ok(fresh.length);
  assert.ok(
    fresh.every(
      (a) => distance(a.p, session.p) > 60 && distance(a.p, session.p) <= 125,
    ),
  );
});

test("replenished queues can merge without driving through each other", () => {
  for (const id of ["central", "ring", "court"]) {
    const { advance, sim } = drive(id, 3);
    const first = advance(0);
    let joined = false;
    for (let i = 0; i < 30 * 18; i++) {
      const cars = advance(1 / 30);
      assert.ok(cars.length <= 30);
      if (cars.some((a) => a.id > first.at(-1)!.id)) joined = true;
      for (const [j, a] of cars.entries()) {
        for (let k = 0; k < j; k++) {
          const b = cars[k]!;
          if (distance(a.p, b.p) < 13)
            assert.ok(!overlaps(a, footprint[a.kind], b), id);
        }
      }
    }
    assert.ok(joined, id);
    assert.deepEqual(sim.events, []);
  }
});

test("pooled cars share geometry but not paint, lamps or wheel transforms", () => {
  const scene = new Scene();
  const show = createTrafficModels(scene, net);
  const car: Actor = {
    id: 1,
    kind: "car",
    variant: 0,
    p: [0, 0],
    yaw: 0,
    at: 0,
    braking: false,
    speed: 1,
    indicator: -1,
  };
  const second: Actor = {
    ...car,
    id: 2,
    variant: 1,
    braking: true,
    indicator: 1,
    at: 6,
    p: [0, 6],
  };
  show([car, second], 0);
  const [a, b] = scene.children;
  function meshes(index: number) {
    const result: Mesh[] = [];
    scene.children[index]!.traverse((part) => {
      if (part instanceof Mesh) result.push(part);
    });
    return result;
  }
  const first = meshes(0),
    copy = meshes(1);
  assert.ok(
    first.length > 0 && first.every((m, i) => m.geometry === copy[i]!.geometry),
  );
  function lamp(parts: Mesh[], name: string) {
    const mat = parts
      .map((m) => m.material)
      .find((m) => m instanceof MeshBasicMaterial && m.name === name);
    assert.ok(mat instanceof MeshBasicMaterial);
    return mat;
  }
  assert.ok(lamp(first, "left").visible && !lamp(copy, "left").visible);
  assert.notEqual(
    lamp(first, "brake").color.getHex(),
    lamp(copy, "brake").color.getHex(),
  );
  assert.ok(
    first.some((m, i) => {
      const other = copy[i]!.material;
      return (
        m.material instanceof MeshStandardMaterial &&
        other instanceof MeshStandardMaterial &&
        !m.material.color.equals(other.color)
      );
    }),
  );
  assert.notEqual(
    a!.children[0]!.children[0]!.rotation.x,
    b!.children[0]!.children[0]!.rotation.x,
  );
  show([], 1);
  assert.ok(!a!.visible && !b!.visible);
  show([second, car], 2);
  assert.equal(scene.children.length, 2);
  assert.ok(!lamp(first, "left").visible && lamp(copy, "left").visible);
});
