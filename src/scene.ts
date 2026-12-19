import { laneArrows, zebraOffsets } from "./roadPaint.ts";
import { roadWidth, laneWidth, sidePaths } from "./lanes.ts";
import { createTrainingCar } from "./trainingCar.ts";
import * as T from "three";
import { signFace, supportedFace } from "./roadSigns.ts";
import { representsControl } from "./signEvidence.ts";
import { createRoadCutaway, roadLayer } from "./roadVisibility.ts";

import {
  distance,
  move,
  clamp,
  mapPoint,
  bearing,
  type Road,
  type Network,
  type Point,
} from "./roads.ts";
import type { Traffic } from "./traffic.ts";
import type { View } from "./examiner.ts";
import type { VehiclePose } from "./drivingSession.ts";
import type { Actor } from "./trafficSimulation.ts";
import { createTrafficModels } from "./trafficModels.ts";
import type { SignalCycle } from "./signalCycle.ts";
import type { Scenario } from "./scenario.ts";
export async function createScene(
  canvas: HTMLCanvasElement,
  net: Network,
  traffic: Traffic,
  scenario?: Scenario,
) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(1.75, devicePixelRatio));
  const scene = new T.Scene();
  const updateTraffic = createTrafficModels(scene, net);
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
  ) {
    if (!materials.has(color))
      materials.set(color, new T.MeshStandardMaterial({ color }));
    const m = new T.Mesh(cube, materials.get(color));
    m.position.set(x, y, z);
    m.scale.set(w, h, d);

    parent.add(m);
    return m;
  }
  const white = 0xfaf8ed,
    slate = 0x344354;
  const { height } = net;
  // Temporary narrowing stays on the opposing side of this exercise.
  if (scenario?.kind === "works") {
    const segment = net.segments.find(
      (s) => s.road.id === scenario.way && s.i === scenario.segment,
    )!;
    for (let d = 78; d <= 122; d += 4) {
      const taper = Math.min(1, (d - 78) / 12, (122 - d) / 12);
      const pos = move(
        segment.a,
        segment.yaw,
        d,
        -laneWidth(segment.road) * (0.9 - 0.58 * taper),
      );
      const post = new T.Group();
      post.position.set(pos[0], height(pos), pos[1]);
      post.rotation.y = -segment.yaw;
      shape(post, slate, 0, 0.065, 0, 0.54, 0.13, 0.43);
      for (let k = 0; k < 4; k++)
        shape(
          post,
          k % 2 ? 0xff5426 : white,
          0,
          0.24 + 0.19 * k,
          0,
          0.24,
          0.19,
          0.09,
        );
      scene.add(post);
    }
  }
  const faces = new Map<string, HTMLCanvasElement>();
  const boards = new Map<string, T.MeshBasicMaterial>();
  const codes = new Set([
    "?",
    "205",
    "206",
    ...traffic.signs.flatMap((s) =>
      (s.stack ?? [s.code ?? "?"]).filter(supportedFace),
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
  const lamps: {
    bulbs: T.MeshBasicMaterial[];
    yaw: number;
    way: number;
    node?: number;
  }[] = [];
  let visibleSigns: Traffic["signs"] = [];
  const undirected: T.Group[] = [];
  const city = new T.Group();
  scene.add(city);
  let center: Point = [Infinity, Infinity];
  let activeLayer = 0;
  function loadArea(p: Point, active: Road) {
    if (distance(p, center) < 95 && activeLayer === roadLayer(active)) return;
    activeLayer = roadLayer(active);
    const isHidden = createRoadCutaway(net, p, activeLayer);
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
      pavements: number[] = [],
      cycle: number[] = [],
      shared: number[] = [],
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
        out === lines ? 0.045 : out === asphalt ? 0 : -0.035,
      );
    }
    const junctions = net.junctions.filter(
      (p) => distance(p, center) < radius + 6,
    );
    for (const path of net.paths) {
      const mesh =
        path.kind === "sidewalk"
          ? pavements
          : path.kind === "cycleway"
            ? cycle
            : shared;
      for (let i = 1; i < path.points.length; i++) {
        const a = path.points[i - 1]!,
          b = path.points[i]!;
        const len = distance(a, b);
        if (distance(a, center) > radius + len) continue;
        const yaw = bearing(a, b);
        for (let x = 0; x < len; x += 3)
          strip(mesh, a, yaw, x, Math.min(x + 3, len), 0, path.width);
      }
    }
    const painted = new Set<number>();
    for (const { road, a, yaw, length } of net.segments) {
      if (
        Math.abs(a[0] - center[0]) > radius + length ||
        Math.abs(a[1] - center[1]) > radius + length
      )
        continue;
      if (road.tunnel && road.kind === "service") continue;
      const width = laneWidth(road);
      const edge = roadWidth(road) / 2;
      if (!painted.has(road.id)) {
        painted.add(road.id);
        for (const arrow of laneArrows(road)) {
          const { point: base, yaw: heading, paths, scale } = arrow;
          if (distance(base, center) > radius || isHidden(base, road)) continue;
          strip(lines, base, heading, -2, 0, 0, 0.2);
          for (const path of paths) {
            const angle = heading + path;
            const len = path === 0 ? 2 : 1.26 * scale;
            strip(lines, base, angle, -0.08, len, 0, 0.21);
            const tip = move(base, angle, len);
            for (const sign of [-1, 1])
              strip(
                lines,
                tip,
                angle + sign * 0.57,
                -0.78 * scale,
                0.07,
                0,
                0.21,
              );
          }
        }
      }
      for (let i = 0; i < length; i += 3) {
        const end = Math.min(length, i + 3);
        if (isHidden(move(a, yaw, (i + end) / 2), road)) continue;
        strip(
          road.kind === "pedestrian" ? pavements : asphalt,
          a,
          yaw,
          i - 0.45,
          end + 0.45,
          0,
          edge * 2,
        );
        for (const path of sidePaths(road))
          strip(
            path.kind === "sidewalk" ? pavements : cycle,
            a,
            yaw,
            i - 0.18,
            end + 0.18,
            path.offset,
            path.width,
          );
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
    for (const { point, yaw, zebra, road } of net.crossings) {
      if (!zebra || distance(point, center) > radius || isHidden(point, road))
        continue;
      for (const offset of zebraOffsets(road))
        strip(lines, point, yaw, -1.5, 1.5, offset, 0.5);
    }
    function board(
      p: Point,
      yaw: number,
      stack: string[],
      y: number,
      estimated: boolean,
    ) {
      const group = new T.Group();
      group.position.set(p[0], height(p), p[1]);
      group.rotation.y = -yaw;
      const top = y + (stack.length - 1) * 1.3;
      stack.forEach((code, index) => {
        const sign = new T.Mesh(panel, boards.get(code) ?? boards.get("?")!);
        sign.position.y = top - index * 1.3;
        group.add(sign);
      });
      if (net.nearest(p).gap >= 0)
        shape(group, slate, 0, top / 2, -0.08, 0.07, top, 0.07);
      else shape(group, slate, 0, top + 0.73, -0.08, 1.36, 0.055, 0.06);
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
      const stack = q.stack ?? [q.code ?? "?"];
      let y = net.nearest(pos).gap < -0.5 ? 4.8 : 2.55;
      while (
        placed.some(
          (b) =>
            distance(b.p, pos) < 1.15 &&
            stack.some((_, i) => Math.abs(b.y - y - i * 1.3) < 1.25),
        )
      )
        y += 1.3;
      stack.forEach((_, i) => placed.push({ p: pos, y: y + i * 1.3 }));
      const marker = board(
        pos,
        ((q.heading ?? 0) * Math.PI) / 180,
        stack,
        y,
        q.direction !== "feature" && q.direction !== "manual",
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
      road,
      stop,
      giveWay,
      node,
    } of net.controls) {
      if (distance(p, center) > radius || !lanes || isHidden(p, road)) continue;
      const width = laneWidth(road);
      if (node !== undefined) {
        if (seen.has(node)) continue;
        seen.add(node);
      }
      const side = move(p, yaw, 0, edge + 0.35);
      if (giveWay || stop) {
        const code = stop ? "206" : "205";
        if (!visibleSigns.some((s) => representsControl(s, node, road.id)))
          board(side, yaw, [code], 2.6, false);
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
      lamps.push({ bulbs, yaw, way: road.id, node });
    }
    for (const [vertices, color] of [
      [ground, 0xa2bd85],
      [asphalt, 0x515968],
      [pavements, 0xb9b7ac],
      [cycle, 0xb77b6c],
      [shared, 0xb69b87],
      [lines, white],
    ] as const) {
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
      city.add(
        new T.Mesh(geo, new T.MeshBasicMaterial({ color, side: T.DoubleSide })),
      );
    }
  }
  const { car, updateLights, updateWheels } = createTrainingCar();
  scene.add(car);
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
    vehicle: VehiclePose,
    blink: number,
    active: Road,
    seconds: number,
    view: View | "side",
    actors: Actor[],
    cycle: SignalCycle,
  ) {
    const { p, yaw, braking, speed, travel, curvature } = vehicle;
    loadArea(p, active);
    // Keep an unassigned signal dark. A permanently red bulb would imply a
    // working clock and leave drivers waiting for a green that cannot occur.
    const phases = lamps.map(
      (l) => cycle.clockFor(l.node, l.way, l.yaw)?.(seconds) ?? -1,
    );
    const state = [
      p[0],
      p[1],
      yaw,
      braking,
      speed < 0,
      travel,
      curvature,
      blink,
      ...phases,
      view,
      active.id,
      actors.length ? seconds : "",
      canvas.width,
      canvas.height,
    ].join(",");
    if (previous === state) return;
    previous = state;
    updateTraffic(actors, seconds);
    const y = height(p);
    car.position.set(p[0], y, p[1]);
    const pitch = Math.atan(net.grade(p, yaw));
    car.rotation.set(pitch, -yaw, 0, "YXZ");
    updateLights(braking, blink, speed < 0);
    updateWheels(travel, curvature);
    for (const [index, lamp] of lamps.entries()) {
      const state = phases[index]!;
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
    if (view === "side") {
      // Frame both bumpers and the stop line even on portrait screens.
      const span =
        2 * Math.tan(T.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
      const eye = move(p, yaw, -1.6, -Math.max(4.5, 6.4 / span));
      car.visible = true;
      camera.position.set(eye[0], y + 2.35, eye[1]);
      camera.lookAt(p[0], y + 0.69, p[1]);
      canvas.style.transform = "";
      renderer.render(scene, camera);
      return;
    }
    const chase = view === "chase";
    car.visible = chase;
    const shoulder = view.endsWith("Shoulder");
    const side = view.startsWith("left")
      ? -1
      : view.startsWith("right")
        ? 1
        : 0;
    const eye = chase
      ? move(p, yaw, camera.aspect < 1 ? -9.65 : -8.8)
      : move(p, yaw, 0.5, shoulder ? -0.38 : side * 0.96);
    const look = chase
      ? yaw
      : yaw + (shoulder ? side * 1.95 : Math.PI - side * 0.38);
    camera.position.set(eye[0], y + (chase ? 4.3 : 1.43), eye[1]);
    camera.rotation.set(
      chase ? -0.205 + pitch * 0.45 : -0.07 + Math.atan(net.grade(p, look)),
      -look,
      0,
      "YXZ",
    );
    canvas.style.transform = !chase && !shoulder ? "scaleX(-1)" : "";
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
