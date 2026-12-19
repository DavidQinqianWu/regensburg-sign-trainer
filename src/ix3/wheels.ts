import * as T from "three";
import { axles, modelScale } from "./body.ts";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

type XY = [number, number];
type XYZ = [number, number, number];
const turn = 2 * Math.PI;
const radius = 0.365;
const wheelbase = (axles[1] - axles[0]) * modelScale;

// Local XY is the wheel face. Positive Z points outboard. The closed
// meridian describes both sidewalls, the shoulder rolls and the bead seat.
function lathe(profile: XY[], sides = 48) {
  const points = [...profile, profile[0]!].map(([r, z]) => new T.Vector2(r, z));
  return new T.LatheGeometry(points, sides).rotateX(Math.PI / 2);
}

function tyre(envMap: T.Texture) {
  const rubber = lathe(
    [
      [0.246, -0.104],
      [0.276, -0.119],
      [0.308, -0.1225],
      [0.344, -0.115],
      [0.359, -0.105],
      [0.364, -0.091],
      [radius, -0.064],
      [radius, 0.064],
      [0.364, 0.091],
      [0.359, 0.105],
      [0.344, 0.115],
      [0.338, 0.116],
      [0.335, 0.114],
      [0.332, 0.117],
      [0.305, 0.1225],
      [0.279, 0.12],
      [0.276, 0.118],
      [0.272, 0.119],
      [0.253, 0.111],
      [0.246, 0.104],
    ],
    64,
  );
  // Run V across the tyre in metres so the four rain channels stay parallel
  // as the tread rolls over the shoulders. Leave the sidewall outside V 0..1.
  const { position, uv } = rubber.attributes;
  for (let i = 0; i < position!.count; i++) {
    const z = position!.getZ(i);
    uv!.setY(i, 0.5 + z / 0.222);
  }
  // Five staggered pitch blocks per repeat. Share the height field with the
  // albedo so even at grazing angles the cut edges remain visible.
  const size = 256;
  const pixels = new Uint8Array(size * size * 4);
  for (let v = 0; v < size; v++) {
    const x = (v + 0.5) / size - 0.5,
      d = Math.abs(x);
    for (let u = 0; u < size; u++) {
      const groove = Math.abs(d - 0.13) < 0.016 || Math.abs(d - 0.31) < 0.014;
      const pitch =
        ((5 * u) / size +
          (x < 0 ? 0.42 : 0) +
          (d < 0.31 ? d * 1.9 : 0.96 - d * 1.5)) %
        1;
      const shoulder = d > 0.31;
      const cut =
        d > 0.06 &&
        (pitch < (shoulder ? 0.115 : 0.078) || (pitch > 0.55 && pitch < 0.58));
      const gray = d > 0.493 ? 200 : groove ? 48 : cut ? 86 : 218;
      pixels.set([gray, gray, gray, 255], (v * size + u) * 4);
    }
  }
  const tread = new T.DataTexture(pixels, size, size);
  tread.wrapS = T.RepeatWrapping;
  tread.repeat.x = 12;
  tread.magFilter = T.LinearFilter;
  tread.minFilter = T.LinearMipmapLinearFilter;
  tread.generateMipmaps = true;
  tread.anisotropy = 4;
  tread.needsUpdate = true;
  return new T.Mesh(
    rubber,
    new T.MeshStandardMaterial({
      color: 0x28292b,
      map: tread,
      bumpMap: tread,
      bumpScale: 0.003,
      roughness: 0.85,
      envMap,
      envMapIntensity: 0.35,
    }),
  );
}

