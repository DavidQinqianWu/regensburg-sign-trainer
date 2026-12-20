import { CAR_LENGTH } from "#core/config.ts";
import {
  mix,
  samples,
  sides,
  profile,
  pi,
  type Coachwork,
  type Point,
} from "../mesh.ts";

const nose = -1.945;
export const tail = 1.829;
export const cowl = -0.843;
export const axles = [-1.49, 1.374] as const;
export const modelScale = CAR_LENGTH / 4.734;
const bottom = 0.215;
export function belt(z: number) {
  return 1.047 + 0.038 * z - 0.045 * Math.max(0, -z - 0.86) ** 2;
}

export function width(z: number, y: number) {
  const distance = Math.min(...axles.map((a) => Math.abs(z - a)));
  const aboveWheel = Math.exp(-(distance ** 2) / 0.23);
  // Carry the flare through both side and bumper panels to close the arch.
  const radial = Math.hypot(distance, Math.max(0, y - 0.365));
  const flare = 0.009 * Math.exp(-(((radial - 0.455) / 0.062) ** 2));
  const d = belt(z) - y;
  const shoulder = 0.011 * Math.exp(-((d - 0.105) ** 2) / 0.00045);
  return (
    0.918 +
    aboveWheel * 0.019 +
    shoulder +
    flare -
    0.055 * Math.exp(-Math.max(0, d) / 0.048) -
    0.014 * Math.exp(-((y - 0.43) ** 2) / 0.012) -
    0.043 * Math.max(0, (0.405 - y) / 0.19) ** 2
  );
}

export function sidePoint(s: number, z: number, y: number, offset = 0): Point {
  return [s * (width(z, y) + offset), y, z];
}

const bumperFront = [
  [0.215, 2.24],
  [0.258, 2.314],
  [0.31, 2.32],
  [0.445, 2.336],
  [0.493, 2.354],
  [0.58, 2.353],
  [0.67, 2.324],
  [0.82, 2.308],
  [0.924, 2.269],
] as const;
const bumperRear = [
  [0.215, 2.144],
  [0.295, 2.277],
  [0.356, 2.32],
  [0.498, 2.361],
  [0.55, 2.367],
  [0.607, 2.355],
  [0.63, 2.297],
  [0.736, 2.279],
  [0.819, 2.304],
  [0.858, 2.319],
  [1.01, 2.298],
  [1.117, 2.236],
] as const;

// Wrap surfaces from the registration plate around to the wheel arches.
// Light housings and seams use this same surface to follow each crease.
export function endZ(end: number, x: number, y: number) {
  const z = end < 0 ? nose : tail;
  const depth = profile(y, end < 0 ? bumperFront : bumperRear);
  const u = Math.min(1, Math.abs(x) / width(z, y));
  const corner = 1 - Math.sqrt(Math.max(0, 1 - u ** 6));
  return end * mix(depth, Math.abs(z), 0.29 * u * u + 0.71 * corner);
}

export function screenBase(end: number, t: number): Point {
  const z = end < 0 ? cowl : tail;
  const y = belt(z);
  const x = width(z, y) * (end < 0 ? t : Math.sin((pi * t) / 2));
  return end < 0
    ? [x, y + 0.058 * (1 - t * t), z - 0.188 * (1 - t * t)]
    : [x, y, endZ(1, x, y)];
}

