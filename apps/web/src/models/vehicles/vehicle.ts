import * as T from "three";
import {
  finish,
  glass,
  parts,
  pi,
  rubber,
  sides,
  silver,
  type Point,
} from "../parts.ts";

function wheel(radius: number, width: number) {
  const rim = new T.Group(),
    m = parts();
  // Build one outward-facing unit wheel. All axles share its geometry.
  const half = width / (2 * radius);
  m.rod(rubber, [-half + 0.06, 0, 0], [half - 0.06, 0, 0], 1);
  m.ring(rubber, [half - 0.06, 0, 0], 0.93, 0.07);
  m.ring(rubber, [-half + 0.06, 0, 0], 0.93, 0.07);
  m.rod(rubber, [half - 0.07, 0, 0], [half, 0, 0], 0.94, 0.83);
  m.ring(silver, [half, 0, 0], 0.67, 0.048);
  m.rod(finish(0x424953), [half, 0, 0], [half + 0.01, 0, 0], 0.63);
  m.rod(silver, [half, 0, 0], [half + 0.083, 0, 0], 0.26, 0.205);
  for (let i = 0; i < 8; i++) {
    const a = (pi * i) / 4;
    m.box(
      silver,
      [half + 0.023, 0.45 * Math.cos(a), 0.45 * Math.sin(a)],
      [0.077, 0.501, 0.115],
      0.018,
      [a, 0, 0],
    );
    m.rod(
      rubber,
      [half + 0.075, 0.139 * Math.cos(a), 0.139 * Math.sin(a)],
      [half + 0.096, 0.139 * Math.cos(a), 0.139 * Math.sin(a)],
      0.027,
    );
  }
  m.mount(rim);
  rim.scale.setScalar(radius);
  return rim;
}

