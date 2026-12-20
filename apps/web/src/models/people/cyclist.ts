import * as T from "three";
import { face, leg } from "./person.ts";
import {
  parts,
  finish,
  pi,
  sides,
  silver,
  rubber,
  white,
  type Point,
} from "../parts.ts";

export function createCyclist() {
  const body = new T.Group();
  body.name = "Cyclist";
  const m = parts();
  const frame = finish(0xe24729, 0.34, 0.32),
    jersey = finish(0x008e82);
  const rear: Point = [0, 0.34, 0.54],
    front: Point = [0, 0.34, -0.54];
  const seat: Point = [0, 0.78, 0.155],
    head: Point = [0, 0.82, -0.375];
  const crank: Point = [0, 0.305, -0.016];
  const wheel = new T.Group();
  m.ring(rubber, [0, 0, 0], 0.316, 0.024);
  m.ring(silver, [0, 0, 0], 0.288, 0.011);
  m.rod(silver, [-0.072, 0, 0], [0.072, 0, 0], 0.028);
  for (let i = 0; i < 24; i++) {
    const a = (i * pi) / 12;
    m.rod(
      silver,
      [i % 2 ? 0.032 : -0.032, 0, 0],
      [0, 0.288 * Math.cos(a), 0.288 * Math.sin(a)],
      0.0026,
    );
  }
  m.box(finish(0xff9f00), [0, 0.21, 0], [0.02, 0.04, 0.08]);
  m.mount(wheel);
  const wheels = [wheel, wheel.clone()];
  body.add(...wheels);
  wheel.position.set(...front);
  wheels[1]!.position.set(...rear);
  for (const [a, b] of [
    [seat, head],
    [head, crank],
    [crank, seat],
    [rear, seat],
    [rear, crank],
  ] as const)
    m.rod(frame, a, b, 0.023);
  m.rod(silver, seat, [0, 0.884, 0.187], 0.018);
  m.oval(rubber, [0, 0.876, 0.17], [0.102, 0.041, 0.14]);
  m.rod(rubber, head, [0, 1.063, -0.425], 0.019);
  m.rod(silver, [-0.324, 1.063, -0.425], [0.324, 1.063, -0.425], 0.016);
  m.ring(rubber, [0.079, 0.305, -0.016], 0.092, 0.009);
  for (const s of sides) {
    m.rod(frame, [s * 0.058, front[1], front[2]], head, 0.016);
    m.rod(
      rubber,
      [0.205 * s, 1.063, -0.425],
      [0.333 * s, 1.063, -0.425],
      0.024,
    );
    m.rod(
      rubber,
      [0.079, 0.305 + s * 0.09, -0.016],
      [0.079, 0.34 + s * 0.03, 0.54],
      0.006,
    );
  }
  m.box(frame, [0, 0.757, 0.219], [0.079, 0.056, 0.055]);
  m.box(white, [0, 0.931, -0.431], [0.09, 0.06, 0.076]);
  // The grips, saddle and bottom bracket fix the rider's contact points.
  m.oval(finish(0x25364e), [0, 0.964, 0.146], [0.18, 0.119, 0.133]);
  m.box(jersey, [0, 1.244, 0.018], [0.385, 0.57, 0.267], 0.104, [-0.48, 0, 0]);
  m.box(white, [0, 1.207, 0.153], [0.287, 0.048, 0.014], 0.004, [-0.48, 0, 0]);
  m.rod(finish(0xd9956d), [0, 1.431, -0.107], [0, 1.543, -0.173], 0.069);
  face(m, [0, 1.606, -0.195]);
  m.oval(white, [0, 1.695, -0.187], [0.13, 0.089, 0.159]);
  for (const s of sides) {
    m.oval(rubber, [s * 0.052, 1.767, -0.187], [0.015, 0.009, 0.061]);
    m.line(rubber, 0.006, [
      [s * 0.108, 1.684, -0.25],
      [s * 0.079, 1.537, -0.244],
      [s * 0.108, 1.686, -0.12],
    ]);
    const shoulder: Point = [s * 0.178, 1.418, -0.079],
      elbow: Point = [s * 0.236, 1.176, -0.181],
      hand: Point = [s * 0.263, 1.078, -0.425];
    m.oval(jersey, shoulder, [0.079, 0.081, 0.079]);
    m.rod(jersey, shoulder, elbow, 0.079, 0.062);
    m.oval(jersey, elbow, [0.063, 0.063, 0.063]);
    m.rod(jersey, elbow, hand, 0.063, 0.043);
    m.oval(rubber, hand, [0.05, 0.053, 0.061]);
  }
  m.mount(body);
  const pedals = sides.map((s) => {
    const arm = new T.Group();
    body.add(arm);
    arm.position.set(...crank);
    m.rod(silver, [s * 0.085, 0, 0], [s * 0.085, -0.165, 0], 0.014);
    m.rod(rubber, [s * 0.085, -0.165, 0], [s * 0.19, -0.165, 0], 0.017);
    m.mount(arm);
    return { s, arm, ...leg(body, [s * 0.139, 0.966, 0.14], 0.395) };
  });
  function updateMotion(travel: number) {
    const spin = -travel / 0.34;
    for (const w of wheels) w.rotation.x = spin;
    for (const { s, arm, thigh, shin, foot } of pedals) {
      const angle = spin / 2.4 + (s === 1 ? 0 : pi);
      arm.rotation.x = angle;
      // Equal-length thigh and shin form an isosceles triangle with the ankle.
      const down =
        thigh.position.y - (crank[1] - 0.165 * Math.cos(angle) + 0.105);
      const forward =
        thigh.position.z - (crank[2] - 0.165 * Math.sin(angle) + 0.06);
      const bend = Math.acos(Math.min(1, Math.hypot(down, forward) / 0.79));
      thigh.rotation.x = Math.atan2(forward, down) + bend;
      shin.rotation.x = -2 * bend;
      foot.rotation.x = -thigh.rotation.x - shin.rotation.x;
    }
  }
  updateMotion(0);
  return { body, updateMotion };
}
