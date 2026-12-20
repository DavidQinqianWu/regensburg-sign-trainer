import { approachMap } from "../../src/approaches.ts";
import { citySpeedLimits } from "../../src/citySpeed.ts";
import type { Look } from "../../src/mouseLook.ts";
import { buildControlGroups } from "../../src/controlGroups.ts";
import { DrivingSession, drivingInput } from "../../src/drivingSession.ts";
import { createExaminer } from "../../src/examiner.ts";
import { practiceMap } from "../../src/practiceMap.ts";
import { roadNetwork, type Point } from "../../src/roads.ts";
import { createSignalCycle } from "../../src/signalCycle.ts";
import { createTrafficSimulation } from "../../src/trafficSimulation.ts";

export const { city, traffic, start } = practiceMap();
export const net = roadNetwork(city);
const limitAt = citySpeedLimits(city, traffic);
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
    limitAt,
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
