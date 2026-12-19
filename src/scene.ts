import { laneArrows, zebraOffsets } from "./roadPaint.ts";
import { laneWidth } from "./lanes.ts";
import { createTrainingCar } from "./trainingCar.ts";
import { driverCabin, headTurn } from "./driverView.ts";
import { practiceSurface } from "./practiceSurface.ts";
import { practicePark } from "./practicePark.ts";
import { practiceSignalPole } from "./practiceMap.ts";
import * as T from "three";
import { signFace, supportedFace } from "./roadSigns.ts";
import {
  distance,
  local,
  move,
  mapPoint,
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
export async function createScene(
  canvas: HTMLCanvasElement,
  net: Network,
  traffic: Traffic,
) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(1.75, devicePixelRatio));
  const scene = new T.Scene();
  const updateTraffic = createTrafficModels(scene, net);

  scene.background = new T.Color(0xb4dcf6);
  scene.fog = new T.FogExp2(0xd9edf4, 0.011);
  scene.add(practicePark(net, traffic));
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
  const faces = new Map<string, HTMLCanvasElement>();
  const boards = new Map<string, T.MeshBasicMaterial>();
  const backs = new Map<string, T.MeshBasicMaterial>();
  const codes = new Set(
    traffic.signs.flatMap((s) =>
      (s.stack ?? [s.code ?? "?"]).filter(supportedFace),
    ),
  );
  await Promise.all(
    [...codes].map(async (code) => {
      const face = await signFace(code, true);
      faces.set(code, face);
      const map = new T.CanvasTexture(face);
      map.colorSpace = T.SRGBColorSpace;
      boards.set(code, new T.MeshBasicMaterial({ map, alphaTest: 0.5 }));
      const back = face.cloneNode() as HTMLCanvasElement;
      const ctx = back.getContext("2d")!;
      ctx.drawImage(face, 0, 0);
      ctx.globalCompositeOperation = "source-in";
      ctx.fillStyle = "#8895a2";
      ctx.fillRect(0, 0, back.width, back.height);
      const texture = new T.CanvasTexture(back);
      texture.colorSpace = T.SRGBColorSpace;
      backs.set(
        code,
        new T.MeshBasicMaterial({
          map: texture,
          alphaTest: 0.5,
          side: T.BackSide,
        }),
      );
    }),
  );

  const panel = new T.PlaneGeometry(1.02, 1.02);
  const bulbGeo = new T.CircleGeometry(0.246, 32);
  const arrow = new T.Shape();
  arrow.moveTo(-0.22, 0);
  for (const [x, y] of [
    [-0.025, 0.182],
    [-0.025, 0.064],
    [0.19, 0.064],
    [0.19, -0.064],
    [-0.025, -0.064],
    [-0.025, -0.182],
  ] as const)
    arrow.lineTo(x, y);
  arrow.closePath();
  const arrowGeo = new T.ShapeGeometry(arrow);
  const darkLens = new T.MeshBasicMaterial({ color: 0x19232b });
  const lamps: {
    bulbs: T.MeshBasicMaterial[];
    yaw: number;
    way: number;
    node?: number;
    lane: number;
  }[] = [];
  const city = new T.Group();
  scene.add(city);
  const { asphalt, pavements, lines, curbs } = practiceSurface(net);
  const ground: number[] = [];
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
  quad(ground, [-450, -450], [450, -450], [450, 450], [-450, 450], -0.16);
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
      0.045,
    );
  }

  // Paint only actual lane movements. A right branch meets the straight shaft.
  for (const road of net.roads) {
    const arrows = laneArrows(road);
    for (const c of net.controls) {
      if (c.road !== road || c.stop || c.giveWay || c.turn?.length) continue;
      arrows.push({
        point: move(c.point, c.yaw, -12, c.edge - laneWidth(road) / 2),
        yaw: c.yaw,
        paths: [-Math.PI / 2, 0, Math.PI / 2],
        scale: 0.9,
      });
    }
    for (const { point: base, yaw, paths, scale } of arrows) {
      strip(lines, base, yaw, -2.3, 0.14, 0, 0.2);
      for (const turn of paths) {
        const angle = yaw + turn;
        const len = turn === 0 ? 2.45 : 1.26 * scale;
        const origin = turn === 0 ? base : move(base, yaw, 0.12);
        strip(lines, origin, angle, -0.08, len - 0.57 * scale, 0, 0.2);
        const tip = move(origin, angle, len);
        const tail = move(tip, angle, -0.71 * scale);
        quad(
          lines,
          tip,
          tip,
          move(tail, angle, 0, 0.39 * scale),
          move(tail, angle, 0, -0.39 * scale),
          0.045,
        );
      }
    }
  }
  for (const marker of traffic.signs.filter((s) => s.code === "merge-right")) {
    const road = net.roads.find((r) => r.id === marker.candidateWay)!;
    const yaw = ((marker.heading ?? 0) * Math.PI) / 180;
    const end = road.points.at(-2)!;
    for (const d of [22, 8]) {
      const base = move(end, yaw, -d);
      strip(lines, base, yaw, -2.4, -0.14, 0, 0.2);
      const angle = yaw + 0.51;
      strip(lines, base, angle, -0.23, 1.62, 0, 0.2);
      const tip = move(base, angle, 2.38);
      quad(
        lines,
        tip,
        tip,
        move(tip, angle, -0.98, 0.44),
        move(tip, angle, -0.98, -0.44),
        0.045,
      );
    }
  }
  for (const { point, yaw, zebra, road } of net.crossings) {
    if (!zebra) continue;
    for (const offset of zebraOffsets(road))
      strip(lines, point, yaw, -1.5, 1.5, offset, 0.5);
  }
  function board(p: Point, yaw: number, stack: string[], y: number) {
    const group = new T.Group();
    group.position.set(p[0], height(p), p[1]);
    group.rotation.y = -yaw;
    const top = y + (stack.length - 1) * 1.3;
    stack.forEach((code, index) => {
      const sign = new T.Mesh(panel, boards.get(code)!);
      sign.position.y = top - index * 1.3;
      group.add(sign);
      const backing = backs.get(code);
      if (backing) {
        const back = new T.Mesh(panel, backing);
        back.position.set(0, sign.position.y, -0.025);
        group.add(back);
      }
    });

    shape(group, slate, 0, top / 2, -0.08, 0.07, top, 0.07);
    city.add(group);
    return group;
  }
  for (const q of traffic.signs) {
    if (!q.code || !boards.has(q.code)) continue;
    const island = q.code === "222";
    const marker = board(
      mapPoint(q),
      ((q.heading ?? 0) * Math.PI) / 180,
      q.stack ?? [q.code],
      island ? 1.45 : 2.15,
    );
    if (island) {
      marker.scale.setScalar(0.78);
      shape(marker, 0xf5f2ea, 0, 0.78, 0.08, 0.54, 0.9, 0.13);
      for (const y of [0.57, 0.99])
        shape(marker, 0xda3833, 0, y, 0.16, 0.58, 0.15, 0.02).rotation.z =
          -0.49;
    }
    if (q.code === "merge-right") marker.scale.set(1.4, 1.2, 1);
  }
  for (const {
    point: p,
    yaw,
    edge,
    lanes,
    road,
    stop,
    giveWay,
    node,
    turn,
  } of net.controls) {
    const width = laneWidth(road);
    if (giveWay) {
      for (let d = 0.5; d < lanes * width; d += 0.68)
        strip(lines, p, yaw, -0.32, 0, edge - d, 0.39);
      continue;
    }
    strip(
      lines,
      p,
      yaw,
      -0.37,
      0,
      edge - (lanes * width) / 2,
      lanes * width - 0.58,
    );
    if (stop) continue;
    const side = practiceSignalPole(p, yaw, edge);
    const group = new T.Group();
    group.position.set(side[0], height(side), side[1]);
    group.rotation.y = -yaw;
    city.add(group);
    const right = local(side, p, yaw).right;

    // A split approach has a second mast on the divider. Keep the low
    // repeater and its corresponding overhead head on a single clock.
    for (let lane = 0; lane < lanes; lane++) {
      const left = turn?.[lane] === "left";
      const x = edge - width * (lanes - lane - 0.5) - right;
      const mast = left ? edge - lanes * width - right : 0;
      if (left) {
        shape(group, 0xd2cbbc, mast, 0.09, 2.9, 0.76, 0.18, 7.05);
      }
      const span = x - mast;
      shape(group, slate, mast, 2.93, 0, 0.125, 5.86, 0.125);
      shape(group, slate, mast + span / 2, 5.8, 0, Math.abs(span), 0.12, 0.12);
      const bulbs: T.MeshBasicMaterial[] = [];
      for (const [cx, cy, scale] of [
        [mast, 2.38, 0.73],
        [x, 5.5, 1],
      ] as const) {
        shape(
          group,
          0x131e27,
          cx,
          cy,
          0.13,
          0.72 * scale,
          1.84 * scale,
          0.38 * scale,
        );
        for (let j = 0; j < 3; j++) {
          const mat = new T.MeshBasicMaterial();
          const lens = new T.Mesh(bulbGeo, left && j === 2 ? darkLens : mat);
          lens.position.set(
            cx,
            cy + (1 - j) * 0.55 * scale,
            0.13 + 0.2 * scale,
          );
          lens.scale.setScalar(scale);
          group.add(lens);
          if (left) {
            const face = new T.Mesh(arrowGeo, j === 2 ? mat : darkLens);
            face.position.copy(lens.position);
            face.position.z += 0.012;
            face.scale.setScalar(scale);
            group.add(face);
          }
          bulbs.push(mat);
        }
      }
      lamps.push({ bulbs, yaw, way: road.id, node, lane });
    }
  }
  for (const [vertices, color] of [
    [ground, 0x9dbc82],
    [asphalt, 0x545e68],
    [pavements, 0xbeb9ad],
    [curbs, 0xe2dfd4],
    [lines, white],
  ] as const) {
    if (!vertices.length) continue;
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
    city.add(
      new T.Mesh(geo, new T.MeshBasicMaterial({ color, side: T.DoubleSide })),
    );
  }
  const { car, updateLights, updateWheels } = createTrainingCar();
  scene.add(car);
  const { cabin, place } = driverCabin();
  const glance = headTurn();
  scene.add(cabin);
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
    driver = false,
    replay = false,
  ) {
    const { p, yaw, braking, speed, travel, curvature } = vehicle;
    const turn = glance(view, seconds, replay);
    const inside =
      (view === "chase" && driver) || view.endsWith("Shoulder") || turn !== 0;
    const fov = camera.aspect < 1 ? (inside ? 88 : 72) : inside ? 62 : 54;
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }

    // Keep an unassigned signal dark. A permanently red bulb would imply a
    // working clock and leave drivers waiting for a green that cannot occur.
    const phases = lamps.map(
      (l) => cycle.clockFor(l.node, l.way, l.yaw, l.lane)?.(seconds) ?? -1,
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
      inside,
      turn,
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

    cabin.visible = inside;
    if (inside) {
      car.visible = false;
      place(camera, car, turn, curvature);
      canvas.style.transform = "";
      renderer.render(scene, camera);
      return;
    }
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
    const side = view.startsWith("left")
      ? -1
      : view.startsWith("right")
        ? 1
        : 0;
    const eye = chase
      ? move(p, yaw, camera.aspect < 1 ? -9.65 : -8.8)
      : move(p, yaw, 0.5, side * 0.96);
    const look = chase ? yaw : yaw + Math.PI - side * 0.38;
    camera.position.set(eye[0], y + (chase ? 4.3 : 1.43), eye[1]);
    camera.rotation.set(
      chase ? -0.205 + pitch * 0.45 : -0.07 + Math.atan(net.grade(p, look)),
      -look,
      0,
      "YXZ",
    );
    canvas.style.transform = chase ? "" : "scaleX(-1)";
    renderer.render(scene, camera);
  }
  return { render, faces, signs: traffic.signs };
}
