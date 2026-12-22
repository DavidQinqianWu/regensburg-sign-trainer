import * as T from "three";
import type { Regensburg } from "#core/regensburg/city.ts";
import { createNamePlan, plateHeight, type NameBoard, type NamePole } from "#core/regensburg/nameSigns.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import type { LandmarkKind, SurroundingsSource } from "#core/regensburg/surroundings.ts";
import type { TileLayer } from "./tileLayer.ts";

// Street name signs and boards with the names of well-known places. A tile
// costs two draw calls: one for all lettering, one for poles and frames.
const pageWidth = 1024;
const pad = 4;
const plateBlue = "#1c4b9c";
// The traffic font has narrow letters. Browsers offer different ones.
const face = '"DIN Alternate", Bahnschrift, "Arial Narrow", "Liberation Sans Narrow", "Roboto Condensed", Arial, "Liberation Sans", sans-serif';

const tones: Record<LandmarkKind, string> = {
  supermarket: "#4d7a4a",
  fuel: "#8a5a2b",
  food: "#a2543c",
  shop: "#4b7f86",
  church: "#6d6480",
  school: "#97772a",
  health: "#4f8a72",
  public: "#59677a",
  hotel: "#80506c",
  culture: "#7a4a55",
  bus: "#59677a",
  station: "#59677a",
  sport: "#6e7f3c",
  bank: "#4f5f8f",
};
// White line drawings on a grid of 24 by 24.
const house = "M4 20V10L12 4L20 10V20ZM10 20V15A2 2 0 0 1 14 15V20";
const icons: Record<LandmarkKind, string> = {
  supermarket: "M2 4H5L8 15H18L21 7H6M9 19.5A.6 .6 0 1 0 9.1 19.5M17 19.5A.6 .6 0 1 0 17.1 19.5",
  fuel: "M5 21V4H14V21M3 21H16M7.5 7H11.5V11H7.5ZM14 12H17V18A1.5 1.5 0 0 0 20 18V9L17 6",
  food: "M7 3V21M4 3V8A3 3 0 0 0 10 8V3M17 21V3C14 5 13.5 10 14 13H17",
  shop: "M5 8H19L20 21H4ZM8.5 11V7A3.5 3.5 0 0 1 15.5 7V11",
  church: "M12 3V21M7 8.5H17",
  school: "M12 6C9 4 6 4 3 5V19C6 18 9 18 12 20C15 18 18 18 21 19V5C18 4 15 4 12 6ZV20",
  health: "M9.5 4H14.5V9.5H20V14.5H14.5V20H9.5V14.5H4V9.5H9.5Z",
  public: "M3 9L12 4L21 9ZM3 20H21M6 9V20M12 9V20M18 9V20",
  hotel: "M3 5V20M3 16H21V20M21 16V12A2 2 0 0 0 19 10H11V16M7 12.5A1.3 1.3 0 1 0 7.1 12.5",
  culture: "M4 4H20V15A8 6 0 0 1 4 15ZM8 9H10M14 9H16M8 14A5 4 0 0 0 16 14",
  bus: house,
  station: "M7 3H17V16H7ZM7 10H17M9 13H9.2M15 13H15.2M8 16L5 21M16 16L19 21",
  sport: "M12 3A9 9 0 1 0 12.1 3ZM12 8L16 11L14.5 15.5H9.5L8 11ZM12 3V8M16 11L20.5 9.5M14.5 15.5L17 19M9.5 15.5L7 19M8 11L3.5 9.5",
  bank: "M18 6A7 7 0 1 0 18 18M3 10.5H13M3 13.5H13",
};
const otherFaith = /islam|mosche|d[iî]t[iî]b|jüdisch|synagog|buddh/i;

type Label = { key: string; width: number; height: number; draw: (c: CanvasRenderingContext2D, w: number, h: number) => void; x: number; y: number };

// Narrow long words up to a point, then make them smaller.
function write(c: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, size: number, align: "left" | "center") {
  c.font = `700 ${size}px ${face}`;
  const natural = c.measureText(text).width;
  const narrow = Math.max(0.68, Math.min(1, width / natural));
  const small = Math.min(1, width / (natural * narrow));
  c.save();
  c.translate(x, y);
  c.scale(narrow * small, small);
  c.textAlign = align;
  c.textBaseline = "alphabetic";
  c.fillText(text, 0, size * 0.36);
  c.restore();
}
function drawIcon(c: CanvasRenderingContext2D, board: NameBoard, x: number, y: number, size: number) {
  const { kind, name } = board;
  c.fillStyle = tones[kind];
  c.fillRect(x, y, size, size);
  c.save();
  c.translate(x + size * 0.14, y + size * 0.14);
  c.scale((size * 0.72) / 24, (size * 0.72) / 24);
  c.strokeStyle = "#fff";
  c.lineWidth = 2.3;
  c.lineCap = c.lineJoin = "round";
  c.stroke(new Path2D(kind === "church" && otherFaith.test(name) ? house : icons[kind]));
  c.restore();
}