export function body(m: Coachwork) {
  const {
    paint,
    trim,
    black,
    blue,
    chrome,
    steel,
    rubber,
    patch,
    line,
    box,
    oval,
  } = m;
  for (const end of sides) {
    const z = end < 0 ? nose : tail;
    const split = end < 0 ? 0.31 : 0.498;
    for (const [a, b, material] of [
      [bottom, split, trim],
      [split, belt(z), paint],
    ] as const) {
      patch(material, 84, Math.ceil((b - a) * 64), (u, v) => {
        const y = mix(a, b, v),
          x = width(z, y) * Math.sin((u - 0.5) * pi);
        return [x, y, endZ(end, x, y)];
      });
    }
  }

  for (const s of sides) {
    const side = (z: number, y: number, offset = 0) =>
      sidePoint(s, z, y, offset);
    // Each arch is a cutout in the panel. Its return and the dark inner
    // liner are behind the tyre, so tread and sidewall stay exposed.
    function panel(start: number, end: number, arch = false) {
      if (end <= start + 1e-6) return;
      const shape = (u: number) => {
        const theta = u * pi;
        return {
          z: mix(start, end, arch ? (1 - Math.cos(theta)) * 0.5 : u),
          y: arch ? 0.365 + 0.455 * Math.sin(theta) : 0.365,
        };
      };
      patch(paint, arch ? 44 : 32, 28, (u, v) => {
        const { z, y } = shape(u);
        return side(z, mix(y, belt(z), v));
      });
      if (!arch) {
        patch(trim, 24, 5, (u, v) =>
          side(mix(start, end, u), mix(bottom, 0.365, v)),
        );
        return;
      }
      const axle = (start + end) / 2;
      function lip(u: number, v: number): Point {
        const r = mix(0.412, 0.455, v),
          angle = pi * u;
        return side(
          axle - r * Math.cos(angle),
          0.365 + r * Math.sin(angle),
          0.003 * (1 - v) + 0.004 * Math.sin(pi * v),
        );
      }
      patch(trim, 44, 4, lip);
      // Front tyres sweep inward when the wheels turn at full lock.
      const inner = axle < 0 ? 0.52 : 0.63;
      patch(rubber, 44, 1, (u, v) => {
        const [x, y, z] = lip(u, 0);
        return [mix(x, s * inner, v), y, z];
      });
      patch(rubber, 44, 1, (u, v) => [
        s * (inner - 0.001),
        0.365 + 0.416 * v * Math.sin(u * pi),
        axle - 0.416 * v * Math.cos(u * pi),
      ]);
      for (const d of sides) {
        patch(trim, 3, 5, (u, v) =>
          side(
            axle + d * mix(0.412, 0.455, u),
            mix(bottom, 0.365, v),
            0.003 * (1 - u) * v,
          ),
        );
      }
    }
    let from = nose;
    for (const z of axles) {
      panel(from, z - 0.455);
      panel(z - 0.455, z + 0.455, true);
      from = z + 0.455;
    }
    panel(from, tail);

    // Hood with a pair of fluted ridges above the wings.
    const hood = (u: number, v: number): Point => {
      const a = belt(nose),
        x0 = width(nose, a) * s * u;
      const [, y1, z1] = screenBase(-1, s * u);
      const ridge = 0.022 * Math.exp(-((u - 0.56 - 0.095 * v) ** 2) / 0.005);
      const arch = Math.sin(v * pi);
      const z = mix(endZ(-1, x0, a), z1, v);
      const sideZ = mix(nose, cowl, v);
      const x = s * u * width(sideZ, belt(sideZ));
      const y =
        mix(a, y1, v) +
        (belt(sideZ) - mix(a, belt(cowl), v)) * u +
        arch * (ridge + 0.037 * (1 - u * u));
      return [x, y, z];
    };
    patch(paint, 40, 24, hood);
    line(
      steel,
      0.0027,
      samples(20, (t) => hood(0.79 + 0.14 * t, t)),
    );
    line(
      steel,
      0.002,
      samples(19, (t) => hood(t * 0.79, 0.025)),
    );

    // Door shuts follow the shoulder and curve around the back wheel.
    for (const [top, low, y0] of [
      [-0.842, -0.847, 0.367],
      [0.268, 0.256, 0.367],
      [1.265, 1.035, 0.662],
    ] as const) {
      line(
        steel,
        0.0035,
        samples(24, (t) =>
          side(
            mix(low, top, t) + 0.049 * Math.sin(pi * t),
            mix(y0, belt(top), t),
            0.003,
          ),
        ),
      );
    }
    for (const z of [0.09, 1.094]) {
      const y = belt(z) - 0.085;
      oval(steel, side(z, y, -0.002), [0.007, 0.034, 0.083]);
      oval(paint, side(z, y, 0.002), [0.008, 0.029, 0.08]);
      box(paint, side(z, y + 0.004, 0.016), [0.038, 0.029, 0.178], 0.014);
      box(chrome, side(z, y + 0.011, 0.036), [0.004, 0.005, 0.146], 0.002);
    }
    // Rocker blades and the front wing's triangular electric trim.
    const rocker = (u: number, v: number) =>
      side(
        mix(-0.855 + 0.038 * (1 - v), 0.921 - 0.06 * (1 - v), u),
        0.265 + 0.086 * v,
        0.009,
      );
    patch(black, 28, 5, rocker);
    patch(blue, 28, 2, (u, v) => {
      const [x, y, z] = rocker(0.035 + 0.93 * u, 0.46 + v * 0.33);
      return [x + s * 0.004, y, z];
    });
    patch(steel, 8, 7, (u, v) =>
      side(mix(-0.886 - 0.134 * v, -0.87, u), 0.47 + 0.241 * v, 0.003),
    );
    line(chrome, 0.005, [
      side(-0.886, 0.47, 0.006),
      side(-1.01, 0.687, 0.006),
      side(-1.015, 0.708, 0.006),
      side(-0.89, 0.71, 0.006),
      side(-0.87, 0.698, 0.006),
      side(-0.87, 0.494, 0.006),
      side(-0.886, 0.47, 0.006),
    ]);
    line(blue, 0.008, [side(-0.9, 0.684, 0.008), side(-0.9, 0.643, 0.008)]);
    if (s === 1)
      line(
        steel,
        0.003,
        [
          [1.49, 0.869],
          [1.508, 0.985],
          [1.676, 1],
          [1.676, 0.87],
        ].map(([z, y]) => side(z!, y!, 0.002)),
        true,
      );
  }
  box(rubber, [0, 0.27, 0], [1.032, 0.113, 4.14], 0.052);
  box(trim, [0, 0.271, 0], [1.731, 0.101, 1.88], 0.026);
  box(rubber, [0, 0.872, 0.38], [1.68, 0.086, 3.03], 0.032);
}