export function vehicle(
  name: string,
  width: number,
  radius: number,
  axles: number[],
) {
  const body = new T.Group(),
    m = parts();
  body.name = name;
  const tireWidth = radius * 0.65;
  const prototype = wheel(radius, tireWidth);
  const wheels: T.Group[] = [];
  for (const z of axles)
    for (const s of sides) {
      const pivot = new T.Group();
      pivot.position.set(s * (width / 2 - tireWidth / 2 - 0.022), radius, z);
      const tire = prototype.clone();
      if (s < 0) tire.rotation.y = pi;
      pivot.add(tire);
      body.add(pivot);
      wheels.push(pivot);
      m.rod(
        rubber,
        [0, radius, z],
        [s * (width / 2 - tireWidth * 0.7), radius, z],
        radius * 0.26,
      );
    }
  function rotateWheels(
    pivots: T.Object3D[],
    travel: number,
    curvature: number,
  ) {
    for (const pivot of pivots) {
      const wheelbase = axles[1]! - axles[0]!;
      pivot.rotation.y =
        pivot.position.z === axles[0]
          ? -Math.atan2(wheelbase * curvature, 1 - pivot.position.x * curvature)
          : 0;
      pivot.children[0]!.rotation.x = -travel / radius;
    }
  }

  // The side outline runs from the front sill over the roof to the rear sill.
  // Cut the arches into the lower edge so the tyres can actually sit inside.
  function shell(
    mat: T.Material,
    outline: [number, number][],
    bevel: number,
    arches = axles,
  ) {
    const shape = new T.Shape();
    const [start, floor] = outline[0]!;
    shape.moveTo(start, floor);
    for (const [z, y] of outline.slice(1)) shape.lineTo(z, y);
    for (const z of [...arches].reverse()) {
      const r = radius + bevel + 0.045;
      shape.lineTo(z + r, floor);
      shape.lineTo(z + r, radius);
      shape.absarc(z, radius, r, 0, pi, false);
      shape.lineTo(z - r, floor);
    }
    shape.closePath();
    const depth = width - 2 * bevel;
    m.add(
      mat,
      new T.ExtrudeGeometry(shape, {
        depth,
        bevelSegments: 3,
        bevelSize: bevel,
        bevelThickness: bevel,
        curveSegments: 12,
      })
        .rotateY(-pi / 2)
        .translate(depth / 2, 0, 0),
    );
  }
  function mirror(x: number, y: number, z: number, tall = false) {
    for (const s of sides) {
      m.rod(
        rubber,
        [s * (x - 0.06), y - 0.07, z],
        [s * (x + 0.142), y, z],
        0.024,
      );
      m.box(
        rubber,
        [s * (x + 0.163), y, z],
        [0.2, tall ? 0.396 : 0.113, 0.134],
        0.046,
      );
      m.box(
        glass,
        [s * (x + 0.163), y, z + 0.065],
        [0.168, tall ? 0.35 : 0.088, 0.012],
        0.006,
      );
    }
  }

  // Decals are generated locally. Keep the underlying panel in headless builds.
  function label(
    text: string,
    center: Point,
    w: number,
    h: number,
    angle: number,
    bg: string,
    ink: string,
  ) {
    if (typeof document === "undefined") return;
    const canvas = document.createElement("canvas");
    canvas.height = 96;
    canvas.width = Math.round((96 * w) / h);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, 96);
    ctx.font = "bold 76px Arial";
    ctx.textAlign = "center";
    ctx.fillStyle = ink;
    ctx.fillText(text, canvas.width / 2, 75, canvas.width * 0.91);
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    const panel = new T.Mesh(
      new T.PlaneGeometry(w, h),
      new T.MeshBasicMaterial({ map }),
    );
    panel.position.set(...center);
    panel.rotation.y = angle;
    body.add(panel);
    return panel;
  }
  function plate(y: number, z: number) {
    const s = Math.sign(z);
    m.box(rubber, [0, y, z], [0.54, 0.136, 0.024]);
    label(
      "R • ST 24",
      [0, y, z + s * 0.013],
      0.516,
      0.109,
      s < 0 ? pi : 0,
      "#f5f6f1",
      "#191e25",
    );
    m.box(
      finish(0x194799),
      [-s * 0.238, y, z + s * 0.014],
      [0.039, 0.109, 0.004],
      0,
    );
  }
  const brake = new T.MeshBasicMaterial();
  const reverse = new T.MeshBasicMaterial({ color: 0xffffff });
  const signals = sides.map(() => new T.MeshBasicMaterial({ color: 0xffa000 }));
  brake.name = "brake";
  reverse.name = "reverse";
  signals[0]!.name = "left";
  signals[1]!.name = "right";
  function lights(
    front: number,
    rear: number,
    y: number,
    x: number,
    backY = y,
  ) {
    const lens = finish(0x960c22, 0.28);
    const led = new T.MeshBasicMaterial({ color: 0xf4ffff });
    sides.forEach((s, i) => {
      // Side repeater stays visible to crossing traffic during the turn.
      m.box(
        signals[i]!,
        [
          s * (width / 2 + 0.006),
          radius * 2 + 0.095,
          axles[0]! + radius + 0.19,
        ],
        [0.024, 0.066, 0.17],
      );
      for (const end of sides) {
        const z = end < 0 ? front : rear;
        const height = end < 0 ? y : backY;
        m.box(
          end < 0 ? rubber : lens,
          [s * x, height, z],
          [0.475, 0.164, 0.066],
          0.032,
        );
        m.box(
          end < 0 ? led : brake,
          [s * (x - 0.043), height + 0.02, z + 0.032 * end],
          [0.315, 0.058, 0.018],
        );
        m.box(
          end < 0 ? silver : reverse,
          [s * (x - 0.043), height - 0.038, z + 0.032 * end],
          [0.24, 0.026, 0.018],
        );
        m.box(
          signals[i]!,
          [s * (x + 0.153), height, z + 0.039 * end],
          [0.16, 0.134, 0.02],
        );
      }
    });
  }
  function animate(
    body: T.Group,
    pivots: T.Object3D[],
    brake: T.MeshBasicMaterial,
    signals: T.MeshBasicMaterial[],
    reverse: T.MeshBasicMaterial,
  ) {
    function updateLights(
      braking: boolean,
      indicator: number,
      reversing = false,
    ) {
      brake.color.setHex(braking ? 0xff3726 : 0xb71626);
      signals.forEach((signal, i) => (signal.visible = indicator === sides[i]));
      reverse.visible = reversing;
    }
    updateLights(false, 0);
    return {
      body,
      updateLights,
      updateMotion: (travel: number, curvature: number) =>
        rotateWheels(pivots, travel, curvature),
    };
  }
  function build() {
    m.mount(body);
    return animate(body, wheels, brake, signals, reverse);
  }
  // Share the meshes' geometry, decals and fixed materials. Each car needs
  // its own wheel transforms, paint and lamps, including during replay.
  function copy(paint: T.MeshStandardMaterial) {
    const clone = body.clone();
    const pivots = wheels.map((w) => clone.children[body.children.indexOf(w)]!);
    const mutable = new Map<T.Material, T.Material>();
    function duplicate<M extends T.Material>(material: M) {
      const instance = material.clone();
      mutable.set(material, instance);
      return instance;
    }
    const model = animate(
      clone,
      pivots,
      duplicate(brake),
      signals.map(duplicate),
      duplicate(reverse),
    );
    const color = duplicate(paint);
    clone.traverse((part) => {
      if (part instanceof T.Mesh && mutable.has(part.material))
        part.material = mutable.get(part.material);
    });
    return { ...model, paint: color };
  }
  return { ...m, shell, mirror, plate, label, lights, brake, build, copy };
}
