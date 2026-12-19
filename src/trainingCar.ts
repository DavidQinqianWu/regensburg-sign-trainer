import * as T from "three";
import { createWheels } from "./ix3/wheels.ts";
import { createCoachwork, sides, pi, type Point } from "./ix3/mesh.ts";
import { body, endZ, modelScale } from "./ix3/body.ts";
import { cabin } from "./ix3/cabin.ts";
import { fascia } from "./ix3/fascia.ts";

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
  return new T.MeshBasicMaterial({ map: texture, alphaTest: 0.1 });
}

function emblem() {
  return decal(256, 256, (ctx) => {
    ctx.translate(128, 128);
    for (const [color, r] of [
      ["#31aafb", 127],
      ["#e1e3e5", 120],
      ["#0b0f18", 111],
      ["#e7ebef", 79],
    ] as const) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, 2 * pi);
      ctx.fill();
    }
    ctx.fillStyle = "#0c88cf";
    for (const a of [0, pi]) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 76, a, a + pi / 2);
      ctx.fill();
    }
    ctx.fillStyle = "white";
    ctx.font = "bold 27px Arial";
    ctx.textAlign = "center";
    ctx.rotate(-0.66);
    for (const letter of "BMW") {
      ctx.fillText(letter, 0, -85);
      ctx.rotate(0.66);
    }
  });
}

function plate() {
  return decal(520, 110, (ctx) => {
    ctx.fillStyle = "#14171d";
    ctx.fillRect(0, 0, 520, 110);
    ctx.fillStyle = "#fafafa";
    ctx.fillRect(4, 4, 512, 102);
    ctx.fillStyle = "#053aa0";
    ctx.fillRect(4, 4, 47, 102);
    ctx.fillStyle = "white";
    ctx.font = "bold 34px Arial";
    ctx.fillText("D", 15, 95);
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = "#ffdc41";
      ctx.beginPath();
      ctx.arc(
        27 + 14 * Math.cos((i * pi) / 6),
        31 + 14 * Math.sin((i * pi) / 6),
        1.6,
        0,
        pi * 2,
      );
      ctx.fill();
    }
    ctx.fillStyle = "#0c0d0e";
    ctx.font = "bold 96px Arial";
    ctx.fillText("R", 71, 91);
    ctx.fillText("ST  26 E", 199, 91, 297);
    for (const [y, color] of [
      [31, "#70a6ac"],
      [77, "#d7d1bb"],
    ] as const) {
      ctx.beginPath();
      ctx.arc(166, y, 17, 0, 2 * pi);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(166, y, 11, 0, 2 * pi);
      ctx.stroke();
    }
  });
}

function contactShadow() {
  const mat = decal(256, 512, (ctx) => {
    ctx.filter = "blur(19px)";
    ctx.fillStyle = "#1818209a";
    ctx.fillRect(42, 60, 172, 392);
    ctx.filter = "blur(7px)";
    ctx.fillStyle = "#0f1117b8";
    ctx.fillRect(58, 72, 140, 369);
    for (const x of [55, 201])
      for (const y of [126, 376]) {
        ctx.beginPath();
        ctx.ellipse(x, y, 17, 29, 0, 0, 2 * pi);
        ctx.fill();
      }
  });
  mat.transparent = true;
  mat.depthWrite = false;
  mat.alphaTest = 0;
  return mat;
}

function createDecals() {
  const name = decal(256, 96, (ctx) => {
    ctx.font = "italic bold 90px Arial";
    ctx.fillStyle = "#232732";
    ctx.fillText("iX3", 44, 83);
    ctx.fillStyle = "#f9fbff";
    ctx.fillText("iX3", 41, 79);
    ctx.fillStyle = "#009fff";
    ctx.fillRect(55, 14, 16, 12);
  });
  return {
    badge: emblem(),
    registration: plate(),
    name,
    shadow: contactShadow(),
  };
}

export function createTrainingCar(
  view: "drive" | "showroom" = "drive",
  decals = createDecals(),
) {
  // First-generation iX3. Model in metres, forward along -Z. Scale every
  // component together so the bumpers stay at the examiner's stop offsets.
  const car = new T.Group();
  car.name = "BMW iX3 · 2021";
  car.scale.setScalar(modelScale);
  const m = createCoachwork(view === "showroom");
  body(m);
  cabin(m);
  fascia(m);
  const { badge, registration, name, shadow } = decals;
  const { wheels, updateWheels } = createWheels(m.env, badge);
  car.add(wheels);
  function sticker(
    mat: T.Material,
    w: number,
    h: number,
    position: Point,
    rx = 0,
    ry = 0,
  ) {
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), mat);
    mesh.position.set(...position);
    mesh.rotation.set(rx, ry, 0, "YXZ");
    car.add(mesh);
  }
  for (const s of sides) {
    const y = s === 1 ? 0.731 : 0.539;
    const z = s === 1 ? 2.301 : -2.367;
    m.box(m.rubber, [0, y, z - 0.013 * s], [0.536, 0.124, 0.024], 0.009);
    sticker(registration, 0.52, 0.11, [0, y, z], 0, s === 1 ? 0 : pi);
  }
  sticker(badge, 0.094, 0.094, [0, 0.949, -2.16], -1.34, pi);
  sticker(badge, 0.098, 0.098, [0, 1.005, 2.31], -0.21);
  sticker(
    name,
    0.19,
    0.071,
    [-0.551, 0.799, endZ(1, 0.551, 0.799) + 0.013],
    0,
    -0.224,
  );
  sticker(
    shadow,
    2.85,
    5.86,
    [0, view === "showroom" ? 0.001 : 0.059, 0],
    -pi / 2,
  );
  m.mount(car);

  m.brake.name = "brake";
  m.reverse.name = "reverse";
  m.indicators[0]!.name = "left";
  m.indicators[1]!.name = "right";
  function updateLights(braking: boolean, blink: number, reversing = false) {
    m.reverse.visible = reversing;
    m.red.color.set(braking ? 0xff3d28 : 0xd70620);
    m.brake.color.set(braking ? 0xff3624 : 0x810618);
    m.indicators.forEach((lamp, i) => (lamp.visible = blink === i * 2 - 1));
  }
  updateLights(false, 0);
  return { car, updateLights, updateWheels };
}
