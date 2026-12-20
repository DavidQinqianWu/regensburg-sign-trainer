import * as T from "three";
import {
  finish,
  parts,
  rubber,
  sides,
  white,
  type Parts,
  type Point,
} from "../parts.ts";

const skin = finish(0xd9956d);
const hair = finish(0x392724);
const denim = finish(0x25364e);

export function face(m: Parts, center: Point, size = 1) {
  const [x, y, z] = center;
  const at = (dx: number, dy: number, dz: number): Point => [
    x + dx * size,
    y + dy * size,
    z + dz * size,
  ];
  const r = (w: number, h: number, d: number): Point => [
    w * size,
    h * size,
    d * size,
  ];
  m.oval(skin, center, r(0.096, 0.126, 0.107));
  m.oval(hair, at(0, 0.066, 0.013), r(0.104, 0.081, 0.114));
  m.oval(hair, at(0, 0.008, 0.064), r(0.1, 0.103, 0.059));
  m.oval(skin, at(0, -0.021, -0.103), r(0.016, 0.017, 0.019));
  m.line(hair, 0.003 * size, [
    at(-0.022, -0.052, -0.094),
    at(0, -0.057, -0.096),
    at(0.022, -0.052, -0.094),
  ]);
  for (const s of sides) {
    m.oval(skin, at(s * 0.093, -0.012, 0), r(0.016, 0.028, 0.018));
    m.oval(hair, at(s * 0.036, 0.002, -0.1), r(0.007, 0.011, 0.006));
  }
}

function shoe(m: Parts) {
  m.box(white, [0, 0.021, -0.044], [0.115, 0.042, 0.25], 0.02);
  m.box(rubber, [0, 0.062, -0.045], [0.113, 0.081, 0.243], 0.038);
  m.oval(rubber, [0, 0.098, 0.002], [0.057, 0.05, 0.077]);
  m.box(white, [0, 0.103, -0.079], [0.067, 0.01, 0.025]);
}

// Local pivot at the hip. The knee and ankle rotate independently.
export function leg(parent: T.Group, hip: Point, length: number) {
  const thigh = new T.Group(),
    shin = new T.Group(),
    foot = new T.Group();
  parent.add(thigh);
  thigh.position.set(...hip);
  thigh.add(shin);
  shin.add(foot);
  shin.position.y = foot.position.y = -length;
  const m = parts();
  m.rod(denim, [0, 0, 0], [0, -length, 0], 0.095, 0.071);
  m.oval(denim, [0, -length, 0], [0.071, 0.071, 0.071]);
  m.mount(thigh);
  m.rod(denim, [0, 0, 0], [0, -length, 0], 0.071, 0.052);
  m.mount(shin);
  shoe(m);
  m.mount(foot);
  foot.children.forEach((child) => (child.position.y = -0.09));
  return { thigh, shin, foot };
}

export function walker(
  name: "Pedestrian" | "Schoolchild",
  coat: T.Material,
  accessories?: (m: Parts) => void,
) {
  const child = name === "Schoolchild";
  const body = new T.Group();
  body.name = name;
  const figure = new T.Group();
  body.add(figure);
  figure.scale.setScalar(child ? 0.7 : 1);
  const m = parts();
  const length = child ? 0.36 : 0.4;
  const hip = 0.09 + 2 * length;
  const torso = new T.Group();
  figure.add(torso);
  m.oval(denim, [0, 0.01, 0], [0.185, 0.127, 0.126]);
  m.box(coat, [0, 0.312, 0], [0.408, 0.576, 0.286], 0.11);
  m.box(coat, [0, 0.105, 0], [0.414, 0.164, 0.298], 0.07);
  m.rod(skin, [0, 0.56, 0], [0, 0.7, 0], 0.067);
  m.oval(coat, [0, 0.569, 0.071], [0.217, 0.092, 0.146]);
  m.box(rubber, [0, 0.308, -0.144], [0.011, 0.486, 0.009], 0);
  m.box(white, [0, 0.48, -0.153], [0.018, 0.046, 0.008], 0);
  face(m, [0, child ? 0.777 : 0.74, 0], child ? 1.24 : 1);
  accessories?.(m);
  m.mount(torso);
  const limbs = sides.map((s) => {
    const arm = new T.Group();
    torso.add(arm);
    arm.position.set(0.211 * s, 0.504, 0);
    m.oval(coat, [0, 0, 0], [0.077, 0.084, 0.085]);
    m.rod(coat, [0, 0, 0], [0.039 * s, -0.275, 0], 0.078, 0.069);
    m.oval(coat, [0.039 * s, -0.275, 0], [0.07, 0.07, 0.07]);
    m.rod(
      coat,
      [0.039 * s, -0.275, 0],
      [0.042 * s, -0.522, -0.053],
      0.069,
      0.05,
    );
    m.oval(skin, [0.042 * s, -0.564, -0.064], [0.047, 0.082, 0.046]);
    m.mount(arm);
    return { s, arm, ...leg(torso, [s * 0.098, 0, 0], length) };
  });
  function updateMotion(travel: number, moving: boolean) {
    const phase = (travel * Math.PI * 2) / (child ? 1 : 1.52);
    const stride = moving ? 0.45 * Math.sin(phase) : 0;
    torso.position.y = hip - 2 * length * (1 - Math.cos(stride));
    for (const { s, arm, thigh, shin, foot } of limbs) {
      const bend = moving ? 0.75 * Math.max(0, s * Math.cos(phase)) : 0;
      arm.rotation.x = -s * stride * 0.85;
      thigh.rotation.x = s * stride + bend / 2;
      shin.rotation.x = -bend;
      foot.rotation.x = -s * stride + bend / 2;
    }
  }
  updateMotion(0, false);
  return { body, updateMotion };
}
