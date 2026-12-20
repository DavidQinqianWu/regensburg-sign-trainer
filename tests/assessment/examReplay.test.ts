import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { approachMap } from "#core/algorithms/roads/approaches.ts";
import { buildControlGroups } from "#core/algorithms/traffic/controlGroups.ts";
import { DrivingSession } from "#core/algorithms/driving/drivingSession.ts";
import {
  createExamNavigator,
  examRoutes,
} from "#core/algorithms/driving/examRoute.ts";
import { buildLessons } from "#core/algorithms/driving/lessons.ts";
import { lanesFor } from "#core/algorithms/roads/lanes.ts";
import {
  bearing,
  clamp,
  distance,
  local,
  move,
} from "#core/algorithms/roads/geometry.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import type { MapData } from "#core/data/roads.ts";
import { createSignalCycle } from "#core/algorithms/traffic/signalCycle.ts";
import { validateCity } from "#core/algorithms/assessment/validation.ts";
import type { Observation, Traffic } from "#core/data/traffic.ts";

test("drive and replay the full residential pilot with an injected training light", () => {
  const city: MapData = JSON.parse(readFileSync("public/city.json", "utf8"));
  const traffic: Traffic = JSON.parse(
    readFileSync("public/traffic.json", "utf8"),
  );
  // Synthetic signal only in this test's private copy. No observed signal on the
  // eligible pilot currently has sufficiently reliable orientation for grading.
  const road = city.roads.find((r) => r.id === 894539605)!;
  const point = road.points[4]!;
  const node = road.nodeIds![4]!;
  const yaw = bearing(road.points[3]!, point);
  const lamp: Observation = {
    id: String(node),
    lat: 49.028 - point[1] / 111195,
    lng: 12.13 + point[0] / 72945,
    category: "signal_node",
    value: "traffic_signals",
    source: "osm_node",
    ways: [{ way: road.id, reverse: false }],
  };
  traffic.observations.push(lamp, {
    ...lamp,
    id: "training-head",
    category: "signal_head",
    value: "object--traffic-light--general-upright-front",
    source: "mapillary_point",
    heading: ((yaw * 180) / Math.PI + 360) % 360,
  });
  const model = approachMap(city, traffic);
  const net = roadNetwork(city);
  const controls = buildControlGroups(model, traffic);
  const cycle = createSignalCycle(controls, 1);
  const group = controls.groups.find((g) => g.node === node)!;
  assert.ok(cycle.verified(group));
  const report = validateCity(city, traffic, "test", model, controls, cycle);
  const route = examRoutes(model, report).find((r) => r.start.way === 5098134)!;
  const start = net.segments.find(
    (s) => s.i === route.start.segment && s.road.id === route.start.way,
  )!;
  const stop = net.controls.find((c) => c.node === 8171471547)!.point;
  const legs = route.path.map((e) => {
    const a = e.road.points[e.i + Number(e.reverse)]!,
      b = e.road.points[e.i + Number(!e.reverse)]!;
    return {
      a,
      yaw: bearing(a, b),
      length: distance(a, b),
      offset: Math.min(1.675, lanesFor(e.road, e.reverse).at(-1)!.offset),
    };
  });
  const inputs: Parameters<DrivingSession["advance"]>[1][] = [];
  function drive(replay: boolean) {
    const nav = createExamNavigator(model, report, route);
    const car = new DrivingSession(
      net,
      buildLessons(net)[0]!,
      true,
      model.junctions,
    );
    car.spawn(start, route.start.at, route.start.reverse);
    car.signal(-1);
    const instructions: { t: number; text: string }[] = [];
    const positions = [];
    let progress = 0,
      stopped = 0,
      redWait = false,
      greenCrossing = false;
    car.onError = (message) => assert.fail(message);
    for (let frame = 0; frame < 3600; frame++) {
      let leg = legs[progress]!;
      let along = local(car.p, leg.a, leg.yaw).ahead;
      if (along >= leg.length - 0.8 && progress < legs.length - 1) {
        progress++;
        leg = legs[progress]!;
        along = local(car.p, leg.a, leg.yaw).ahead;
      }
      const light = cycle.forControl(node, road.id, yaw, car.time, 0);
      assert.equal(light, cycle.phase(group, car.time));
      const nearLight =
        route.path[progress] === group.edge && distance(car.p, point) < 5.2;
      if (nearLight && car.speed === 0 && light === 0) redWait = true;
      if (redWait && !greenCrossing && local(car.p, point, yaw).ahead >= 0) {
        assert.equal(light, 2);
        greenCrossing = true;
      }
      if (!replay) {
        // A six-metre look-ahead controller generates inputs only. Never assign
        // the driver's position, heading or matched road during the replay.
        let look = along + 6;
        for (let j = progress + 1; j < legs.length && look > leg.length; j++) {
          look -= leg.length;
          leg = legs[j]!;
        }
        const target = move(leg.a, leg.yaw, look, leg.offset);
        const { right, ahead } = local(target, car.p, car.yaw);
        const steering = clamp(
          (2 * right * 5.2) / (ahead ** 2 + right ** 2),
          -1,
          1,
        );
        const nearStop = progress === 0 && distance(car.p, stop) < 5.2;
        if (nearStop && car.speed === 0) stopped++;
        inputs.push({
          up: car.speed < 4,
          down: false,
          brake: (nearStop && stopped < 30) || (nearLight && light !== 2),
          steering,
        });
      }
      car.advance(1 / 30, inputs[frame]!);
      const step = nav.update(car.currentEdge, car.p);
      assert.ok(!step.offRoute && !step.rerouted && !car.finished);
      assert.ok(net.nearest(car.p).gap <= 0.45);
      positions.push([car.time, ...car.p, car.indicator, light]);
      if (instructions.at(-1)?.text !== step.instruction)
        instructions.push({ t: car.time, text: step.instruction });
      if (step.finished) {
        assert.equal(step.index, route.path.length - 1);
        assert.ok(step.remaining <= 3);
        assert.ok(redWait && greenCrossing);
        assert.match(instructions[0]!.text, /links/);
        assert.ok(instructions[0]!.t < 1 && instructions[1]!.t > 5);
        assert.match(instructions.at(-1)!.text, /Ziel/);
        return { positions, instructions };
      }
    }
    assert.fail(
      "Exam did not reach its destination within 120 simulated seconds",
    );
  }
  const first = drive(false);
  assert.deepEqual(drive(true), first);
});
