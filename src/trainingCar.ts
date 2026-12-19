import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { CAR_LENGTH } from "./config.ts";

type XYZ = [number, number, number];
type Section = [height: number, halfWidth: number, nose: number, tail: number];

// Cross sections go around the car from the centre of the tailgate. Local -Z
// is forward. Each corner has a short chamfer and the sides flare at the belt.
function contour([y, w, front, rear]: Section): XYZ[] {
  const side: XYZ[] = [
    [w * 0.72, y, rear],
    [w * 0.9, y, rear - 0.035],
    [w * 0.985, y, rear - 0.13],
    [w, y, rear - 0.35],
    [w, y, front + 0.46],
    [w * 0.975, y, front + 0.17],
    [w * 0.88, y, front + 0.05],
    [w * 0.64, y, front],
  ];
  return [...side, ...side.toReversed().map(([x, y, z]): XYZ => [-x, y, z])];
}

// Draw labels locally so the car also works in a fully offline build.
function decal(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext("2d")!);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return new T.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
  });
}

export function createTrainingCar() {
  const car = new T.Group();
  // X3 G45 reference envelope 4.755 x 1.920 m, wheelbase 2.865 m.
  // Keep the existing driving model's bumper position by scaling uniformly.
  car.scale.setScalar(CAR_LENGTH / 4.755);
  const blue = 0x1465b3,
    deep = 0x0c4588,
    highlight = 0x3387d2,
    trim = 0x131a25,
    glass = 0x14293e,
    silver = 0xb3c3cf;
  const parts: T.BufferGeometry[] = [];
  function fixed(geo: T.BufferGeometry, color: number) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.deleteAttribute("uv");
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    const c = new T.Color(color);
    const colors = new T.BufferAttribute(
      new Float32Array(g.getAttribute("position").count * 3),
      3,
    );
    for (let i = 0; i < colors.count; i++) colors.setXYZ(i, c.r, c.g, c.b);
    g.setAttribute("color", colors);
    parts.push(g);
  }
  function box(
    color: number,
    pos: XYZ,
    size: XYZ,
    radius = 0,
    rotation: XYZ = [0, 0, 0],
  ) {
    const g = radius
      ? new RoundedBoxGeometry(...size, 1, radius)
      : new T.BoxGeometry(...size);
    fixed(
      g
        .rotateX(rotation[0])
        .rotateY(rotation[1])
        .rotateZ(rotation[2])
        .translate(...pos),
      color,
    );
  }
  // Loft the bumper, shoulders, glazing and roof into a single silhouette.
  let previous = contour([0.225, 0.82, -2.16, 2.18]);
  function band(color: number, section: Section, windows = false) {
    const next = contour(section);
    const vertices: number[] = [],
      posts: number[] = [];
    for (const [i, a] of previous.entries()) {
      const j = (i + 1) % next.length;
      // Form the A and D pillars out of the corner faces of the glass.
      const corner = Math.min(i, previous.length - 2 - i);
      const target =
        windows && (corner === 2 || corner === 4) ? posts : vertices;
      target.push(
        ...a,
        ...previous[j]!,
        ...next[j]!,
        ...a,
        ...next[j]!,
        ...next[i]!,
      );
    }
    for (const [faces, paint] of [
      [vertices, color],
      [posts, blue],
    ] as const) {
      if (!faces.length) continue;
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(faces, 3));
      fixed(g, paint);
    }
    previous = next;
  }
  band(trim, [0.34, 0.922, -2.32, 2.33]);
  band(0x243043, [0.48, 0.935, -2.36, 2.3775]);
  band(deep, [0.56, 0.95, -2.3775, 2.3775]);
  band(blue, [0.67, 0.954, -2.36, 2.35]);
  band(highlight, [0.71, 0.949, -2.35, 2.31]);
  band(blue, [0.91, 0.96, -2.29, 2.3]);
  band(blue, [1.055, 0.946, -2.22, 2.27]);
  band(highlight, [1.117, 0.9, -1.34, 2.235]);
  band(deep, [1.14, 0.883, -1.265, 2.21]);
  band(trim, [1.166, 0.874, -1.23, 2.19]);
  band(glass, [1.365, 0.816, -0.9, 2.029], true);
  band(0x1d3a53, [1.543, 0.764, -0.605, 1.885], true);
  band(trim, [1.575, 0.748, -0.56, 1.85]);
  band(blue, [1.616, 0.707, -0.5, 1.78]);
  box(blue, [0, 1.604, 0.635], [1.408, 0.067, 2.32], 0.033);
  box(0x10243a, [0, 1.637, 0.475], [1.21, 0.016, 1.78], 0.008);
  box(0x34516a, [0, 1.646, 0.28], [1.204, 0.008, 0.021]);
  box(blue, [0, 1.635, 1.51], [0.068, 0.115, 0.19], 0.032, [0.36, 0, 0]);
  // Roof spoiler, window wiper and satin lower valance.
  box(trim, [0, 1.555, 1.89], [1.52, 0.066, 0.245], 0.032);
  box(blue, [0, 1.6, 1.86], [1.562, 0.065, 0.3], 0.032);
  box(trim, [-0.213, 1.215, 2.163], [0.53, 0.022, 0.035], 0.01, [0, 0, -0.045]);
  box(trim, [0, 0.422, 2.352], [1.24, 0.148, 0.05], 0.025);
  box(silver, [0, 0.38, 2.357], [1.12, 0.059, 0.038], 0.017);
  box(trim, [0, 0.408, -2.337], [1.32, 0.128, 0.052], 0.026);
  for (const s of [-1, 1]) {
    box(trim, [s * 0.637, 1.646, 0.65], [0.05, 0.043, 2.13], 0.02);
    // Window dividers, flush handles and mirrors.
    box(trim, [s * 0.817, 1.37, 0.13], [0.044, 0.43, 0.115], 0, [
      0,
      0,
      s * 0.27,
    ]);
    box(trim, [s * 0.817, 1.37, 1.09], [0.04, 0.438, 0.064], 0, [
      -0.18,
      0,
      s * 0.27,
    ]);
    for (const z of [0.06, 1.046]) {
      box(deep, [s * 0.953, 1.007, z], [0.02, 0.049, 0.169], 0.009);
      box(highlight, [s * 0.962, 1.019, z], [0.011, 0.023, 0.158]);
    }
    box(trim, [s * 0.902, 1.144, -0.805], [0.18, 0.075, 0.09], 0.03);
    box(blue, [s * 0.963, 1.205, -0.81], [0.205, 0.125, 0.202], 0.055);
    box(trim, [s * 0.969, 1.207, -0.717], [0.17, 0.094, 0.035], 0.017);
    box(silver, [s * 0.971, 1.209, -0.696], [0.14, 0.07, 0.009], 0.004);
    box(trim, [s * 0.925, 0.313, 0], [0.045, 0.098, 2.12], 0.02);
    for (const z of [-1.485, 1.38]) {
      const axle = (radius: number, depth: number, x: number, color: number) =>
        fixed(
          new T.CylinderGeometry(radius, radius, depth, 28)
            .rotateZ(Math.PI / 2)
            .translate(s * x, 0.365, z),
          color,
        );
      // Flat black wheel well set behind the alloy.
      fixed(
        new T.RingGeometry(0.35, 0.419, 28, 1, -0.12, Math.PI + 0.24)
          .rotateY((s * Math.PI) / 2)
          .translate(s * 0.959, 0.365, z),
        trim,
      );
      axle(0.365, 0.25, 0.835, 0x10141b);
      axle(0.246, 0.009, 0.955, silver);
      axle(0.222, 0.008, 0.959, trim);
      for (let i = 0; i < 5; i++)
        box(silver, [s * 0.965, 0.365, z], [0.011, 0.461, 0.032], 0, [
          (i * Math.PI) / 5,
          0,
          0,
        ]);
      axle(0.065, 0.017, 0.962, 0x263953);
    }
    // Paired grille and angular running lights.
    const rake: XYZ = [0.25, 0, 0];
    box(silver, [s * 0.222, 0.83, -2.306], [0.434, 0.369, 0.05], 0.024, rake);
    box(trim, [s * 0.222, 0.83, -2.327], [0.393, 0.328, 0.017], 0.008, rake);
    for (let i = 0; i < 5; i++)
      box(
        0x657185,
        [s * (0.093 + i * 0.064), 0.83, -2.337],
        [0.013, 0.29, 0.007],
        0,
        rake,
      );
    box(trim, [s * 0.646, 0.942, -2.265], [0.408, 0.123, 0.105], 0.05, [
      0,
      -s * 0.16,
      0,
    ]);
    box(0xe4f6ff, [s * 0.644, 0.944, -2.32], [0.349, 0.028, 0.012], 0, [
      0,
      -s * 0.16,
      0,
    ]);
    box(0xdf1731, [s * 0.74, 0.548, 2.361], [0.194, 0.036, 0.023], 0.011, [
      0,
      s * 0.19,
      0,
    ]);
    box(silver, [s * 0.612, 0.42, 2.361], [0.158, 0.059, 0.03], 0.015, [
      0,
      0,
      s * 0.535,
    ]);
    box(0x080c14, [s * 0.744, 0.419, 2.348], [0.126, 0.12, 0.038], 0.016, [
      0,
      s * 0.2,
      s * 0.2,
    ]);
    // Tail lamp housings wrap around the chamfer onto the wings.
    box(trim, [s * 0.899, 1.018, 2.175], [0.085, 0.146, 0.26], 0.034, [
      0,
      -s * 0.235,
      0,
    ]);
    box(0xa30927, [s * 0.94, 1.057, 2.123], [0.027, 0.026, 0.172], 0.012, [
      0,
      -s * 0.185,
      0,
    ]);
  }
  const body = new T.Mesh(
    mergeGeometries(parts),
    new T.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.16,
      roughness: 0.5,
    }),
  );
  car.add(body);

  function sticker(
    mat: T.MeshBasicMaterial,
    w: number,
    h: number,
    y: number,
    z: number,
  ) {
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), mat);
    mesh.position.set(0, y, z);
    car.add(mesh);
    return mesh;
  }
  const badges = decal(1024, 176, (ctx) => {
    ctx.fillStyle = "#e4edf4";
    ctx.font = "italic bold 75px Arial";
    ctx.fillText("X3", 36, 145);
    ctx.font = "italic bold 41px Arial";
    ctx.fillText("xDrive", 852, 130);
    ctx.translate(512, 68);
    for (const [r, fill] of [
      [61, "#cad5de"],
      [56, "#09131f"],
      [40, "white"],
    ] as const) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.fillStyle = "#1486dc";
    for (const start of [0, Math.PI]) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 39, start, start + Math.PI / 2);
      ctx.fill();
    }
  });
  sticker(badges, 1.42, 0.244, 0.837, 2.323);
  const plate = decal(512, 112, (ctx) => {
    ctx.fillStyle = "#111923";
    ctx.fillRect(0, 0, 512, 112);
    ctx.fillStyle = "#f8fbff";
    ctx.fillRect(6, 6, 500, 100);
    ctx.fillStyle = "#0554bb";
    ctx.fillRect(6, 6, 50, 100);
    ctx.fillStyle = "white";
    ctx.font = "bold 33px Arial";
    ctx.fillText("D", 18, 96);
    ctx.fillStyle = "#121a25";
    ctx.font = "bold 88px Arial";
    ctx.fillText("R • ST 26", 74, 88, 413);
  });
  sticker(plate, 0.582, 0.127, 0.607, 2.372).rotation.x = -0.19;
  const stop = new T.MeshBasicMaterial();
  const amber = new T.MeshBasicMaterial({ color: 0xffae00 });
  function lamp(
    group: T.Group,
    material: T.Material,
    pos: XYZ,
    size: XYZ,
    angle = 0,
  ) {
    const mesh = new T.Mesh(
      new RoundedBoxGeometry(...size, 1, 0.012),
      material,
    );
    mesh.position.set(...pos);
    mesh.rotation.z = angle;
    group.add(mesh);
  }
  const housing = new T.MeshBasicMaterial({ color: 0x23162a });
  const brakeStrip = new T.MeshBasicMaterial();
  lamp(car, brakeStrip, [0, 1.555, 2.016], [0.745, 0.044, 0.014]);
  const indicators = [-1, 1].map((s) => {
    const signal = new T.Group();
    car.add(signal);
    lamp(
      car,
      housing,
      [s * 0.593, 1.001, 2.285],
      [0.608, 0.171, 0.061],
      s * 0.06,
    );
    lamp(car, stop, [s * 0.588, 1.045, 2.319], [0.548, 0.037, 0.021], s * 0.06);
    lamp(car, stop, [s * 0.773, 0.991, 2.322], [0.048, 0.15, 0.02], -s * 0.54);
    lamp(car, stop, [s * 0.645, 0.931, 2.323], [0.21, 0.032, 0.018], s * 0.02);
    lamp(
      signal,
      amber,
      [s * 0.632, 0.99, 2.341],
      [0.496, 0.067, 0.022],
      s * 0.06,
    );
    lamp(signal, amber, [s * 0.981, 1.185, -0.685], [0.146, 0.035, 0.01]);
    return signal;
  });
  const shadow = sticker(
    decal(128, 256, (ctx) => {
      ctx.translate(64, 128);
      ctx.scale(1, 2);
      const gradient = ctx.createRadialGradient(0, 0, 25, 0, 0, 64);
      gradient.addColorStop(0, "#070b15ec");
      gradient.addColorStop(0.55, "#070b15aa");
      gradient.addColorStop(1, "#070b1500");
      ctx.fillStyle = gradient;
      ctx.fillRect(-64, -64, 128, 128);
    }),
    2.82,
    5.86,
    0.066,
    0,
  );
  shadow.rotation.x = -Math.PI / 2;
  return {
    car,
    updateLights(braking: boolean, blink: number) {
      stop.color.set(braking ? 0xff453a : 0xd30929);
      brakeStrip.color.set(braking ? 0xff3430 : 0x691125);
      indicators.forEach((lamp, i) => (lamp.visible = blink === i * 2 - 1));
    },
  };
}
