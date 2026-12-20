import { belt, cowl, tail, screenBase, width } from "./body.ts";
import { mix, samples, sides, pi, type Coachwork, type Point } from "../mesh.ts";

function roofPoint(u: number, v: number): Point {
  const arch = 1 - u * u;
  const x = u * (0.699 + 0.018 * Math.sin(pi * v));
  const y = 1.564 + 0.041 * arch + 0.04 * Math.sin(pi * v) - 0.02 * v;
  return [x, y, mix(-0.178 - 0.12 * arch, 1.79 + 0.092 * arch, v)];
}

function windowSide(s: number, u: number, v: number): Point {
  const base = mix(cowl, tail, u),
    [top, roof, z] = roofPoint(1, u);
  const x = mix(width(base, belt(base)), top, v) + 0.021 * Math.sin(pi * v);
  return [s * x, mix(belt(base), roof, v), mix(base, z, v)];
}

function screen(end: number, u: number, v: number): Point {
  const [x0, y0, z0] = screenBase(end, u);
  const [x1, y1, z1] = roofPoint(u, end < 0 ? 0 : 1);
  const curve = 0.02625 * Math.sin(pi * v);
  return [
    mix(x0, x1, v) + curve * u * 0.8,
    mix(y0, y1, v) + curve * (1 - u * u),
    mix(z0, z1, v) + end * curve * (1 - u * u),
  ];
}

