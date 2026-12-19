import * as T from "three";
import type { Actor } from "./trafficSimulation.ts";
import type { Network } from "./roads.ts";

// Reuse geometry and a small pool of actors between sessions and replays.
export function createTrafficModels(scene: T.Scene, net: Network) {
  const cube = new T.BoxGeometry();
  const head = new T.SphereGeometry(0.135, 12, 8);
  const tire = new T.TorusGeometry(0.32, 0.035, 6, 20);
  const wheel = new T.CylinderGeometry(0.32, 0.32, 0.23, 16);
  const materials = new Map<number, T.MeshStandardMaterial>();
  function paint(color: number) {
    if (!materials.has(color))
      materials.set(color, new T.MeshStandardMaterial({ color }));
    return materials.get(color)!;
  }
  function model(kind: Actor["kind"], index: number) {
    const body = new T.Group();
    scene.add(body);
    const dark = 0x202838;
    function part(
      color: number,
      x: number,
      y: number,
      z: number,
      w = 1,
      h = 1,
      d = 1,
      geo: T.BufferGeometry = cube,
    ) {
      const shape = new T.Mesh(geo, paint(color));
      shape.position.set(x, y, z);
      shape.scale.set(w, h, d);
      body.add(shape);
      return shape;
    }
    const brakes: T.Mesh[] = [];
    const signals: T.Mesh[] = [];
    const legs: T.Group[] = [];
    if (kind === "car") {
      const color = [0xe9e9df, 0xd18c27, 0xa53432][index % 3]!;
      part(color, 0, 0.63, 0, 1.8, 0.72, 4.15);
      part(0x233d50, 0, 1.18, 0.16, 1.59, 0.57, 2.4);
      part(color, 0, 1.49, 0.16, 1.62, 0.1, 2.44);
      part(0xfaf8ed, 0, 0.6, 2.085, 0.52, 0.13, 0.035);
      for (const s of [-1, 1]) {
        part(0xfff5bc, 0.62 * s, 0.76, -2.085, 0.4, 0.13, 0.04);
        brakes.push(part(0xbf241f, 0.55 * s, 0.77, 2.085, 0.35, 0.14, 0.04));
        signals.push(part(0xffb017, 0.81 * s, 0.77, 2.085, 0.14, 0.14, 0.04));
        for (const z of [-1.34, 1.34])
          part(dark, 0.83 * s, 0.32, z, 1, 1, 1, wheel).rotation.z =
            Math.PI / 2;
      }
    } else {
      const bike = kind === "bicycle";
      part(
        bike ? 0x00a67f : 0xf1901a,
        0,
        1.14,
        0,
        0.43,
        0.66,
        0.27,
      ).rotation.x = bike ? -0.34 : 0;
      part(0xcb9069, 0, 1.62, bike ? -0.16 : 0, 1, 1, 1, head);
      for (const s of [-1, 1]) {
        part(dark, 0.25 * s, 1.17, bike ? -0.29 : 0, 0.1, 0.6, 0.1).rotation.x =
          bike ? 1.06 : 0;
        const leg = new T.Group();
        leg.position.set(s * 0.115, 0.88, 0);
        const limb = part(
          0x2d3b53,
          0,
          bike ? -0.24 : -0.42,
          0,
          0.15,
          bike ? 0.53 : 0.84,
          0.16,
        );
        leg.add(limb);
        legs.push(leg);
        body.add(leg);
        if (bike)
          part(dark, 0, 0.36, 0.63 * s, 1, 1, 1, tire).rotation.y = Math.PI / 2;
      }
      if (bike) {
        part(0xe15027, 0, 0.48, 0, 0.065, 0.065, 1.3);
        part(dark, 0, 0.75, -0.56, 0.065, 0.89, 0.065).rotation.x = 0.16;
        part(dark, 0, 1.18, -0.5, 0.65, 0.055, 0.055);
        part(dark, 0, 0.68, 0, 0.065, 0.46, 0.065);
      }
    }
    return { body, brakes, signals, legs };
  }
  const pool = new Map<string, ReturnType<typeof model>>();
  return (actors: Actor[], time: number) => {
    for (const entry of pool.values()) entry.body.visible = false;
    const counts = { car: 0, pedestrian: 0, bicycle: 0 };
    for (const actor of actors) {
      const i = counts[actor.kind]++;
      const key = actor.kind + i;
      if (!pool.has(key)) pool.set(key, model(actor.kind, i));
      const { body, brakes, signals, legs } = pool.get(key)!;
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
      brakes.forEach(
        (b) => (b.material = paint(actor.braking ? 0xff4035 : 0x9e1313)),
      );
      signals.forEach(
        (s, j) =>
          (s.visible = actor.indicator === 2 * j - 1 && time % 0.8 < 0.42),
      );
      legs.forEach(
        (leg, j) =>
          (leg.rotation.x =
            (2 * j - 1) * Math.sin(time * 8) * Math.min(actor.speed, 1) * 0.4),
      );
    }
  };
}
