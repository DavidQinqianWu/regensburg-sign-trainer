import assert from "node:assert/strict";
import test from "node:test";
import { Mesh, Scene, MeshBasicMaterial, MeshStandardMaterial } from "three";
import { laneConnections } from "#core/algorithms/roads/lanes.ts";
import { delta, distance, move } from "#core/algorithms/roads/geometry.ts";
import {
  corridor,
  extendRoute,
  fitsLargeVehicle,
} from "#core/algorithms/traffic/trafficRoute.ts";
import { streetStart } from "#core/practice/cityStreets.ts";
import { footprint, overlaps } from "#core/algorithms/traffic/trafficFootprint.ts";
import { createTrafficModels } from "#web/rendering/trafficModels.ts";
import {
  createTrafficSimulation,
  type Actor,
} from "#core/algorithms/traffic/trafficSimulation.ts";
import {
  cityDrive,
  controls,
  cycle,
  model,
  net,
} from "../fixtures/cityDrive.ts";

function drive(street: string, density: number, seed = 42) {
  const { session, tick } = cityDrive();
  const sim = createTrafficSimulation(model, controls, cycle, {
    density,
    seed,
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

test("the same lead car signals through a turn, keeps its lane and continues beyond both planning horizons", () => {
  for (const [street, side] of [
    ["court", 1],
    ["north", -1],
    ["ring", 1],
  ] as const) {
    const { advance, sim, session } = drive(street, 1);
    let car = advance(0)[0]!;
    const { id, variant } = car;
    let announced = false,
      turning = false,
      cleared = false;
    for (let i = 0; i < 60 * 60 && car.at < 340; i++) {
      const prev = car;
      // Keep the driver in range but away from the simulated lane.
      session.p = move(prev.p, prev.yaw, -16);
      session.time += 1 / 60;
      sim.step(1 / 60, session);
      car = sim.actors.find((a) => a.id === id)!;
      assert.ok(car, street);
      assert.equal(car.variant, variant);
      assert.ok(car.at >= prev.at && distance(car.p, prev.p) < 0.35);
      assert.ok(Math.abs(delta(car.yaw, prev.yaw)) < 0.08);
      if (cleared) continue;
      if (street === "ring" && car.at < 54) assert.equal(car.indicator, 0);
      if (!announced && car.indicator) {
        assert.equal(car.indicator, side);
        assert.equal(car.signalSince, session.time);
        assert.ok(
          car.at < (street === "court" ? 30 : street === "north" ? 92 : 63),
        );
        announced = true;
      }
      if (announced && side * delta(car.yaw, prev.yaw) > 0.004) {
        assert.equal(car.indicator, side);
        turning = true;
      }
      if (turning && !car.indicator) {
        if (street === "court")
          assert.ok(car.p[0] < -80 && Math.abs(car.p[1] - 114.25) < 0.1);
        if (street === "north")
          assert.ok(car.p[0] < 0 && Math.abs(car.p[1] + 117.75) < 0.1);
        if (street === "ring")
          assert.ok(car.p[1] > 17 && Math.abs(car.p[0] - 114.25) < 0.1);
        cleared = true;
      }
    }
    assert.ok(announced && turning && cleared && car.at >= 340, street);
  }
});

test("computer cars have different clear-road speeds and stay under the 30 and 50 signs", () => {
  const peaks = new Set<number>();
  for (const seed of [0, 42, 123, 238]) {
    const { session, tick } = cityDrive();
    const s = streetStart(net, "north")!;
    session.spawn(
      net.segments.find((e) => e.road.id === s.way && e.i === s.segment)!,
      s.at,
    );
    tick(new Set(), 0);
    const sim = createTrafficSimulation(model, controls, cycle, {
      density: 1,
      seed,
    });
    sim.step(0, session);
    let peak = 0;
    for (let i = 0; i < 60 * 13; i++) {
      session.time += 1 / 60;
      sim.step(1 / 60, session);
      const car = sim.actors[0]!;
      const kmh = car.speed * 3.6;
      if (car.p[1] > -40) assert.ok(kmh <= 30);
      else peak = Math.max(peak, kmh);
      assert.ok(kmh <= 50);
    }
    peaks.add(Math.round(peak));
  }
  assert.ok(Math.max(...peaks) > 40 && peaks.size >= 3);
});

test("the north STOP queue turns across moving traffic without locking the junction", () => {
  for (const [density, seed, fps] of [
    [2, 6, 30],
    [3, 2, 60],
  ] as const) {
    const { advance, session, sim } = drive("north", density, seed);
    const waiting = new Set(
      advance(0)
        .slice(0, density)
        .map((a) => a.id),
    );
    const { p, yaw, speed, currentEdge } = session;
    assert.ok(currentEdge);
    const stopped = new Map<number, number>();
    let through = false;
    // Rotating the traffic sources can bring the next eastbound car
    // later. Keep the 40 s deadline for the original queue, and watch
    // the junction for a full city cycle for subsequent through traffic.
    for (let frame = 1; frame <= 60 * fps; frame++) {
      const time = frame / fps;
      sim.step(1 / fps, { p, yaw, speed, currentEdge, time });
      const near = sim.actors.filter(
        (a) =>
          distance(a.p, [1.65, -116]) < 9 &&
          a.kind !== "pedestrian" &&
          a.kind !== "bicycle",
      );
      for (const [i, a] of near.entries()) {
        if (a.speed > 0) stopped.delete(a.id);
        else {
          const since = stopped.get(a.id) ?? time;
          stopped.set(a.id, since);
          assert.ok(
            time - since < 4,
            `stuck in the junction at ${time}s, seed ${seed}`,
          );
        }
        for (const b of near.slice(0, i))
          assert.ok(!overlaps(a, footprint[a.kind], b));
        if (a.p[0] < -5 && Math.abs(a.p[1] + 117.75) < 0.1)
          waiting.delete(a.id);
        if (waiting.size === 0 && a.p[0] > 2 && Math.abs(a.p[1] + 114.25) < 0.1)
          through = true;
      }
      if (frame === 40 * fps) assert.equal(waiting.size, 0);
    }
    assert.ok(through);
  }
});

test("a stopped driver waits for a blocked exit and a priority car four seconds away", () => {
  const { advance, session, sim } = drive("north", 1);
  const id = advance(0)[0]!.id;
  const step = () => {
    session.time += 1 / 60;
    sim.step(1 / 60, session);
    return sim.actors.find((a) => a.id === id)!;
  };
  let car = step();
  while (session.time < 20 && !(car.speed === 0 && car.p[1] < -100))
    car = step();
  assert.equal(car.speed, 0);
  const atLine = car.at;
  // The crossing itself is clear, but the left-turn exit has no space.
  session.p = [-9, -117.75];
  session.yaw = -Math.PI / 2;
  for (let i = 0; i < 120; i++) assert.equal(step().at, atLine);

  // Open the exit but send an eastbound car across the turn.
  session.p = [1.65 - 48, -114.25];
  session.yaw = Math.PI / 2;
  session.speed = 12;
  for (let i = 0; i < 240; i++) {
    session.p = move(session.p, session.yaw, 0.2);
    assert.equal(step().at, atLine);
  }
  for (let i = 0; i < 420; i++) {
    session.p = move(session.p, session.yaw, 0.2);
    car = step();
  }
  assert.ok(car.p[0] < -5 && Math.abs(car.p[1] + 117.75) < 0.1);
});

test("a green light does not send the queue into a blocked exit", () => {
  const { advance, session } = drive("north", 2);
  const first = advance(0).find(
    (a) => Math.abs(a.p[0] - 3.3) < 0.1 && a.p[1] > 10,
  )!;
  assert.ok(first);
  let car = first;
  for (let i = 0; i < 30 * 18; i++) {
    car = advance(1 / 30).find((a) => a.id === first.id)!;
    assert.ok(car.p[1] >= 10 + footprint.car.length / 2);
  }
  assert.equal(car.speed, 0);
  session.p = [3.3, -50];
  for (let i = 0; i < 30 * 60 && car.p[1] > -10; i++)
    car = advance(1 / 30).find((a) => a.id === first.id)!;
  assert.ok(car.p[1] <= -10);
});

test("a bus can keep circulating without entering the narrow ring or losing its lane", () => {
  const edge = model.junctions.edge(1, 1)!;
  const path = corridor(model, edge, 0, 1);
  extendRoute(model, path, 2000, footprint.bus.width);
  assert.ok(path.at(-1)!.end >= 2000);
  assert.ok(path.every((l) => fitsLargeVehicle(l.edge, footprint.bus.width)));
  for (const [i, prev] of path.slice(0, -1).entries()) {
    const next = path[i + 1]!;
    assert.ok(model.graph.successors(prev.edge).includes(next.edge));
    assert.ok(
      laneConnections(model.junctions, prev.edge, next.edge).some(
        (m) => m.from === prev.lane && m.to === next.lane,
      ),
    );
  }
});
