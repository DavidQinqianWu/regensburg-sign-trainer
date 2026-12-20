import type * as T from "three";
import type { Actor } from "#core/algorithms/traffic/trafficSimulation.ts";
import type { Network } from "#core/algorithms/roads/network.ts";
import { cityCycleTrack } from "#core/practice/cityPaths.ts";
import {
  models,
  type Kind,
  type Hatchback,
  type TrafficModel,
} from "../models/catalog.ts";

export function createTrafficModels(scene: T.Scene, net: Network) {
  const track = cityCycleTrack(net.roads);
  // Reuse a mesh for each visible instance. Its own paint material can
  // change without rebuilding geometry or changing any other vehicle.
  const pool = new Map<Kind, TrafficModel[]>();
  let hatchback: Hatchback | undefined;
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
        if (key === "car" && hatchback) entry = hatchback.copy();
        else if (key === "car") entry = hatchback = models.car();
        else entry = models[key]();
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
      const [x, z] = actor.p;
      const raised =
        actor.kind === "bicycle" &&
        track &&
        Math.abs(x - track.x) <= track.halfWidth &&
        Math.abs(z) <= track.end
          ? track.height(z)
          : 0;
      body.position.set(x, net.height(actor.p) + raised, z);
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
          (time - (actor.signalSince ?? 0)) % 0.8 < 0.42 ? actor.indicator : 0,
        );
        entry.updateMotion(actor.at, 0);
      } else entry.updateMotion(actor.at, actor.speed > 0);
    }
  };
}
