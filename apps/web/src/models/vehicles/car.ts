import { finish, glass, rubber, sides, silver } from "../parts.ts";
import { vehicle } from "./vehicle.ts";

const palette = [
  ["海蓝", 0x3677a2],
  ["珍珠白", 0xf4f3ea],
  ["银灰", 0xa7adb3],
  ["曜石黑", 0x23252b],
  ["红色", 0xca2923],
  ["松绿", 0x1e6950],
  ["琥珀黄", 0xffb60c],
  ["橙色", 0xf77126],
  ["藏青", 0x223966],
  ["紫色", 0x75439e],
  ["青绿", 0x14acaa],
  ["酒红", 0x842544],
] as const;

export function createCar(color: number = palette[0][1]) {
  const m = vehicle("Compact hatchback", 1.78, 0.318, [-1.31, 1.31]);
  const paint = finish(color, 0.28, 0.45);
  m.shell(
    paint,
    [
      [-1.996, 0.241],
      [-2, 0.574],
      [-1.91, 0.714],
      [-1.7, 0.779],
      [-0.953, 0.863],
      [0.8, 0.905],
      [1.885, 0.91],
      [1.99, 0.735],
      [2, 0.241],
    ],
    0.073,
  );
  // Narrow the cabin towards the roof. Each cross-section shares the same
  // window and pillar edges on both sides.
  const base = (z: number) => 0.911 + 0.023 * z;
  const x = (y: number) => 0.841 - (y - 0.91) * 0.253;
  const profile = [
    [-1.024, base(-1.024)],
    [-0.355, 1.391],
    [-0.164, 1.45],
    [1.035, 1.45],
    [1.278, 1.395],
    [1.8, base(1.8)],
  ] as const;
  for (let i = 1; i < profile.length; i++) {
    const [z0, y0] = profile[i - 1]!,
      [z1, y1] = profile[i]!;
    const window = i === 1 || i === 5;
    m.patch(window ? glass : paint, 16, 2, (u, v) => {
      const y = y0 + (y1 - y0) * v,
        f = 2 * u - 1;
      return [x(y) * f, y + 0.035 * (1 - f * f), z0 + (z1 - z0) * v];
    });
    for (const s of sides) {
      m.patch(glass, 1, 1, (u, v) => {
        const z = z0 + (z1 - z0) * v,
          y = base(z) * (1 - u) + (y0 + (y1 - y0) * v) * u;
        return [s * x(y), y, z];
      });
      m.rod(
        paint,
        [s * x(y0), y0, z0],
        [s * x(y1), y1, z1],
        i === 5 ? 0.055 : 0.03,
      );
    }
  }
  for (const s of sides) {
    m.box(rubber, [s * 0.778, 1.175, 0.404], [0.03, 0.537, 0.098], 0.008, [
      0,
      0,
      s * 0.248,
    ]);
    m.rod(silver, [s * 0.858, 0.905, -1.03], [s * 0.842, 0.967, 1.79], 0.012);
    m.box(rubber, [s * 0.886, 0.225, 0], [0.045, 0.082, 1.854]);
    for (const z of [0.208, 1.146])
      m.box(silver, [s * 0.898, 0.826, z], [0.03, 0.038, 0.16]);
    for (const z of [-0.87, 0.404, 1.323]) {
      const bottom = Math.abs(z) > 1 ? 0.738 : 0.267;
      m.rod(rubber, [s * 0.89, 0.842, z], [s * 0.89, bottom, z], 0.004);
    }
  }
  m.box(rubber, [0, 0.352, -2.066], [1.516, 0.224, 0.051], 0.025);
  for (const y of [0.302, 0.348, 0.394])
    m.box(silver, [0, y, -2.092], [1.357, 0.009, 0.009]);
  m.box(rubber, [0, 0.599, -2.066], [0.731, 0.101, 0.044]);
  m.box(silver, [0, 0.599, -2.088], [0.127, 0.059, 0.023]);
  m.box(paint, [0, 1.441, 1.275], [1.443, 0.055, 0.208], 0.026);
  m.box(m.brake, [0, 1.417, 1.376], [0.542, 0.024, 0.014]);
  m.box(rubber, [0, 0.269, 2.067], [1.582, 0.144, 0.039]);
  m.plate(0.377, -2.095);
  m.plate(0.577, 2.075);
  m.mirror(0.779, 1.011, -0.642);
  m.lights(-2.066, 2.068, 0.625, 0.589, 0.765);
  const copy = () => ({ ...m.copy(paint), palette });
  return { ...m.build(), paint, palette, copy };
}
