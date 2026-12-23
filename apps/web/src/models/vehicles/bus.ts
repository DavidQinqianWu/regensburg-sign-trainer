import { finish, glass, pi, rubber, sides, silver, white } from "../parts.ts";
import { vehicle } from "./vehicle.ts";

const palette = [
  ["湖蓝", 0x056895],
  ["红色", 0xc72d30],
  ["绿色", 0x248746],
  ["紫色", 0x6f48af],
  ["橙色", 0xe86920],
  ["深蓝", 0x20365f],
] as const;

export function createBus(color: number = palette[0][1]) {
  const m = vehicle("City bus", 2.5, 0.465, [-3.29, 2.77]);
  const paint = finish(color, 0.32, 0.24),
    teal = finish(0x20b699);
  m.shell(
    white,
    [
      [-5.91, 0.331],
      [-5.91, 2.856],
      [5.91, 2.856],
      [5.91, 0.331],
    ],
    0.083,
  );
  for (const [z, d] of [
    [-4.931, 2.138],
    [-0.26, 4.86],
    [4.685, 2.63],
  ] as const)
    m.box(paint, [0, 0.547, z], [2.519, 0.556, d], 0.049);
  // Keep the stripe clear of the wheel wells.
  m.box(teal, [0, 1.044, 0], [2.515, 0.102, 11.97], 0.045);
  m.box(white, [0, 3.012, 0.35], [1.83, 0.24, 5.25], 0.104);
  for (const s of sides) {
    m.box(rubber, [s * 1.249, 1.972, 0], [0.026, 1.594, 11.73]);
    for (let i = 0; i < 8; i++) {
      const z = (i - 3.5) * 1.455;
      m.box(glass, [s * 1.266, 1.978, z], [0.013, 1.485, 1.397]);
      m.box(rubber, [s * 1.274, 2.436, z], [0.008, 0.026, 1.397]);
    }
    m.box(paint, [s * 1.237, 2.838, 0], [0.04, 0.082, 11.75]);
    for (const z of [-5.64, -2.16, 1.79, 4.87])
      m.box(finish(0xf49c1d), [s * 1.262, 0.443, z], [0.021, 0.055, 0.137]);
    m.box(glass, [0, 1.955, s * 5.995], [2.341, 1.637, 0.034]);
    m.box(rubber, [0, 2.521, s * 6.015], [2.295, 0.402, 0.024]);
    m.label(
      "16   Hauptbahnhof",
      [0, 2.521, s * 6.03],
      2.055,
      0.309,
      s < 0 ? pi : 0,
      "#101918",
      "#ffb433",
    );
    m.box(rubber, [0, 0.326, 6 * s], [2.25, 0.134, 0.034]);
    m.plate(0.536, s * 6.004);
    m.rod(
      rubber,
      [s * 0.562, 1.193, -6.02],
      [s * 0.562 - 0.42, 1.969, -6.02],
      0.014,
    );
    m.rod(
      rubber,
      [s * 0.562 - 0.21, 1.386, -6.025],
      [s * 0.562 - 0.47, 2.142, -6.025],
      0.025,
    );
  }
  for (const z of [-5.07, 0.75, 4.93]) {
    m.box(rubber, [1.277, 1.504, z], [0.04, 2.516, 1.423]);
    for (const s of sides) {
      m.box(glass, [1.302, 1.535, z + s * 0.343], [0.022, 2.287, 0.611]);
      m.box(silver, [1.32, 1.231, z + s * 0.073], [0.013, 0.542, 0.032]);
    }
    m.box(teal, [1.318, 0.352, z], [0.018, 0.092, 1.315]);
  }
  for (let i = 0; i < 6; i++)
    m.box(rubber, [0, 0.785 + i * 0.054, 6], [1.324, 0.022, 0.035]);
  m.mirror(1.216, 2.071, -5.852, true);
  m.lights(-6, 6, 0.703, 0.862);
  return { ...m.build(), paint, palette };
}
