import type * as T from "three";
import type { Actor } from "./trafficSimulation.ts";
import type { Network } from "./roads.ts";
import { createCar } from "./models/car.ts";
import { createChild } from "./models/child.ts";
import { createCyclist } from "./models/cyclist.ts";
import { createPedestrian } from "./models/pedestrian.ts";
import { createBus } from "./models/bus.ts";
import { createTruck } from "./models/truck.ts";
import { createSchoolBus } from "./models/schoolBus.ts";

export const models = {
  car: createCar,
  bus: createBus,
  truck: createTruck,
  schoolBus: createSchoolBus,
  pedestrian: createPedestrian,
  child: createChild,
  bicycle: createCyclist,
};
type Kind = keyof typeof models;
export type TrafficModel = ReturnType<(typeof models)[Kind]>;

export function createTrafficModels(scene: T.Scene, net: Network) {
  // Reuse a mesh for each visible instance. Its own paint material can
  // change without rebuilding geometry or changing any other vehicle.
  const pool = new Map<Kind, TrafficModel[]>();
  return (actors: Actor[], time: number) => {
    for (const entries of pool.values())
      for (const entry of entries) entry.body.visible = false;
    for (const actor of actors) {
      const key =
        actor.kind === "pedestrian" && actor.variant % 5 === 0
          ? "child"
          : actor.kind;
      const entries = pool.get(key) ?? [];
      let entry = entries.find((e) => !e.body.visible);
      if (!entry) {
        entry = models[key]();
        entries.push(entry);
        pool.set(key, entries);
        scene.add(entry.body);
      }
      if ("palette" in entry) {
        const index = actor.variant % entry.palette.length;
        entry.paint.color.setHex(entry.palette[index]![1]);
      }
      const { body } = entry;
      body.visible = true;
      body.position.set(actor.p[0], net.height(actor.p), actor.p[1]);
      body.rotation.set(
        actor.kind === "pedestrian"
          ? 0
          : Math.atan(net.grade(actor.p, actor.yaw)),
        -actor.yaw,
        0,
        "YXZ",
      );
      if ("updateLights" in entry) {
        entry.updateLights(
          actor.braking,
          time % 0.8 < 0.42 ? actor.indicator : 0,
        );
        entry.updateMotion(actor.at, 0);
      } else entry.updateMotion(actor.at, actor.speed > 0);
    }
  };
}
