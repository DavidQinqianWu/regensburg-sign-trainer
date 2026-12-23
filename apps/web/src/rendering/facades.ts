import * as T from "three";
import { baysPerRow, facadeRows, facadeSize, panels, rowNames, rowTop, type Row } from "#core/regensburg/facade.ts";

// Walls are painted once for the whole town. The colour of the plaster comes
// from each house, but frames, shutters and shop fronts keep their own, and
// glass reflects the sky. Transparency has no other use here, so it says
// which is which.
const plaster = 255,
  own = 128,
  curtain = 64,
  glass = 0;

const bay = facadeSize / baysPerRow;

function paint() {
  const sheets = [0, 1].map(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = facadeSize;
    return canvas.getContext("2d", { willReadFrequently: true })!;
  }) as [CanvasRenderingContext2D, CanvasRenderingContext2D];
  const [c, m] = sheets;
  c.fillStyle = m.fillStyle = "#fff";
  c.fillRect(0, 0, facadeSize, facadeSize);
  m.fillRect(0, 0, facadeSize, facadeSize);
  let seed = 7;
  const chance = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >>> 8) / 0x7fffff;

  const part = (what: number, x: number, y: number, w: number, h: number) => {
    m.fillStyle = `rgb(${what},${what},${what})`;
    m.fillRect(x, y, w, h);
  };
  const rect = (colour: string | CanvasGradient, x: number, y: number, w: number, h: number, what = own) => {
    c.fillStyle = colour;
    c.fillRect(x, y, w, h);
    part(what, x, y, w, h);
  };
  // Shade and dirt darken what is there and change nothing else.
  const dim = (strength: number, x: number, y: number, w: number, h: number) => {
    c.fillStyle = `rgba(30,24,16,${strength})`;
    c.fillRect(x, y, w, h);
  };
  function fade(from: number, to: number, x: number, y: number, w: number, h: number, sideways = false) {
    const g = c.createLinearGradient(x, y, sideways ? x + w : x, sideways ? y : y + h);
    g.addColorStop(0, `rgba(30,24,16,${from})`);
    g.addColorStop(1, `rgba(30,24,16,${to})`);
    c.fillStyle = g;
    c.fillRect(x, y, w, h);
  }

  // Render has a grain and faint streaks of rain.
  function render(y: number, h: number) {
    for (let n = 0; n < 2600; n++) dim(0.015 + chance() * 0.035, chance() * facadeSize, y + chance() * h, 1 + chance() * 3, 1 + chance() * 2);
    for (let n = 0; n < 60; n++) dim(0.008 + chance() * 0.014, chance() * facadeSize, y, 6 + chance() * 40, h);
  }

  function pane(x: number, y: number, w: number, h: number, look: number) {
    const g = c.createLinearGradient(x, y, x + w * 0.4, y + h);
    const [a, b] = [["#3d4a54", "#20272c"], ["#4a555c", "#2a3136"], ["#37424a", "#1d2327"]][look % 3]!;
    g.addColorStop(0, a!);
    g.addColorStop(1, b!);
    rect(g, x, y, w, h, glass);
  }
  // Curtains, a plant or a lamp stand behind the glass.
  function room(x: number, y: number, w: number, h: number, look: number) {
    const net = "#c9c6bb";
    if (look === 1 || look === 6) rect(net, x, y, w, h * 0.42, curtain);
    if (look === 2 || look === 5)
      for (const side of [0, 1]) {
        rect(look === 2 ? "#bfb7a4" : "#a9988c", x + side * w * 0.76, y, w * 0.24, h, curtain);
        for (let n = 0; n < 3; n++) dim(0.18, x + side * w * 0.76 + (n * w * 0.24) / 3, y, 2, h);
      }
    if (look === 4) rect("#c6c4ba", x, y, w, h, curtain);
    if (look === 3 || look === 7) {
      rect("#5b6f45", x + w * 0.2, y + h * 0.72, w * 0.16, h * 0.18, curtain);
      rect("#8c5a44", x + w * 0.23, y + h * 0.88, w * 0.1, h * 0.12, curtain);
    }
  }
  type Frame = { sashes: number; bars?: number; colour?: string; transom?: number; blind?: number };
  // A window with its reveal: the glass lies back in the wall, so the lintel
  // and the left side throw a shadow on it.
  function window(x: number, y: number, w: number, h: number, look: number, { sashes, bars = 0, colour = "#f3f2ec", transom = 0, blind = 0 }: Frame) {
    dim(0.28, x - 2, y - 2, w + 4, h + 4);
    rect(colour, x, y, w, h);
    const t = 5;
    pane(x + t, y + t, w - 2 * t, h - 2 * t, look);
    room(x + t, y + t, w - 2 * t, h - 2 * t, look);
    if (blind) {
      rect("#d5d3ca", x + t - 2, y + 2, w - 2 * t + 4, h * blind);
      for (let n = 0; n < h * blind; n += 5) dim(0.14, x + t - 2, y + 2 + n, w - 2 * t + 4, 1.5);
      dim(0.35, x + t - 2, y + 2 + h * blind, w - 2 * t + 4, 3);
    }
    for (let k = 1; k < sashes; k++) {
      rect(colour, x + (w * k) / sashes - 5, y + h * blind, 10, h * (1 - blind));
      dim(0.22, x + (w * k) / sashes + 5, y + h * Math.max(blind, transom) + t, 2, h * (1 - Math.max(blind, transom)) - 2 * t);
    }
    if (transom && !blind) rect(colour, x, y + h * transom - 3, w, 7);
    for (let k = 1; k <= bars; k++) rect(colour, x + t, y + h * (transom + ((1 - transom) * k) / (bars + 1)) - 1.5, w - 2 * t, 3);
    fade(0.62, 0, x, y, w, 15);
    fade(0.42, 0, x, y, 12, h, true);
  }
  function sill(x: number, y: number, w: number, colour = "#d8d5cb") {
    rect(colour, x, y, w, 5);
    fade(0.42, 0, x + 2, y + 5, w, 9);
    // Rain runs off both ends.
    for (const s of [x - 2, x + w - 6]) fade(0.13, 0, s, y + 5, 8, 34);
  }
  // Two leaves with slats, folded back against the wall.
  function shutters(x: number, y: number, w: number, h: number, leaf: number, colour: string) {
    for (const s of [x - leaf - 3, x + w + 3]) {
      dim(0.3, s + 3, y + 3, leaf + 2, h + 2);
      rect(colour, s, y, leaf, h);
      for (let n = 7; n < h - 7; n += 6) {
        dim(0.3, s + 5, y + n, leaf - 10, 2);
        c.fillStyle = "rgba(255,255,255,.12)";
        c.fillRect(s + 5, y + n + 2, leaf - 10, 1.5);
      }
      dim(0.35, s + 5, y + h / 2 - 3, leaf - 10, 3);
      rect(colour, s + 4, y + h / 2 - 1, leaf - 8, 6);
      c.fillStyle = "rgba(255,255,255,.16)";
      c.fillRect(s, y, 2, h);
    }
  }
  // Worked stone around an old window, a little lighter than the wall.
  function surround(x: number, y: number, w: number, h: number, by: number, colour = "#ebe4d3") {
    fade(0.2, 0, x - by + 3, y + h, w + 2 * by, 8);
    rect(colour, x - by, y - by, w + 2 * by, h + by, 210);
    dim(0.16, x + w + by, y - by + 2, 3, h + by);
    c.fillStyle = "rgba(255,255,255,.35)";
    c.fillRect(x - by, y - by, w + 2 * by, 2);
  }
  function bricks(x: number, y: number, w: number, h: number, course: number) {
    for (let n = 0; n <= h; n += course) dim(0.13, x, y + n, w, 2);
  }

  const draw: Record<Row, (x: number, y: number, h: number, k: number) => void> = {
    blank: () => {},
    panel(x, y, h, k) {
      const name = Object.keys(panels)[k];
      if (name === "slats") {
        rect("#fff", x, y, bay, h, plaster);
        for (let n = 0; n < bay; n += 16) dim(0.55, x + n, y + 5, 6, h - 8);
        dim(0.25, x, y + 5, bay, 2);
      }
      if (name === "boards") {
        for (let n = 0; n < h; n += 11) dim(0.4, x, y + n, bay, 2.5);
        for (const n of [0, bay - 5]) dim(0.3, x + n, y, 5, h);
      }
      if (name === "frosted") {
        rect("#b9cbd0", x, y, bay, h, 90);
        for (const n of [0, 0.5, 0.985]) rect("#8d9698", x + n * bay, y, 4, h);
        rect("#a4abad", x, y, bay, 5);
      }
      if (name === "sheet") for (const n of [0, h - 4]) dim(0.22, x, y + n, bay, 4);
      if (name === "stripes") for (let n = 0; n < 8; n += 2) rect("#f1ede2", x + (n * bay) / 8, y, bay / 8, h);
      if (name === "skylight") {
        rect("#54585b", x, y, bay, h);
        pane(x + 26, y + 5, bay - 52, h - 10, 0);
      }
      if (name === "solar") {
        rect("#1d2b44", x, y, bay, h, 100);
        for (let n = 0; n <= 12; n++) rect("rgba(120,140,170,.35)", x + (n * bay) / 12, y, 2, h, 100);
        for (let n = 0; n <= 8; n++) rect("rgba(120,140,170,.35)", x, y + (n * h) / 8, bay, 1, 100);
        for (const n of [0, 0.5, 0.98]) rect("#b7bdc2", x + n * bay, y, 5, h);
        for (const n of [0, 0.5, 0.96]) rect("#b7bdc2", x, y + n * h, bay, 2);
      }
      if (name === "grille") for (let n = 0; n < h; n += 7) dim(0.5, x, y + n, bay, 3);
    },
    old(x, y, h, k) {
      const [w, tall, top] = [92, 84, 40];
      const l = x + (bay - w) / 2;
      surround(l, y + top, w, tall, 11);
      window(l, y + top, w, tall, k, { sashes: 2, transom: 0.32, bars: 1 });
      sill(l - 15, y + top + tall, w + 30, "#e0d8c6");
    },
    grand(x, y, h, k) {
      const [w, tall, top] = [100, 88, 38];
      const l = x + (bay - w) / 2;
      surround(l, y + top, w, tall, 13, "#f0eadb");
      // A small roof on brackets above every window.
      rect("#f3eee1", l - 24, y + top - 28, w + 48, 9, 210);
      rect("#e6dfcd", l - 18, y + top - 19, w + 36, 7, 210);
      fade(0.5, 0, l - 18, y + top - 12, w + 36, 9);
      for (const s of [l - 20, l + w + 9]) rect("#e4dcc9", s, y + top - 12, 11, 16, 210);
      window(l, y + top, w, tall, k, { sashes: 2, transom: 0.3 });
      sill(l - 19, y + top + tall, w + 38, "#ebe4d4");
      // Panel under the sill.
      dim(0.1, l, y + top + tall + 11, w, 2);
      dim(0.1, l, y + top + tall + 11, 2, 14);
    },
    shutter: (x, y, h, k) => cottage(x, y, k, ["#3f5a48", "#496452"][k % 2]!),
    louvre: (x, y, h, k) => cottage(x, y, k, ["#6f4c35", "#785540"][k % 2]!),
    azure: (x, y, h, k) => cottage(x, y, k, ["#5d7fa3", "#6788ab"][k % 2]!),
    modern(x, y, h, k) {
      const [w, tall, top] = [118, 76, 42];
      const l = x + (bay - w) / 2;
      // The box of the roller blind shows above the frame.
      dim(0.2, l - 1, y + top - 15, w + 2, 15);
      rect("#e6e4dc", l, y + top - 13, w, 13);
      dim(0.4, l, y + top - 2, w, 2);
      window(l, y + top, w, tall, k, { sashes: 2, blind: [0, 0.34, 0, 0.12, 0, 0.62, 0, 0.2][k] });
      sill(l - 7, y + top + tall, w + 14);
    },
    flats(x, y, h, k) {
      // Bays one and two of every four open onto a balcony.
      if (k % 4 === 2) {
        const [w, top] = [128, 34];
        const l = x + (bay - w) / 2;
        rect("#e6e4dc", l, y + top - 11, w, 11);
        window(l, y + top, w, h - top - 5, k, { sashes: 2, blind: k > 4 ? 0.3 : 0 });
        rect("#b9b6ac", l - 4, y + h - 5, w + 8, 5);
        return;
      }
      const [w, tall, top] = [k % 4 === 1 ? 104 : 128, 76, 40];
      const l = x + (bay - w) / 2;
      rect("#e6e4dc", l, y + top - 12, w, 12);
      dim(0.4, l, y + top - 2, w, 2);
      window(l, y + top, w, tall, k, { sashes: k % 4 === 1 ? 1 : 2, blind: [0.2, 0, 0, 0, 0.5, 0, 0, 0.15][k] });
      sill(l - 6, y + top + tall, w + 12);
    },
    band(x, y, h, k) {
      // Slabs of the seventies, with joints between the storeys.
      rect("#fff", x, y, bay, h, plaster);
      dim(0.4, x, y + h - 3, bay, 3);
      dim(0.4, x, y, 3, h);
      const [l, w, top, tall] = [x + 16, bay - 32, 34, 78];
      rect("#8f938f", l - 4, y + top - 4, w + 8, tall + 8);
      window(l, y + top, w, tall, k, { sashes: 3, blind: [0, 0.4, 0, 0, 0.18, 0, 0.7, 0][k] });
      for (let n = 0; n < 9; n++) dim(0.05, l + (n * w) / 9, y + top + tall + 10, 2, h - top - tall - 16);
    },
    door(x, y, h, k) {
      if (k < 4) {
        // House doors with a canopy, a letter box and a lamp.
        const [w, top] = [112, 24];
        const l = x + (bay - w) / 2;
        const colour = ["#5b4334", "#e9e7e0", "#39443f", "#6d5a45"][k]!;
        dim(0.3, l - 3, y + top - 3, w + 6, h - top + 3);
        rect("#dcd8cc", l, y + top, w, h - top);
        rect(colour, l + 6, y + top + 6, 66, h - top - 8);
        pane(l + 78, y + top + 6, w - 84, h - top - 14, k);
        if (k % 2) pane(l + 16, y + top + 18, 46, 60, 1);
        else for (const n of [0, 1, 2]) pane(l + 18, y + top + 18 + n * 32, 42, 20, 1);
        rect("#b8bbb9", l + 63, y + top + 62, 5, 26);
        fade(0.6, 0, l, y + top, w, 16);
        rect("#7d8285", l - 18, y + top - 13, w + 36, 9);
        fade(0.45, 0, l - 18, y + top - 4, w + 36, 12);
        rect("#c3c6c4", l + w + 14, y + 84, 24, 16);
        rect("#efe6c4", l + w + 20, y + 56, 11, 13);
        rect("#a7a499", l - 12, y + h - 6, w + 24, 6);
        return;
      }
      // Round and straight portals of the old town.
      const [w, top] = [k % 2 ? 122 : 108, 24];
      const l = x + (bay - w) / 2;
      const arch = (by: number, colour: string, what: number) => {
        for (const [to, fill] of [[c, colour], [m, `rgb(${what},${what},${what})`]] as const) {
          to.fillStyle = fill;
          to.beginPath();
          to.moveTo(l - by, y + h);
          to.lineTo(l - by, y + top + 34);
          if (k % 2) to.ellipse(l + w / 2, y + top + 34, w / 2 + by, 34 + by, 0, Math.PI, 0);
          else to.lineTo(l - by, y + top - by), to.lineTo(l + w + by, y + top - by);
          to.lineTo(l + w + by, y + h);
          to.fill();
        }
      };
      arch(15, "#d9cfb9", 200);
      for (let n = 30; n < h - 20; n += 22) for (const s of [l - 15, l + w]) dim(0.2, s, y + top + n, 15, 2);
      arch(0, ["#4c3a2c", "#33473c", "#5f4632", "#3b3f45"][k - 4]!, own);
      dim(0.4, l + w / 2 - 1, y + top + 36, 3, h - top - 36);
      pane(l + 16, y + top + 14, w - 32, 18, 0);
      for (const s of [0.1, 0.56]) for (const [n, high] of [[46, 34], [88, 40]] as const) {
        dim(0.3, l + w * s, y + top + n, w * 0.34, high);
        rect(["#5b4736", "#3f564a", "#6d523c", "#474c53"][k - 4]!, l + w * s + 3, y + top + n + 3, w * 0.34 - 3, high - 3);
      }
      fade(0.55, 0, l, y + top + 6, w, 22);
      rect("#b5ac99", l - 18, y + h - 6, w + 36, 6);
    },
    shopfront(x, y, h, k) {
      const frame = ["#33383b", "#33383b", "#5a4636", "#5a4636", "#e2dfd6", "#e2dfd6", "#2e443b", "#2e443b"][k]!;
      // The board for the name stays empty, because the real one is unknown.
      rect(["#efece3", "#efece3", "#6b3a33", "#6b3a33", "#3e5566", "#3e5566", "#d9cba6", "#d9cba6"][k]!, x, y + 5, bay, 26);
      fade(0.4, 0, x, y + 31, bay, 14);
      rect(frame, x, y + 33, bay, h - 33);
      const doorway = k === 2 || k === 5;
      const show = (l: number, w: number, low: number) => {
        const g = c.createLinearGradient(0, y + 40, 0, y + h - low);
        g.addColorStop(0, "#4b4b45");
        g.addColorStop(0.35, "#6f685a");
        g.addColorStop(1, "#35332f");
        rect(g, l, y + 40, w, h - 40 - low, 56);
        // A few things on display, and posters on some panes.
        const tints = ["#b9ab90", "#8d5b4d", "#d6d0c0", "#5b7079", "#a08557"];
        for (let at = l + 10 + chance() * 20; at < l + w - 34; at += 34 + chance() * 46) {
          const [wide, high] = [12 + chance() * 20, 14 + chance() * 34];
          rect(tints[Math.floor(chance() * tints.length)]!, at, y + h - low - 4 - high, wide, high, 56);
        }
        rect("#7a7365", l, y + h - low - 5, w, 5, 56);
        if (k % 3 === 1) rect("#e4dfd0", l + w * 0.62, y + 62, 34, 46, 90);
        for (let n = 0; n < 3; n++) rect("#fff0c8", l + (w * (n + 0.5)) / 3 - 5, y + 47, 10, 3, 56);
        fade(0.5, 0, l, y + 40, w, 16);
      };
      if (doorway) {
        show(x + 8, 116, 26);
        show(x + 140, 108, 8);
        rect(frame, x + 190, y + 40, 7, h - 44);
        rect("#c9ccca", x + 180, y + 92, 5, 34);
      } else {
        show(x + 8, bay - 16, 26);
        if (k % 2) rect(frame, x + bay / 2 - 3, y + 40, 6, h - 66);
      }
      rect("#8b877c", x, y + h - 5, bay, 5);
    },
    office(x, y, h, k) {
      const [top, tall] = [28, 84];
      dim(0.25, x + 4, y + top - 4, bay - 8, tall + 8);
      for (const n of [0, 1]) window(x + 8 + n * 121, y + top, 118, tall, k * 2 + n, { sashes: 1, blind: [0, 0.3, 0, 0, 0.5, 0, 0.2, 0][(k + n * 3) % 8], colour: "#dfe1df" });
      sill(x + 4, y + top + tall, bay - 8, "#c4c6c4");
    },
    hall(x, y, h, k) {
      for (let n = 0; n < bay; n += 12) {
        dim(0.2, x + n, y, 4, h);
        c.fillStyle = "rgba(255,255,255,.4)";
        c.fillRect(x + n + 6, y, 3, h);
      }
      if (k % 4 !== 3) {
        rect("#7a8489", x + 10, y + 10, bay - 20, 20);
        for (const n of [0, 1, 2]) pane(x + 13 + (n * (bay - 24)) / 3, y + 12, (bay - 24) / 3 - 4, 16, n);
      }
      dim(0.28, x, y + h - 7, bay, 7);
    },
    gate(x, y, h, k) {
      const [l, w, top] = [x + 22, bay - 44, 14];
      const colour = ["#e6e6e1", "#8b6a4e", "#d8dad8", "#6d7a73", "#e9e8e2", "#a7aba9", "#7a5a43", "#dedcd4"][k]!;
      dim(0.35, l - 5, y + top - 5, w + 10, h - top + 5);
      rect(colour, l, y + top, w, h - top);
      if (k % 2) for (let n = 0; n < w; n += 13) dim(0.22, l + n, y + top, 2.5, h - top);
      else for (let n = 0; n < h - top; n += 17) dim(0.26, l, y + top + n, w, 2.5);
      fade(0.55, 0, l, y + top, w, 12);
      rect("#4c4f50", l + w / 2 - 7, y + h - 34, 14, 4);
    },
    church(x, y, h, k) {
      const shape = (by: number, colour: string, what: number) => {
        const [l, r, t, b] = [x + 90 - by, x + 166 + by, y + 52, y + 124 + by * 0.6];
        for (const [to, fill] of [[c, colour], [m, `rgb(${what},${what},${what})`]] as const) {
          to.fillStyle = fill;
          to.beginPath();
          to.moveTo(l, b);
          to.lineTo(l, t);
          to.arc((l + r) / 2, t, (r - l) / 2, Math.PI, 0);
          to.lineTo(r, b);
          to.fill();
        }
      };
      shape(10, "#d6cdb8", 200);
      shape(0, "#39424b", 40);
      // Leaded glass.
      const tints = ["#5d6a78", "#6b5b5e", "#5f6b58", "#77705a"];
      for (let n = 0; n < 5; n++) for (let s = 0; s < 3; s++) rect(tints[(n * 3 + s + k) % 4]!, x + 94 + s * 24, y + 44 + n * 16, 20, 12, 40);
      fade(0.5, 0, x + 90, y + 16, 76, 26);
      sill(x + 78, y + 128, 100, "#cdc4b0");
    },
  };
  function cottage(x: number, y: number, k: number, colour: string) {
    const [w, tall, top] = [92, 76, 42];
    const l = x + (bay - w) / 2;
    c.fillStyle = "rgba(255,255,255,.4)";
    c.fillRect(l - 8, y + top - 9, w + 16, tall + 16);
    shutters(l, y + top, w, tall, 42, colour);
    window(l, y + top, w, tall, k, { sashes: 2, bars: 1 });
    sill(l - 4, y + top + tall, w + 8);
  }

  for (const name of rowNames) {
    const [y, h] = [rowTop[name], facadeRows[name].pixels];
    if (name !== "panel") render(y, h);
    for (let k = 0; k < baysPerRow; k++) {
      for (const s of sheets) {
        s.save();
        s.beginPath();
        s.rect(k * bay, y, bay, h);
        s.clip();
      }
      draw[name](k * bay, y, h, k);
      for (const s of sheets) s.restore();
    }
  }
  const image = c.getImageData(0, 0, facadeSize, facadeSize),
    kinds = m.getImageData(0, 0, facadeSize, facadeSize).data;
  for (let i = 3; i < kinds.length; i += 4) image.data[i] = kinds[i - 3]!;
  return new Uint8Array(image.data.buffer);
}