// Each pair gives a crease from the hub end to the rim end. Bridge the
// creases with flat facets and close the sides against a recessed rear face.
function folded(ribs: [XYZ, XYZ][], back: number) {
  const vertices: number[] = [];
  const low = ([x, y]: XYZ): XYZ => [x, y, back];
  const quad = (a: XYZ, b: XYZ, c: XYZ, d: XYZ) =>
    vertices.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 1; i < ribs.length; i++) {
    const [a, d] = ribs[i - 1]!,
      [b, c] = ribs[i]!;
    quad(a, b, c, d);
    quad(low(a), low(d), low(c), low(b));
    quad(low(a), low(b), b, a);
    quad(d, c, low(c), low(d));
    if (i === 1) quad(low(d), low(a), a, d);
    if (i === ribs.length - 1) quad(low(b), low(c), c, b);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function cylinder(radius: number, z: number, depth: number, steps = 32) {
  return new T.CylinderGeometry(radius, radius, depth, steps)
    .rotateX(Math.PI / 2)
    .translate(0, 0, z);
}

export function createWheels(envMap: T.Texture, badge: T.Material) {
  const prototype = new T.Group();
  prototype.name = "rolling wheel";
  const alloy: T.BufferGeometry[] = [],
    fixed: T.BufferGeometry[] = [],
    enamel: T.BufferGeometry[] = [];
  function add(parts: T.BufferGeometry[], g: T.BufferGeometry, color: number) {
    const geo = g.index ? g.toNonIndexed() : g;
    geo.deleteAttribute("uv");
    const c = new T.Color(color);
    const colors = new T.Float32BufferAttribute(
      new Float32Array(geo.attributes.position!.count * 3),
      3,
    );
    for (let i = 0; i < colors.count; i++) colors.setXYZ(i, c.r, c.g, c.b);
    geo.setAttribute("color", colors);
    parts.push(geo);
  }
  const black = 0x14161b,
    shadow = 0x080a0c,
    silver = 0xdce1e6;
  // Barrel, return flange and turned aluminium outer lip.
  add(
    enamel,
    lathe(
      [
        [0.223, -0.111],
        [0.248, -0.111],
        [0.25, 0.11],
        [0.237, 0.119],
        [0.224, 0.111],
      ],
      64,
    ),
    black,
  );
  add(
    alloy,
    lathe(
      [
        [0.241, 0.108],
        [0.254, 0.107],
        [0.255, 0.115],
        [0.251, 0.122],
        [0.242, 0.122],
        [0.238, 0.119],
      ],
      64,
    ),
    silver,
  );
  // The shield and caliper steer with the hub but never spin with the rotor.
  add(fixed, cylinder(0.222, -0.079, 0.018, 48), shadow);
  add(
    fixed,
    new T.BoxGeometry(0.052, 0.124, 0.024).translate(-0.169, 0, 0.041),
    0x155a94,
  );
  add(
    fixed,
    new T.BoxGeometry(0.013, 0.124, 0.061).translate(-0.197, 0, 0.004),
    0x155a94,
  );
  add(alloy, cylinder(0.188, 0.011, 0.029, 48), 0x777b80);
  add(
    alloy,
    lathe([
      [0.12, 0.025],
      [0.181, 0.025],
      [0.18, 0.027],
      [0.12, 0.027],
    ]),
    0xa4a3a0,
  );
  add(alloy, cylinder(0.105, 0.027, 0.02), 0x4d525a);
  for (let i = 0; i < 24; i++) {
    const a = (turn * i) / 24;
    const r = i % 2 ? 0.155 : 0.168;
    add(
      enamel,
      new T.CircleGeometry(0.004, 6).translate(0, r, 0.028).rotateZ(a),
      shadow,
    );
  }
  // Deep black ribs frame the broad, swept silver vanes. A thin second
  // leg leaves a triangular aperture through to the brake rotor.
  for (let i = 0; i < 5; i++) {
    const a = (turn * i) / 5;
    add(
      enamel,
      folded(
        [
          [
            [-0.029, 0.045, 0.086],
            [-0.103, 0.214, 0.099],
          ],
          [
            [-0.023, 0.047, 0.097],
            [-0.085, 0.224, 0.119],
          ],
          [
            [0.012, 0.05, 0.101],
            [0.033, 0.238, 0.116],
          ],
          [
            [0.023, 0.048, 0.095],
            [0.093, 0.218, 0.119],
          ],
          [
            [0.03, 0.047, 0.084],
            [0.104, 0.212, 0.101],
          ],
        ],
        0.062,
      ).rotateZ(a),
      black,
    );
    add(
      enamel,
      folded(
        [
          [
            [0.026, 0.061, 0.084],
            [0.113, 0.202, 0.095],
          ],
          [
            [0.032, 0.062, 0.1],
            [0.129, 0.196, 0.112],
          ],
          [
            [0.042, 0.059, 0.084],
            [0.142, 0.185, 0.097],
          ],
        ],
        0.06,
      ).rotateZ(a),
      0x22252c,
    );
    add(
      alloy,
      folded(
        [
          [
            [-0.019, 0.135, 0.104],
            [-0.082, 0.222, 0.12],
          ],
          [
            [-0.011, 0.115, 0.11],
            [-0.068, 0.227, 0.125],
          ],
          [
            [-0.002, 0.159, 0.111],
            [0.011, 0.239, 0.126],
          ],
          [
            [0.021, 0.183, 0.112],
            [0.073, 0.223, 0.126],
          ],
        ],
        0.091,
      ).rotateZ(a),
      silver,
    );
    add(
      alloy,
      folded(
        [
          [
            [0.03, 0.078, 0.102],
            [0.12, 0.195, 0.114],
          ],
          [
            [0.034, 0.077, 0.105],
            [0.132, 0.192, 0.119],
          ],
        ],
        0.092,
      ).rotateZ(a),
      0xb6c1ca,
    );
  }
  add(enamel, cylinder(0.072, 0.066, 0.081, 40), black);
  add(
    alloy,
    lathe(
      [
        [0.031, 0.106],
        [0.038, 0.106],
        [0.036, 0.113],
        [0.031, 0.114],
      ],
      32,
    ),
    silver,
  );
  for (let i = 0; i < 5; i++) {
    const a = (turn * (i + 0.5)) / 5;
    add(
      enamel,
      cylinder(0.012, 0.107, 0.005, 12).translate(0, 0.054, 0).rotateZ(a),
      shadow,
    );
    add(
      alloy,
      cylinder(0.008, 0.11, 0.008, 6).translate(0, 0.054, 0).rotateZ(a),
      0x949ba5,
    );
  }
  prototype.add(tyre(envMap));
  const paint = new T.MeshStandardMaterial({
    vertexColors: true,
    metalness: 0.41,
    roughness: 0.235,
    envMap,
  });
  const metal = paint.clone();
  metal.metalness = 0.78;
  metal.roughness = 0.28;
  prototype.add(new T.Mesh(mergeGeometries(enamel), paint));
  prototype.add(new T.Mesh(mergeGeometries(alloy), metal));
  const brake = new T.Mesh(mergeGeometries(fixed), paint);
  brake.name = "caliper";
  const cap = new T.Mesh(new T.CircleGeometry(0.032, 32), badge);
  cap.position.z = 0.115;
  prototype.add(cap);
  const wheels = new T.Group();
  wheels.name = "iX3 wheels";
  const assemblies: { pivot: T.Group; rolling: T.Group; side: number }[] = [];
  for (const side of [-1, 1])
    for (const z of axles) {
      const pivot = new T.Group();
      pivot.position.set(side * 0.81, radius, z);
      const rolling = prototype.clone();
      const caliper = brake.clone();
      if (side < 0) caliper.rotation.z = Math.PI;
      pivot.add(rolling, caliper);
      wheels.add(pivot);
      assemblies.push({ pivot, rolling, side });
    }

  function updateWheels(travel: number, curvature: number) {
    // Signed absolute distance keeps replay seeks and steering at rest stable.
    const spin = travel / (radius * modelScale);
    for (const { pivot, rolling, side } of assemblies) {
      // Ackermann about the rear axle. Right is +X and forward is -Z,
      // so positive curvature decreases yaw and tightens the right wheel.
      const steer =
        pivot.position.z === axles[0]
          ? Math.atan2(
              wheelbase * curvature,
              1 - pivot.position.x * modelScale * curvature,
            )
          : 0;
      pivot.rotation.y = (side * Math.PI) / 2 - steer;
      rolling.rotation.z = -side * spin;
    }
  }
  updateWheels(0, 0);
  return { wheels, updateWheels };
}