export function cabin(m: Coachwork) {
  const {
    patch,
    line,
    box,
    oval,
    paint,
    chrome,
    rubber,
    trim,
    steel,
    black,
    glass,
    brake,
    indicators,
  } = m;
  // Laminated windscreen and backlight with an opaque frit at the edge.
  for (const end of sides) {
    const at = (u: number, v: number) => screen(end, u, v);
    patch(glass, 42, 16, (u, v) => at((u * 2 - 1) * 0.924, 0.066 + v * 0.85));
    for (const s of sides) {
      patch(paint, 4, 20, (u, v) => at(s * (1 - 0.055 * u), v));
      patch(black, 3, 20, (u, v) => at(s * (0.945 - 0.027 * u), v));
      line(
        rubber,
        0.006,
        samples(20, (t) => at(0.944 * s, t)),
      );
    }
    for (const top of [0, 1]) {
      const border = top ? 0.091 : 0.071;
      patch(black, 36, 3, (u, v) => {
        const [x, y, z] = at(
          (2 * u - 1) * 0.947,
          top ? v * border + 1 - border : v * border,
        );
        return [x, y + 0.002, z + end * 0.002];
      });
      line(
        rubber,
        0.006,
        samples(24, (t) => at(t * 2 - 1, top)),
      );
    }
  }
  // Slim wiper and spindle, kept above the seals.
  const rear = (t: number): Point => {
    const [x, y, z] = screen(1, (Math.asin(t) * 2) / pi, 0.1);
    return [x, y, z + 0.026];
  };
  line(
    rubber,
    0.012,
    samples(10, (t) => rear(mix(-0.64, 0.045, t))),
  );
  line(trim, 0.014, [rear(0.03), rear(-0.25), rear(-0.342)]);
  oval(rubber, rear(0.025), [0.031, 0.021, 0.017]);

  for (const s of sides) {
    function side(u: number, v: number, offset = 0): Point {
      const [x, y, z] = windowSide(s, u, v);
      return [x + s * offset, y, z];
    }
    // Painted surrounds, rising lower window line and dogleg at the D pillar.
    const bottom = (t: number) =>
      0.054 + 0.005 * Math.cos(pi * t) + 0.18 * t ** 12;
    const top = (t: number) => 0.916 - 0.096 * (1 - t) ** 12 - 0.117 * t ** 10;
    const left = (t: number) => 0.026 + 0.009 * t;
    const right = (t: number) => 0.922 - 0.071 * t + 0.013 * Math.sin(pi * t);
    const pane = (u: number, v: number, offset = 0) =>
      side(mix(left(v), right(v), u), mix(bottom(u), top(u), v), offset);
    patch(glass, 44, 16, (u, v) => pane(u, v));
    for (const edge of [0, 1]) {
      patch(paint, 44, 6, (u, v) => {
        const [x, y, z] = pane(u, edge),
          [xx, yy, zz] = side(u, edge);
        return [mix(x, xx, v), mix(y, yy, v), mix(z, zz, v)];
      });
      patch(paint, 6, 16, (u, v) => {
        const [x, y, z] = pane(edge, v),
          [xx, yy, zz] = side(edge, v);
        return [mix(x, xx, u), mix(y, yy, u), mix(z, zz, u)];
      });
      for (const path of [
        (t: number) => pane(t, edge),
        (t: number) => pane(edge, t),
      ]) {
        line(black, 0.017, samples(18, path));
        line(
          chrome,
          0.0075,
          samples(18, (t) => {
            const [x, y, z] = path(t);
            return [x + s * 0.013, y + 0.009 * (edge ? 1 : -1), z];
          }),
        );
      }
    }
    // B and C pillars meet the real door seams below.
    for (const [low, high, w] of [
      [0.438, 0.337, 0.067],
      [0.866, 0.798, 0.044],
      [0.79, 0.73, 0.011],
    ] as const) {
      patch(black, 3, 16, (u, v) =>
        pane(mix(low, high, v) + (u - 0.5) * w, v, 0.005),
      );
      line(
        steel,
        0.0025,
        samples(12, (v) => pane(mix(low, high, v), v, 0.008)),
      );
    }
    const mirror: Point = [s * 0.975, 1.125, -0.661];
    line(black, 0.029, [
      [s * 0.828, 1.08, -0.696],
      [s * 0.929, 1.083, -0.668],
      mirror,
    ]);
    box(black, mirror, [0.213, 0.118, 0.15], 0.056);
    box(paint, [s * 0.975, 1.148, -0.677], [0.212, 0.108, 0.14], 0.05);
    box(steel, [s * 0.975, 1.127, -0.589], [0.17, 0.085, 0.015], 0.007);
    const stripe: Point[] = [
      [s * 0.906, 1.115, -0.741],
      [s * 1.033, 1.115, -0.737],
      [s * 1.076, 1.113, -0.703],
      [s * 1.081, 1.11, -0.641],
    ];
    line(chrome, 0.005, stripe);
    line(indicators[s === 1 ? 1 : 0]!, 0.012, stripe);

    const rail = (t: number): Point => {
      const [x, y, z] = roofPoint(s * 0.913, t);
      return [x, y + 0.019 * Math.sin(pi * t) ** 0.31, z];
    };
    line(steel, 0.021, samples(24, rail));
    line(
      chrome,
      0.012,
      samples(24, (t) => {
        const [x, y, z] = rail(t);
        return [x + s * 0.01, y + 0.012, z];
      }),
    );
  }

  patch(paint, 44, 28, (u, v) => roofPoint(u * 2 - 1, v));
  patch(black, 32, 24, (u, v) => {
    const [x, y, z] = roofPoint((2 * u - 1) * 0.826, 0.007 + 0.741 * v);
    return [x, y + 0.005, z];
  });
  line(
    rubber,
    0.008,
    samples(20, (t) => roofPoint((2 * t - 1) * 0.827, 0.39)),
  );
  oval(paint, [0, 1.615, 1.508], [0.037, 0.048, 0.106], -0.25);
  // Spoiler curves in plan and in elevation.
  function spoiler(u: number, v: number): Point {
    const [x, y, z] = roofPoint(u, 1);
    return [
      x * (1 + 0.031 * v),
      y + 0.015 * Math.sin(pi * v) - 0.022 * v,
      z + 0.169 * v,
    ];
  }
  patch(paint, 30, 6, (u, v) => spoiler(2 * u - 1, v));
  for (const s of sides) {
    patch(black, 6, 3, (u, v) => {
      const [x, y, z] = spoiler(s, u);
      return [x, y - 0.046 * v, z - 0.015 * v];
    });
  }
  patch(black, 30, 6, (u, v) => {
    const [x, y, z] = spoiler(u * 2 - 1, v);
    return [x, y - 0.046, z - 0.015];
  });
  patch(black, 30, 3, (u, v) => {
    const [x, y, z] = spoiler(u * 2 - 1, 1);
    return [x, y - 0.046 * v, z - 0.015 * v];
  });
  line(
    brake,
    0.017,
    samples(14, (t) => {
      const [x, y, z] = spoiler(t - 0.5, 1);
      return [x, y - 0.025, z - 0.002];
    }),
  );

  // The headrests and dashboard are visible through tinted glass.
  for (const s of sides) {
    // Shadowed inner door cards keep the opposite outer panel out of view.
    box(rubber, [s * 0.805, 0.966, 0.438], [0.047, 0.118, 2.526], 0.021);
    box(trim, [s * 0.773, 0.976, 0.555], [0.017, 0.02, 1.735], 0.008);
  }
  box(rubber, [0, 0.987, -0.727], [1.623, 0.149, 0.397], 0.062);
  box(rubber, [0, 1.021, 1.623], [1.622, 0.14, 0.666], 0.058);
  box(trim, [0, 1.098, -0.591], [0.292, 0.115, 0.033], 0.014);
  box(black, [0, 1.416, -0.392], [0.209, 0.067, 0.042], 0.02);
  line(trim, 0.018, [
    [0, 1.441, -0.384],
    [0, 1.486, -0.399],
  ]);
  line(
    trim,
    0.019,
    samples(26, (t) => [
      -0.389 + 0.177 * Math.cos(t * 2 * pi),
      1.032 + 0.166 * Math.sin(t * 2 * pi),
      -0.39 + 0.058 * Math.sin(t * 2 * pi),
    ]),
    true,
  );
  for (const z of [0.206, 1.168]) {
    for (const s of sides) {
      const x = 0.393 * s;
      box(trim, [x, 1.034, z], [0.472, 0.435, 0.145], 0.071, [0.17, 0, 0]);
      for (const d of sides)
        oval(
          rubber,
          [x + d * 0.193, 1.061, z - 0.036],
          [0.067, 0.181, 0.094],
          0.17,
        );
      box(
        rubber,
        [x, 1.31, z + 0.029],
        [0.231, 0.194, 0.154],
        0.064,
        [0.13, 0, 0],
      );
    }
  }
}