export function facadeMaterial() {
  // Plain pixels instead of a canvas, which would multiply them with their
  // transparency.
  const map = new T.DataTexture(paint(), facadeSize, facadeSize);
  map.wrapS = T.RepeatWrapping;
  map.colorSpace = T.SRGBColorSpace;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;
  const material = new T.MeshLambertMaterial({ vertexColors: true, map });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <map_fragment>",
        `vec4 facade = texture2D(map, vMapUv);
diffuseColor.rgb *= facade.rgb;
float glassy = clamp(1.0 - facade.a * 2.0, 0.0, 1.0);`,
      )
      .replace("#include <color_fragment>", "diffuseColor.rgb *= mix(vec3(1.0), vColor.rgb, clamp((facade.a - 0.5) * 3.2, 0.0, 1.0));")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
if (glassy > 0.0) {
  // No two panes hang quite straight, so each shows its own bit of sky.
  vec2 pane = floor(vMapUv * vec2(${baysPerRow}.0, 1.0));
  float tilt = fract(sin(dot(pane, vec2(12.9, 78.2)) + floor(vMapUv.y * 13.0)) * 437.5) - 0.5;
  vec3 eye = normalize(vViewPosition);
  vec3 bounce = reflect(-eye, normal);
  float up = dot(bounce, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz) + tilt * 0.12;
  float skim = pow(1.0 - clamp(dot(eye, normal), 0.0, 1.0), 3.0);
  vec3 street = mix(vec3(0.10, 0.10, 0.09), vec3(0.22, 0.21, 0.19), smoothstep(-0.3, 0.1, up));
  vec3 seen = mix(street, mix(vec3(0.80, 0.88, 0.95), vec3(0.30, 0.50, 0.78), smoothstep(0.25, 0.8, up)), smoothstep(0.08, 0.24, up));
  totalEmissiveRadiance += seen * glassy * (0.24 + 0.6 * skim);
}`,
      );
  };
  return material;
}