function streetLabel(name: string, width: number): Label {
  const height = 64;
  return {
    key: "street " + name,
    width: Math.round((width / plateHeight) * height),
    height,
    x: 0,
    y: 0,
    draw(c, w, h) {
      c.fillStyle = "#fff";
      c.fillRect(-pad, -pad, w + 2 * pad, h + 2 * pad);
      c.fillStyle = plateBlue;
      c.beginPath();
      c.roundRect(3, 3, w - 6, h - 6, 5);
      c.fill();
      c.fillStyle = "#fff";
      write(c, name, w / 2, h / 2, w - 24, 47, "center");
    },
  };
}
const stopDisc: Label = {
  key: "stop",
  width: 104,
  height: 104,
  x: 0,
  y: 0,
  draw(c, w) {
    const r = w / 2;
    for (const [radius, colour] of [
      [r, "#0b7a3e"],
      [r * 0.82, "#f8d31c"],
    ] as const) {
      c.fillStyle = colour;
      c.beginPath();
      c.arc(r, r, radius, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = "#0b7a3e";
    write(c, "H", r, r, w, w * 0.68, "center");
  },
};
function boardLabel(board: NameBoard, index: number): Label {
  const { mount, lines, width, height } = board;
  const scale = mount === "totem" ? 128 : 176;
  const paper = "#f5f2e8",
    ink = "#22282e";
  return {
    key: "board " + index,
    width: Math.round(width * scale),
    height: Math.round(height * scale),
    x: 0,
    y: 0,
    draw(c, w, h) {
      c.fillStyle = paper;
      c.fillRect(-pad, -pad, w + 2 * pad, h + 2 * pad);
      if (mount === "stop" || mount === "plate") {
        c.fillStyle = ink;
        return write(c, board.name, w / 2, h / 2, w - 12, h * 0.66, "center");
      }
      if (mount === "totem") {
        const size = h * 0.52;
        c.fillStyle = tones[board.kind];
        c.fillRect(-pad, -pad, w + 2 * pad, size + 14 + pad);
        drawIcon(c, board, (w - size) / 2, 7, size);
        c.fillStyle = ink;
        const step = (h - size - 14) / lines.length;
        return lines.forEach((line, k) => write(c, line, w / 2, size + 14 + step * (k + 0.5), w - 18, Math.min(70, step * 0.8), "center"));
      }
      drawIcon(c, board, -pad, -pad, h + 2 * pad);
      c.fillStyle = ink;
      const step = (h - 10) / lines.length;
      lines.forEach((line, k) => write(c, line, h + 12, 5 + step * (k + 0.5), w - h - 22, Math.min(54, step * 0.86), "left"));
    },
  };
}

// Rows of labels, tallest first, on one page for the tile.
function drawPage(labels: Label[]) {
  let x = 0,
    y = 0,
    row = 0;
  for (const label of labels.sort((a, b) => b.height - a.height)) {
    if (x + label.width + 2 * pad > pageWidth) [x, y, row] = [0, y + row, 0];
    [label.x, label.y] = [x + pad, y + pad];
    x += label.width + 2 * pad;
    row = Math.max(row, label.height + 2 * pad);
  }
  const canvas = document.createElement("canvas");
  canvas.width = pageWidth;
  canvas.height = y + row;
  const c = canvas.getContext("2d")!;
  for (const label of labels) {
    c.save();
    c.translate(label.x, label.y);
    label.draw(c, label.width, label.height);
    c.restore();
  }
  return canvas;
}

const unit = new T.BoxGeometry();
const steel = 0x8e979b,
  frame = 0x59616a;

export function createNameBoards(map: Regensburg, source: SurroundingsSource): TileLayer {
  const plan = createNamePlan(map, source);
  const hardware = new T.MeshLambertMaterial();
  const matrix = new T.Matrix4(),
    turn = new T.Quaternion(),
    up = new T.Vector3(0, 1, 0),
    place = new T.Vector3(),
    size = new T.Vector3(),
    colour = new T.Color();

  return (group, i, j) => {
    const found = plan.tile(i, j);
    if (!found || !(found.poles.length || found.boards.length)) return;
    const [ox, oz] = [i * tileSize, j * tileSize];
    const labels = new Map<string, Label>();
    const label = (made: Label) => {
      if (!labels.has(made.key)) labels.set(made.key, made);
      return labels.get(made.key)!;
    };
    const quads: { label: Label; at: [number, number, number]; yaw: number; w: number; h: number }[] = [];
    const boxes: { at: [number, number, number]; yaw: number; size: [number, number, number]; colour: number }[] = [];
    // A panel that can be read from the front and from behind.
    function panel(made: Label, [x, y, z]: [number, number, number], yaw: number, w: number, h: number, depth: number) {
      for (const [heading, side] of [
        [yaw, -1],
        [yaw + Math.PI, 1],
      ] as const)
        quads.push({ label: made, at: [x + Math.sin(yaw) * depth * side, y, z - Math.cos(yaw) * depth * side], yaw: heading, w, h });
    }
    const box = (at: [number, number, number], yaw: number, size: [number, number, number], colour: number) => boxes.push({ at, yaw, size, colour });
    // Poles reach into the ground, which is never quite level.
    const post = (x: number, y: number, z: number, height: number, thick: number, tone = steel) => box([x, y + (height - 0.8) / 2, z], 0, [thick, height + 0.8, thick], tone);

    function street({ p, y, plates }: NamePole) {
      const [x, z] = [p[0] - ox, p[1] - oz];
      post(x, y, z, Math.max(...plates.map((q) => q.up)) + plateHeight / 2 + 0.05, 0.065);
      for (const { name, yaw, width, up } of plates) {
        const out = 0.04 + width / 2;
        const at: [number, number, number] = [x + Math.sin(yaw) * out, y + up, z - Math.cos(yaw) * out];
        panel(label(streetLabel(name, width)), at, yaw - Math.PI / 2, width, plateHeight, 0.014);
        box(at, yaw - Math.PI / 2, [width, plateHeight, 0.02], 0xc9ced2);
      }
    }
    function landmark(board: NameBoard, index: number) {
      const { p, y, yaw, mount, width, height, up } = board;
      const [x, z] = [p[0] - ox, p[1] - oz];
      const beside = (right: number, h: number): [number, number, number] => [x + Math.cos(yaw) * right, y + h, z + Math.sin(yaw) * right];
      const text = label(boardLabel(board, index));
      if (mount === "stop" || mount === "plate") {
        if (mount === "stop") {
          post(x, y, z, 3.05, 0.07);
          panel(label(stopDisc), beside(0, 2.72), yaw, 0.62, 0.62, 0.05);
        }
        const at = beside(width / 2 - 0.12, up);
        panel(text, at, yaw, width, height, 0.052);
        return void box(at, yaw, [width + 0.03, height + 0.03, 0.09], frame);
      }
      const thick = mount === "totem" ? 0.22 : 0.09;
      const middle = beside(0, up);
      panel(text, middle, yaw, width, height, thick / 2 + 0.006);
      box(middle, yaw, [width + 0.07, height + 0.07, thick], frame);
      if (mount === "totem" || mount === "posts")
        for (const side of [-1, 1]) {
          const [a, , b] = beside(side * (width / 2 - 0.12), 0);
          post(a, y, b, up - height / 2 + 0.1, mount === "totem" ? 0.14 : 0.07, frame);
        }
      // Long enough to end inside the wall.
      if (mount === "bracket") for (const h of [-0.2, 0.2]) box(beside(width / 2 + 0.17, up + h), yaw, [0.5, 0.05, 0.05], frame);
    }
    found.poles.forEach(street);
    found.boards.forEach(landmark);

    const canvas = drawPage([...labels.values()]);
    const positions = new Float32Array(quads.length * 12),
      uv = new Float32Array(quads.length * 8),
      index: number[] = [];
    quads.forEach(({ label: q, at: [x, y, z], yaw, w, h }, k) => {
      const [dx, dz] = [(Math.cos(yaw) * w) / 2, (Math.sin(yaw) * w) / 2];
      const [u0, u1] = [q.x / canvas.width, (q.x + q.width) / canvas.width];
      const [v0, v1] = [1 - (q.y + q.height) / canvas.height, 1 - q.y / canvas.height];
      positions.set([x - dx, y - h / 2, z - dz, x + dx, y - h / 2, z + dz, x + dx, y + h / 2, z + dz, x - dx, y + h / 2, z - dz], k * 12);
      uv.set([u0, v0, u1, v0, u1, v1, u0, v1], k * 8);
      index.push(...[0, 1, 2, 2, 3, 0].map((n) => k * 4 + n));
    });
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new T.BufferAttribute(uv, 2));
    geometry.setIndex(index);
    const page = new T.CanvasTexture(canvas);
    page.colorSpace = T.SRGBColorSpace;
    page.anisotropy = 16;
    const material = new T.MeshBasicMaterial({ map: page, alphaTest: 0.5 });
    // The tile only disposes the geometry. The page belongs to it alone.
    geometry.addEventListener("dispose", () => {
      page.dispose();
      material.dispose();
    });
    group.add(new T.Mesh(geometry, material));

    const mesh = new T.InstancedMesh(unit, hardware, boxes.length);
    boxes.forEach((b, k) => {
      mesh.setMatrixAt(k, matrix.compose(place.set(...b.at), turn.setFromAxisAngle(up, -b.yaw), size.set(...b.size)));
      mesh.setColorAt(k, colour.set(b.colour));
    });
    mesh.castShadow = true;
    group.add(mesh);
  };
}
