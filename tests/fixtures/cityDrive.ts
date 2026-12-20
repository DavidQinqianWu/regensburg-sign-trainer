import { approachMap } from "#core/algorithms/roads/approaches.ts";
import type { Look } from "#core/algorithms/driving/look.ts";
import { buildControlGroups } from "#core/algorithms/traffic/controlGroups.ts";
import {
  DrivingSession,
  drivingInput,
} from "#core/algorithms/driving/drivingSession.ts";
import { createExaminer } from "#core/algorithms/assessment/examiner.ts";
import { practiceMap } from "#core/practice/practiceMap.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import type { Point } from "#core/data/roads.ts";
import { createSignalCycle } from "#core/algorithms/traffic/signalCycle.ts";
import { createTrafficSimulation } from "#core/algorithms/traffic/trafficSimulation.ts";

export const { city, traffic, start } = practiceMap();
export const net = roadNetwork(city);
export const model = approachMap(city, traffic);
export const controls = buildControlGroups(model, traffic);
export const cycle = createSignalCycle(controls, 0, {
  ...net.controls.find(
    (c) => c.road.id === start.way && !c.stop && !c.giveWay,
  )!,
  rotation: "equal",
});

// Share the map, never the driving or grading history. Use tick for keyboard
// trajectories and pose to sample specific locations near lines and exits.
export function cityDrive(mouseLook?: () => Look | undefined) {
  const session = new DrivingSession(net, undefined, true, model.junctions);
  const examiner = createExaminer(session, controls, cycle, {
    scoreSpeed: true,
    limitAt: model.limitAt,
    mouseLook,
  });
  const sim = createTrafficSimulation(model, controls, cycle, {
    seed: 0,
    density: 0,
  });

  function tick(keys = new Set<string>(), dt = 1 / 60) {
    session.advance(dt, drivingInput(keys));
    sim.step(dt, session);
    examiner.step(keys, sim, "");
  }
  function pose(
    p: Point,
    yaw: number,
    speed = 4,
    keys = new Set<string>(),
    dt = 0.1,
  ) {
    session.time += dt;
    session.p = p;
    session.yaw = yaw;
    session.speed = speed;
    tick(keys, 0);
  }
  return {
    city,
    traffic,
    model,
    net,
    controls,
    cycle,
    session,
    examiner,
    sim,
    tick,
    pose,
  };
}
