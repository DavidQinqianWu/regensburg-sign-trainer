import { Group } from "three";
import { parts, finish, glass, pi, rubber, sides, silver } from "../parts.ts";
import { vehicle } from "./vehicle.ts";

export function createSchoolBus() {
  const m = vehicle("Schulbus", 2.062, 0.364, [-1.972, 1.932]);
  const paint = finish(0xffbd18, 0.34, 0.18);
  m.shell(
    paint,
    [
      [-3.139, 0.327],
      [-3.139, 1.011],
      [-2.943, 1.167],
      [-2.41, 1.259],
      [-1.826, 2.385],
      [-1.633, 2.523],
      [3.139, 2.523],
      [3.139, 0.327],
    ],
    0.073,
  );
  m.box(glass, [0, 1.789, -2.226], [1.922, 1.142, 0.044], 0.022, [0.478, 0, 0]);
  m.box(rubber, [0, 0.849, -3.211], [1.073, 0.407, 0.031]);
  for (let i = 0; i < 3; i++)
    m.box(silver, [0, 0.73 + 0.112 * i, -3.231], [0.969, 0.031, 0.017]);
  m.box(rubber, [0, 0.476, -3.213], [2.031, 0.312, 0.063]);
  m.box(rubber, [0, 0.452, 3.207], [2.033, 0.243, 0.069]);
  for (const s of sides) {
    const x = s * 1.036;
    m.box(glass, [x, 1.754, -1.44], [0.022, 0.884, 0.901]);
    m.patch(glass, 1, 1, (u, v) => [
      x,
      1.312 + u * 0.884,
      -1.886 - v * (0.517 - 0.468 * u),
    ]);
    m.box(rubber, [x, 1.162, -1.223], [0.037, 0.057, 0.213]);
    for (let i = 0; i < 3; i++)
      m.box(glass, [x, 1.754, -0.258 + i * 1.344], [0.021, 0.884, 1.265]);
    m.box(rubber, [x, 0.933, 0.421], [0.04, 0.115, 5.256]);
    m.label(
      "SCHULBUS",
      [1.05 * s, 1.144, 1.078],
      1.61,
      0.269,
      (s * pi) / 2,
      "#ffbd18",
      "#181922",
    );
    m.box(glass, [s * 0.485, 1.76, 3.214], [0.898, 0.9, 0.026]);
    m.box(rubber, [s * 0.021, 1.364, 3.217], [0.023, 1.797, 0.021]);
    m.rod(
      finish(0xff7718),
      [s * 0.697, 2.59, -1.29],
      [s * 0.697, 2.705, -1.29],
      0.082,
    );
  }
  const header = m.label(
    "SCHULBUS",
    [0, 2.394, -1.924],
    1.424,
    0.221,
    pi,
    "#111923",
    "#ffcf30",
  );
  if (header) header.rotation.x = 0.478;
  m.label("SCHULBUS", [0, 2.387, 3.217], 1.424, 0.25, 0, "#111923", "#ffcf30");
  // Mount the same two-child pictogram on the sloped windscreen and rear door.
  const placard = new Group();
  const sign = parts();
  sign.box(finish(0xff8910), [0, 0, 0], [0.386, 0.386, 0.017], 0);
  for (const k of sides) {
    const x = 0.064 * k,
      h = k === 1 ? 0.072 : 0.032;
    sign.oval(rubber, [x, h + 0.042, 0.014], [0.032, 0.032, 0.009]);
    sign.rod(rubber, [x, h, 0.014], [x + 0.01, -0.053, 0.014], 0.024);
    for (const d of sides)
      sign.rod(
        rubber,
        [x + 0.01, -0.043, 0.014],
        [x + 0.054 * d, -0.133, 0.014],
        0.013,
      );
  }
  sign.rod(rubber, [-0.113, -0.015, 0.014], [0.124, 0.036, 0.014], 0.014);
  sign.mount(placard);
  m.mirror(1.014, 1.584, -2.051, true);
  m.plate(0.477, -3.252);
  m.plate(0.936, 3.218);
  m.lights(-3.207, 3.216, 0.907, 0.721, 0.776);
  const model = m.build();
  const front = placard.clone();
  front.position.set(0.563, 1.541, -2.396);
  front.rotation.set(0.478, pi, 0);
  placard.position.set(0.534, 1.745, 3.24);
  model.body.add(front, placard);
  return model;
}
