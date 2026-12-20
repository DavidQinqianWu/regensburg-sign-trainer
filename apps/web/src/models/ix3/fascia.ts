import type { Material } from "three";
import { endZ } from "./body.ts";
import { mix, sides, pi, samples, type Point, type Coachwork } from "../mesh.ts";

type Pair = [number, number];

export function fascia(m: Coachwork) {
  const {
    paint,
    trim,
    black,
    blue,
    chrome,
    steel,
    rubber,
    drl,
    red,
    reverse,
    brake,
    indicators,
    lens,
    box,
    line,
    patch,
  } = m;
  for (const s of sides) {
    const indicator = indicators[s === 1 ? 1 : 0]!;
    function face(end: number, x: number, y: number, d: number): Point {
      return [s * x, y, endZ(end, x, y) + end * d];
    }
    function strip(
      end: number,
      mat: Material,
      r: number,
      d: number,
      path: Pair[],
      closed = false,
    ) {
      line(
        mat,
        r,
        path.map(([x, y]) => face(end, x, y, d)),
        closed,
      );
    }
    function panel(
      end: number,
      mat: Material,
      d: number,
      from: number,
      to: number,
      base: (u: number) => number,
      height: (u: number) => number,
      n = 20,
    ) {
      patch(mat, n, 8, (u, v) =>
        face(end, mix(from, to, u), base(u) + height(u) * v, d),
      );
    }

    // Deep, closed kidneys. Sweep a softened trapezoid through the
    // chrome rim, electric blue reveal and two levels of the insert.
    function kidney(t: number, scale: number, d: number): Point {
      const a = pi * 2 * t;
      const round = (v: number) => Math.sign(v) * Math.abs(v) ** 0.49;
      const y = round(Math.sin(a));
      const x = round(Math.cos(a)) * (0.188 + 0.019 * y);
      return face(
        -1,
        0.216 + (x + 0.014 * y) * scale,
        0.778 + (0.145 * y - 0.018 * x) * scale,
        d,
      );
    }
    const rings = [
      [1.035, -0.003, steel],
      [1.013, 0.013, paint],
      [0.977, 0.035, chrome],
      [0.883, 0.039, chrome],
      [0.845, 0.037, blue],
      [0.788, 0.027, blue],
      [0.75, 0.026, black],
      [0, 0.027, black],
    ] as const;
    for (let i = 1; i < rings.length; i++) {
      const [a, d0] = rings[i - 1]!,
        [b, d1, mat] = rings[i]!;
      patch(mat, 48, i === rings.length - 1 ? 7 : 2, (u, v) =>
        kidney(u, mix(a, b, v), mix(d0, d1, v)),
      );
    }
    panel(
      -1,
      steel,
      0.029,
      0.085,
      0.346,
      () => 0.775,
      (u) => 0.099 - 0.017 * (2 * u - 1) ** 6,
    );
    for (let j = 0; j < 4; j++)
      for (let i = 0; i < 7; i++) {
        const x = 0.101 + i * 0.038,
          y = 0.747 + j * 0.035;
        if (j === 0 && i === 6) continue;
        box(black, face(-1, x, y, 0.032), [0.019, 0.011, 0.005], 0);
        box(steel, face(-1, x, y - 0.004, 0.035), [0.017, 0.003, 0.003], 0);
      }
    strip(-1, trim, 0.004, 0.03, [
      [0.087, 0.727],
      [0.202, 0.727],
      [0.343, 0.727],
    ]);
    // Paired projector units and open U-shaped daytime guides.
    const bottom = (t: number) => 0.762 + 0.055 * (1 - t) ** 6 + 0.065 * t ** 3;
    const lensHeight = (t: number) =>
      0.094 + 0.049 * Math.sin(pi * t) - 0.042 * t ** 8;
    // A bevel closes the housing against the front wings, including at a
    // grazing view where floating layers would otherwise be visible.
    const headlight = (u: number, v: number, d: number) =>
      face(-1, 0.421 + 0.448 * u, bottom(u) + lensHeight(u) * v, d);
    for (const edge of [0, 1]) {
      patch(black, 32, 2, (u, v) => headlight(u, edge, mix(-0.003, 0.015, v)));
      patch(black, 8, 2, (u, v) => headlight(edge, u, mix(-0.003, 0.015, v)));
    }
    patch(black, 32, 8, (u, v) => headlight(u, v, 0.015));
    panel(
      -1,
      steel,
      0.017,
      0.436,
      0.847,
      (u) => bottom(u) + 0.014,
      (u) => lensHeight(u) - 0.03,
      32,
    );
    for (const cx of [0.531, 0.694]) {
      const y = 0.834 + (cx - 0.531) * 0.143;
      for (const [r, d, mat] of [
        [0.056, 0.018, chrome],
        [0.049, 0.022, black],
        [0.033, 0.026, steel],
        [0.027, 0.028, black],
      ] as const) {
        patch(mat, 24, 3, (u, v) =>
          face(
            -1,
            cx + Math.cos(u * 2 * pi) * r * v,
            y + Math.sin(u * 2 * pi) * r * v * 0.82,
            d,
          ),
        );
      }
      strip(-1, drl, 0.01, 0.023, [
        [cx - 0.063, y + 0.025],
        [cx - 0.061, y - 0.018],
        [cx - 0.042, y - 0.04],
        [cx + 0.036, y - 0.04],
        [cx + 0.062, y - 0.026],
        [cx + 0.065, y + 0.025],
      ]);
      strip(-1, drl, 0.004, 0.031, [
        [cx - 0.016, y + 0.008],
        [cx + 0.013, y + 0.008],
      ]);
    }
    const brow = samples(20, (u) =>
      face(
        -1,
        0.436 + 0.391 * u,
        bottom(0.033 + 0.87 * u) + lensHeight(0.033 + 0.87 * u) - 0.015,
        0.031,
      ),
    );
    line(chrome, 0.009, brow);
    line(indicator, 0.014, brow);
    // Air curtains with a bright outer blade, lower intake and splitter.
    const taper = (u: number) => Math.min(1, Math.max(0, (u - 0.57) / 0.25));
    panel(
      -1,
      black,
      0.009,
      0.618,
      0.82,
      (u) => 0.337 + 0.079 * u ** 4,
      (u) => 0.052 + 0.191 * taper(u),
    );
    strip(-1, chrome, 0.009, 0.019, [
      [0.632, 0.349],
      [0.766, 0.393],
      [0.782, 0.454],
      [0.791, 0.605],
    ]);
    strip(-1, black, 0.013, 0.024, [
      [0.808, 0.434],
      [0.811, 0.531],
      [0.811, 0.605],
    ]);
    panel(
      -1,
      rubber,
      0.008,
      0,
      0.574,
      (u) => 0.307 + 0.025 * u ** 4,
      (u) => 0.146 - 0.101 * u ** 4,
    );
    for (let j = 0; j < 4; j++) {
      strip(-1, trim, 0.006, 0.014, [
        [0, 0.326 + j * 0.032],
        [0.225, 0.326 + j * 0.032],
        [0.503 - j * 0.033, 0.338 + j * 0.031],
      ]);
    }
    strip(-1, steel, 0.012, 0.017, [
      [0, 0.295],
      [0.458, 0.294],
      [0.657, 0.317],
      [0.778, 0.346],
    ]);
    // Two-piece tail lamps, with continuous wrap onto the rear wings.
    const low = (t: number) => 0.911 - 0.066 * Math.sin(t * pi) + 0.031 * t;
    const tall = (t: number) => 0.083 + 0.093 * Math.sin(pi * t) + 0.019 * t;
    panel(1, black, 0.009, 0.295, 0.895, low, tall, 36);
    for (const edge of [0, 1]) {
      patch(lens, 36, 2, (u, v) =>
        face(1, 0.295 + 0.6 * u, low(u) + tall(u) * edge, mix(-0.003, 0.01, v)),
      );
      patch(lens, 8, 2, (u, v) =>
        face(
          1,
          0.295 + 0.6 * edge,
          low(edge) + tall(edge) * u,
          mix(-0.003, 0.01, v),
        ),
      );
    }
    panel(
      1,
      lens,
      0.015,
      0.303,
      0.891,
      (u) => low(u) + 0.009,
      (u) => tall(u) - 0.017,
      36,
    );
    panel(
      1,
      black,
      0.02,
      0.356,
      0.807,
      () => 0.927,
      (u) => 0.022 + 0.018 * u,
    );
    const signature: Pair[] = [
      [0.322, 0.969],
      [0.48, 0.991],
      [0.65, 1.011],
      [0.805, 1.022],
      [0.866, 1.008],
      [0.886, 0.999],
    ];
    strip(1, red, 0.015, 0.029, signature);
    strip(1, red, 0.014, 0.026, [
      [0.479, 0.885],
      [0.66, 0.894],
      [0.777, 0.909],
      [0.846, 0.945],
      [0.873, 0.982],
    ]);
    const signal: Pair[] = [
      [0.39, 0.945],
      [0.608, 0.954],
      [0.743, 0.958],
      [0.809, 0.964],
    ];
    strip(1, steel, 0.011, 0.027, signal);
    strip(1, indicator, 0.023, 0.041, signal);
    // The reversing lamp occupies the inboard part of each cluster.
    const clear: Pair[] = [
      [0.319, 0.938],
      [0.366, 0.94],
      [0.422, 0.943],
    ];
    strip(1, steel, 0.017, 0.031, clear);
    strip(1, reverse, 0.016, 0.049, clear);
    strip(1, brake, 0.014, 0.03, [
      [0.4, 0.91],
      [0.661, 0.922],
      [0.797, 0.937],
    ]);
    strip(1, rubber, 0.003, 0.041, [
      [0.669, 0.878],
      [0.677, 0.963],
      [0.677, 1.023],
    ]);
    // Recessed plate surround, hatch shut line and lower EV diffuser.
    line(
      steel,
      0.0037,
      samples(20, (t) => face(1, 0.572 * t, 0.65, 0.012)),
    );
    strip(1, steel, 0.0037, 0.012, [
      [0.572, 0.65],
      [0.624, 0.663],
      [0.644, 0.705],
      [0.658, 0.785],
      [0.668, 0.845],
      [0.676, 0.939],
      [0.68, 1.03],
      [0.718, 1.11],
    ]);
    strip(1, chrome, 0.007, 0.006, [
      [0, 0.848],
      [0.295, 0.848],
      [0.416, 0.861],
    ]);
    strip(1, lens, 0.016, 0.008, [
      [0.584, 0.532],
      [0.73, 0.54],
      [0.842, 0.558],
    ]);
    strip(1, red, 0.006, 0.019, [
      [0.586, 0.532],
      [0.734, 0.54],
      [0.834, 0.556],
    ]);
    panel(
      1,
      black,
      0.016,
      0.44,
      0.809,
      (u) => 0.285 + 0.05 * u,
      (u) => 0.152 - 0.016 * u,
    );
    panel(
      1,
      blue,
      0.025,
      0.467,
      0.784,
      (u) => 0.317 + 0.055 * u,
      (u) => 0.095 - 0.016 * u,
    );
    strip(1, steel, 0.008, 0.022, [
      [0.445, 0.282],
      [0.684, 0.312],
      [0.815, 0.369],
    ]);
    panel(
      1,
      steel,
      0.01,
      0,
      0.426,
      (u) => 0.268 + 0.02 * u,
      (u) => 0.071 - 0.02 * u,
    );
    for (let i = 0; i < 3; i++) {
      const x = 0.076 + 0.133 * i;
      strip(1, trim, 0.016, 0.017, [
        [x, 0.292],
        [x, 0.327],
        [x, 0.361],
      ]);
    }
    for (const [x, y] of [
      [0.382, 0.57],
      [0.729, 0.625],
    ] as const) {
      for (const end of sides) {
        strip(
          end,
          steel,
          0.0017,
          0.004,
          Array.from({ length: 12 }, (_, i) => [
            x + 0.012 * Math.sin((pi * i) / 6),
            y + 0.012 * Math.cos((pi * i) / 6),
          ]),
          true,
        );
      }
    }
  }
}
