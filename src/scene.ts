import * as T from "three";
import { signFace, supportedFace } from "./roadSigns.ts";

import {
  distance,
  move,
  local,
  clamp,
  mapPoint,
  width,
  type Road,
  type Network,
  type Point,
} from "./roads.ts";
import type { Traffic } from "./traffic.ts";
export async function createScene(
  canvas: HTMLCanvasElement,
  net: Network,
  traffic: Traffic,
) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(1.75, devicePixelRatio));
  const scene = new T.Scene();
  scene.background = new T.Color(0x92cff4);
  scene.fog = new T.FogExp2(0xd6e8ed, 0.01);
  const camera = new T.PerspectiveCamera(54, 1, 0.1, 320);
  const sun = new T.DirectionalLight(0xffefd6, 2.25);
  sun.position.set(-38, 63, 29);
  scene.add(sun, new T.HemisphereLight(0xfffaff, 0xd3dbff, 1.65));

  const cube = new T.BoxGeometry();

  const materials = new Map<number, T.MeshStandardMaterial>();

  function shape(
    parent: T.Object3D,
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    geo: T.BufferGeometry = cube,
  ) {
    if (!materials.has(color))
      materials.set(color, new T.MeshStandardMaterial({ color }));
    const m = new T.Mesh(geo, materials.get(color));
    m.position.set(x, y, z);
    m.scale.set(w, h, d);

    parent.add(m);
    return m;
  }
  const white = 0xfaf8ed,
    slate = 0x344354;
  const { height } = net;
  const faces = new Map<string, HTMLCanvasElement>();
  const boards = new Map<string, T.MeshBasicMaterial>();
  const codes = new Set([
    "?",
    "205",
    "206",
    ...traffic.signs.flatMap((s) =>
      s.code && supportedFace(s.code) ? [s.code] : [],
    ),
  ]);
  await Promise.all(
    [...codes].map(async (code) => {
      const face = await signFace(code);
      faces.set(code, face);
      const map = new T.CanvasTexture(face);
      map.colorSpace = T.SRGBColorSpace;
      boards.set(code, new T.MeshBasicMaterial({ map, alphaTest: 0.5 }));
    }),
  );
  const panel = new T.PlaneGeometry(1.25, 1.25);
  const bulbGeo = new T.CircleGeometry(0.24, 24);
  const lamps: { bulbs: T.MeshBasicMaterial[]; yaw: number }[] = [];
  let visibleSigns: Traffic["signs"] = [];
  const undirected: T.Group[] = [];
  const city = new T.Group();
  scene.add(city);
  let center: Point = [Infinity, Infinity];
  let activeLayer = 0;
  const level = (road: Road) =>
    road.layer ?? (road.tunnel ? -1 : road.bridge ? 1 : 0);
  function loadArea(p: Point, active: Road) {
    if (distance(p, center) < 95 && activeLayer === level(active)) return;
    activeLayer = level(active);
    // Cutaway at grade-separated crossings. Avoid inventing deck elevations.
    const spans = net.segments.filter(
      (s) => level(s.road) !== 0 && distance(s.a, p) < 350 + s.length,
    );
    function onOtherLevel(pt: Point, road: Road) {
      if (level(road) === activeLayer) return false;
      if (level(road) < 0 && activeLayer >= 0) return true;
      if (activeLayer !== 0)
        return spans.some((s) => {
          if (level(s.road) !== activeLayer) return false;
          const { ahead, right } = local(pt, s.a, s.yaw);
          return (
            ahead > 0 &&
            ahead < s.length &&
            Math.abs(right) < (s.road.lanes * width) / 2
          );
        });
      return net.nearby(pt).some((s) => {
        if (level(s.road) !== 0) return false;
        const { ahead, right } = local(pt, s.a, s.yaw);
        return (
          ahead > 0 &&
          ahead < s.length &&
          Math.abs(right) < (s.road.lanes * width) / 2
        );
      });
    }
    for (const light of lamps) light.bulbs.forEach((m) => m.dispose());
    lamps.length = 0;
    undirected.length = 0;
    city.traverse((o) => {
      if (
        o instanceof T.Mesh &&
        o.geometry !== cube &&
        o.geometry !== panel &&
        o.geometry !== bulbGeo
      ) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
    city.clear();
    center = [Math.round(p[0] / 10) * 10, Math.round(p[1] / 10) * 10];
    const radius = 315;
    const ground: number[] = [],
      asphalt: number[] = [],
      lines: number[] = [];
    function quad(
      out: number[],
      a: Point,
      b: Point,
      c: Point,
      d: Point,
      dy: number,
    ) {
      for (const p of [a, b, c, c, d, a]) out.push(p[0], height(p) + dy, p[1]);
    }
    for (let x = center[0] - radius; x < center[0] + radius; x += 6)
      for (let z = center[1] - radius; z < center[1] + radius; z += 6) {
        quad(ground, [x, z], [x + 6, z], [x + 6, z + 6], [x, z + 6], -0.16);
      }
    function strip(
      out: number[],
      p: Point,
      yaw: number,
      from: number,
      to: number,
      offset: number,
      w: number,
    ) {
      const l = offset - w / 2,
        r = offset + w / 2;
      quad(
        out,
        move(p, yaw, from, l),
        move(p, yaw, from, r),
        move(p, yaw, to, r),
        move(p, yaw, to, l),
        out === lines ? 0.045 : 0,
      );
    }
    const junctions = net.junctions.filter(
      (p) => distance(p, center) < radius + 6,
    );
    for (const { road, a, yaw, length } of net.segments) {
      if (
        Math.abs(a[0] - center[0]) > radius + length ||
        Math.abs(a[1] - center[1]) > radius + length
      )
        continue;
      if (road.tunnel && road.kind === "service") continue;
      const edge = (road.lanes * width) / 2;
      for (let i = 0; i < length; i += 3) {
        const end = Math.min(length, i + 3);
        if (onOtherLevel(move(a, yaw, (i + end) / 2), road)) continue;
        strip(asphalt, a, yaw, i - 0.45, end + 0.45, 0, edge * 2);
        if (
          !road.marked ||
          junctions.some((j) => distance(j, move(a, yaw, i + 1.5)) < 5)
        )
          continue;
        for (let k = 0; k <= road.lanes; k++) {
          const side = k === 0 || k === road.lanes;
          if (!side && i % 6 !== 0) continue;
          strip(
            lines,
            a,
            yaw,
            i,
            end,
            k * width - edge + (side ? (k ? -0.14 : 0.14) : 0),
            side ? 0.12 : 0.16,
          );
        }
      }
    }
    function board(
      p: Point,
      yaw: number,
      code: string,
      y: number,
      estimated: boolean,
    ) {
      const group = new T.Group();
      group.position.set(p[0], height(p), p[1]);
      group.rotation.y = -yaw;
      const sign = new T.Mesh(panel, boards.get(code) ?? boards.get("?")!);
      sign.position.y = y;
      group.add(sign);
      if (net.nearest(p).gap >= 0)
        shape(group, slate, 0, y / 2, -0.08, 0.07, y, 0.07);
      else shape(group, slate, 0, y + 0.73, -0.08, 1.36, 0.055, 0.06);
      if (estimated) shape(group, 0xffae25, 0, y - 0.8, 0, 0.49, 0.09, 0.04);
      city.add(group);
      return group;
    }
    const placed: { p: Point; y: number }[] = [];
    visibleSigns = traffic.signs.filter(
      (q) => distance(mapPoint(q), center) < radius,
    );
    for (const q of visibleSigns) {
      const pos = mapPoint(q);
      let y = net.nearest(pos).gap < -0.5 ? 4.8 : 2.55;
      while (
        placed.some(
          (b) => distance(b.p, pos) < 1.15 && Math.abs(b.y - y) < 1.25,
        )
      )
        y += 1.3;
      placed.push({ p: pos, y });
      const marker = board(
        pos,
        ((q.heading ?? 0) * Math.PI) / 180,
        q.code ?? "?",
        y,
        q.direction !== "feature",
      );
      if (q.heading === null) undirected.push(marker);
    }
    for (const lamp of traffic.lamps) {
      const p = mapPoint(lamp);
      if (distance(p, center) > radius || net.nearest(p).gap < 0) continue;
      const [x, z] = p,
        y = height(p);
      shape(city, slate, x, y + 3.45, z, 0.089, 6.9, 0.089);
      shape(city, 0xdedbc8, x, y + 6.9, z, 0.54, 0.12, 0.52);
    }
    for (const q of traffic.observations) {
      if (q.category !== "mini_roundabout") continue;
      const origin = mapPoint(q);
      if (distance(origin, center) > radius) continue;
      for (let i = 0; i < 32; i++) {
        const angle = (Math.PI * i) / 16;
        quad(
          lines,
          origin,
          origin,
          move(origin, angle, 1.4),
          move(origin, angle + Math.PI / 16, 1.4),
          0.065,
        );
      }
    }
    const seen = new Set<number>();
    for (const {
      point: p,
      yaw,
      edge,
      lanes,
      turn,
      stop,
      giveWay,
      node,
    } of net.controls) {
      if (distance(p, center) > radius) continue;
      if (node !== undefined) {
        if (seen.has(node)) continue;
        seen.add(node);
      }
      const side = move(p, yaw, 0, edge + 0.35);
      if (giveWay || stop) {
        const code = stop ? "206" : "205";
        if (
          !visibleSigns.some(
            (s) => s.code === code && distance(mapPoint(s), side) < 7,
          )
        )
          board(side, yaw, code, 2.6, false);
        if (stop)
          strip(
            lines,
            p,
            yaw,
            -0.37,
            0,
            edge - (lanes * width) / 2,
            lanes * width - 0.25,
          );
        continue;
      }
      strip(
        lines,
        p,
        yaw,
        -0.37,
        0,
        edge - (lanes * width) / 2,
        lanes * width - 0.25,
      );
      const group = new T.Group();
      group.position.set(side[0], height(side), side[1]);
      group.rotation.y = -yaw;
      city.add(group);
      const arm = (lanes * width) / 2 + 0.35;
      shape(group, slate, 0, 2.95, 0, 0.14, 5.9, 0.14);
      shape(group, slate, -arm / 2, 5.87, 0, arm, 0.14, 0.14);
      const bulbs: T.MeshBasicMaterial[] = [];
      for (const [x, y] of [
        [0, 3.2],
        [-arm, 5.4],
      ] as const) {
        shape(group, 0x151d27, x, y, 0.13, 0.69, 1.83, 0.38);
        for (let j = 0; j < 3; j++) {
          const mat = new T.MeshBasicMaterial();
          const m = new T.Mesh(bulbGeo, mat);
          m.position.set(x, y + 0.55 - j * 0.55, 0.33);
          group.add(m);
          bulbs.push(mat);
        }
      }
      lamps.push({ bulbs, yaw });
      if (!turn || turn.length !== lanes) continue;
      turn.forEach((value, i) => {
        for (const d of [9, 24]) {
          const base = move(p, yaw, -d, edge - width * (lanes - i - 0.5));
          if (net.nearest(base).gap > 0) continue;
          const paths = value
            .split(";")
            .filter((v) => ["through", "left", "right"].includes(v));
          if (!paths.length) continue;
          strip(lines, base, yaw, -2, 0, 0, 0.2);
          for (const path of paths) {
            const angle =
              yaw +
              (path === "through"
                ? 0
                : path === "left"
                  ? -Math.PI / 2
                  : Math.PI / 2);
            const len = angle === yaw ? 2 : 1.26;
            strip(lines, base, angle, -0.08, len, 0, 0.21);
            const tip = move(base, angle, len);
            for (const s of [-1, 1])
              strip(lines, tip, angle + s * 0.57, -0.78, 0.07, 0, 0.21);
          }
        }
      });
    }
    for (const [vertices, color] of [
      [ground, 0xa2bd85],
      [asphalt, 0x515968],
      [lines, white],
    ] as const) {
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
      city.add(
        new T.Mesh(geo, new T.MeshBasicMaterial({ color, side: T.DoubleSide })),
      );
    }
  }
  const car = new T.Group();
  scene.add(car);
  const paint = 0xffb312,
    glass = 0x163146,
    trim = 0x202530;
  const wheel = new T.CylinderGeometry(0.5, 0.5, 1, 24);
  for (const s of [-1, 1]) {
    for (const z of [-1.34, 1.34]) {
      shape(
        car,
        0x191c22,
        s * 0.91,
        0.35,
        z,
        0.71,
        0.26,
        0.71,
        wheel,
      ).rotation.z = Math.PI / 2;
      shape(
        car,
        0x969da4,
        s * 1.05,
        0.35,
        z,
        0.46,
        0.02,
        0.46,
        wheel,
      ).rotation.z = Math.PI / 2;
    }
    shape(car, paint, s * 1.03, 1, -0.62, 0.31, 0.16, 0.21);
  }
  shape(car, trim, 0, 0.49, 0, 1.95, 0.36, 4.24);
  shape(car, paint, 0, 0.78, 0, 1.98, 0.65, 4.27);
  shape(car, paint, 0, 1.05, 0, 1.92, 0.21, 4.12);
  shape(car, glass, 0, 1.36, 0.1, 1.74, 0.56, 2.26);
  for (const s of [-1, 1]) {
    shape(car, glass, 0, 1.37, 0.1 + s * 1.27, 1.75, 0.8, 0.1).rotation.x =
      s * 0.77;
    shape(car, paint, s * 0.86, 1.37, 1.37, 0.13, 0.81, 0.15).rotation.x = 0.77;
    shape(car, trim, s * 0.875, 1.37, 0.03, 0.045, 0.58, 0.12);
    shape(car, white, s * 0.65, 0.83, -2.14, 0.55, 0.21, 0.03);
    shape(car, trim, s * 0.65, 0.91, 2.145, 0.65, 0.25, 0.04);
    shape(car, trim, s * 0.72, 0.36, 2.14, 0.32, 0.11, 0.08);
  }
  shape(car, paint, 0, 1.68, 0.09, 1.78, 0.13, 2.24);
  shape(car, paint, 0, 1.65, 1.24, 1.85, 0.1, 0.26);
  shape(car, trim, 0, 0.52, 2.15, 1.91, 0.105, 0.05);
  const lights = new T.MeshBasicMaterial({ color: 0xc41c23 });
  for (const x of [-0.65, 0.65]) {
    const light = new T.Mesh(cube, lights);
    light.position.set(x, 0.92, 2.18);
    light.scale.set(0.55, 0.135, 0.04);
    car.add(light);
  }
  const plate = document.createElement("canvas");
  plate.width = 320;
  plate.height = 72;
  const ctx = plate.getContext("2d")!;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 320, 72);
  ctx.fillStyle = "#0554bb";
  ctx.fillRect(0, 0, 29, 72);
  ctx.fillStyle = "#101520";
  ctx.font = "bold 55px Arial";
  ctx.fillText("R • ST 26", 45, 56);
  const tag = new T.Mesh(
    new T.PlaneGeometry(0.76, 0.17),
    new T.MeshBasicMaterial({ map: new T.CanvasTexture(plate) }),
  );
  tag.position.set(0, 0.72, 2.17);
  car.add(tag);

  const blinkers = [-1, 1].map((s) => {
    const mat = new T.MeshBasicMaterial({ color: 0xffab00 });
    const lamp = new T.Mesh(cube, mat);
    lamp.scale.set(0.29, 0.17, 0.05);
    lamp.position.set(0.84 * s, 0.93, 2.21);
    car.add(lamp);
    return lamp;
  });
  const shadow = new T.Mesh(
    new T.CircleGeometry(1, 32),
    new T.MeshBasicMaterial({
      color: 0x172030,
      transparent: true,
      opacity: 0.45,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.065;
  shadow.scale.set(1.3, 2.65, 1);
  car.add(shadow);
  let previous = "";
  function resize() {
    previous = "";
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.fov = camera.aspect < 1 ? 72 : 54;
    camera.updateProjectionMatrix();
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  }
  resize();
  new ResizeObserver(resize).observe(canvas);
  function render(
    p: Point,
    yaw: number,
    braking: boolean,
    blink: number,
    phase: number,
    approach: number,
    opposite: number,
    active: Road,
  ) {
    loadArea(p, active);
    const state = [
      p[0],
      p[1],
      yaw,
      braking,
      blink,
      phase,
      approach,
      opposite,
      canvas.width,
      canvas.height,
    ].join(",");
    if (previous === state) return;
    previous = state;
    const y = height(p);
    car.position.set(p[0], y, p[1]);
    const pitch = Math.atan(
      (height(move(p, yaw, 2)) - height(move(p, yaw, -2))) / 4,
    );
    car.rotation.set(pitch, -yaw, 0, "YXZ");
    lights.color.set(braking ? 0xff4937 : 0xb41016);
    blinkers.forEach((lamp, i) => (lamp.visible = blink === i * 2 - 1));
    for (const lamp of lamps) {
      const active = Math.abs(Math.cos(lamp.yaw - approach)) > 0.707;
      const state = active ? phase : opposite;
      lamp.bulbs.forEach((m, j) => {
        const i = j % 3;
        m.color.set(
          state === i || (state === 3 && i !== 2)
            ? [0xff2525, 0xffbd16, 0x00ff77][i]!
            : 0x333943,
        );
      });
    }
    for (const marker of undirected) marker.rotation.y = -yaw;
    const back = move(p, yaw, -8.8);
    camera.position.set(back[0], y + 4.3, back[1]);
    camera.rotation.set(-0.205 + pitch * 0.45, -yaw, 0, "YXZ");
    renderer.render(scene, camera);
  }
  return {
    render,
    faces,
    get signs() {
      return visibleSigns;
    },
  };
}
