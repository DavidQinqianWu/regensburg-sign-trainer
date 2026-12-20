import { practiceMarkings } from "#core/practice/practiceMarkings.ts";
import { laneWidth } from "#core/algorithms/roads/lanes.ts";
import { local, move, mapPoint } from "#core/algorithms/roads/geometry.ts";
import type { Road, Point } from "#core/data/roads.ts";
import type { Network } from "#core/algorithms/roads/network.ts";
import { createTrainingCar } from "../models/ix3/trainingCar.ts";
import { driverCabin, driverFieldOfView, headTurn } from "./driverView.ts";
import { practiceSurface } from "#core/practice/practiceSurface.ts";
import { practicePark } from "../models/scenery/practicePark.ts";
import { passage, practiceSignalPole } from "#core/practice/practiceMap.ts";
import { practiceBridge } from "../models/scenery/practiceBridge.ts";
import { cityPaths } from "#core/practice/cityPaths.ts";
import * as T from "three";
import { signFace } from "./roadSigns.ts";
import { supportedFace } from "#core/data/signFaces.ts";
import type { Traffic } from "#core/data/traffic.ts";
import type { Look } from "#core/algorithms/driving/look.ts";
import type { View } from "#core/algorithms/assessment/examiner.ts";
import type { VehiclePose } from "#core/algorithms/driving/drivingSession.ts";
import type { Actor } from "#core/algorithms/traffic/trafficSimulation.ts";
import { createTrafficModels } from "./trafficModels.ts";
import type { SignalCycle } from "#core/algorithms/traffic/signalCycle.ts";

// Construct the same scene objects for WebGL and offline sightline checks.
export function roadFixtures(
  net: Network,
  traffic: Traffic,
  boards: Map<string, T.MeshBasicMaterial>,
  backs: Map<string, T.MeshBasicMaterial>,
) {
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
  const slate = 0x344354;
  const { height } = net;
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
    // Keep the yield triangle in sight above the preceding zone-end sign.
    const zoneExit =
      q.code === "205" &&
      net.roads.some(
        (r) =>
          r.id === q.candidateWay &&
          (r.kind === "living_street" ||
            r.rules?.["maxspeed:type"] === "DE:zone30"),
      );
    const marker = board(
      mapPoint(q),
      ((q.heading ?? 0) * Math.PI) / 180,
      q.stack ?? [q.code],
      island ? 1.45 : zoneExit ? 3.45 : 2.15,
    );
    marker.name = q.id;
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
    if (stop || giveWay) continue;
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
        // The splitter still starts before the keep-right board and ends
        // just past the mast even with the lights farther beyond the line.
        shape(group, 0xd2cbbc, mast, 0.09, 3.6, 0.76, 0.18, 8.1);
      }
      const span = x - mast;
      shape(group, slate, mast, 2.93, 0, 0.125, 5.86, 0.125);
      shape(group, slate, mast + span / 2, 5.8, 0, Math.abs(span), 0.12, 0.12);
      const bulbs: T.MeshBasicMaterial[] = [];
      for (const [cx, cy, scale] of [
        [mast, 2.18, 0.73],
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
  return { city, lamps };
}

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
  scene.add(practicePark(net, traffic), practiceBridge(net, passage));
  const camera = new T.PerspectiveCamera(54, 1, 0.1, 320);
  const sun = new T.DirectionalLight(0xffefd6, 2.25);
  sun.position.set(-38, 63, 29);
  scene.add(sun, new T.HemisphereLight(0xfffaff, 0xd3dbff, 1.65));

  const white = 0xfaf8ed;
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

  const { city, lamps } = roadFixtures(net, traffic, boards, backs);
  scene.add(city);
  const { asphalt, pavements, lines, curbs, island, shared } =
    practiceSurface(net);
  const { cycle, dashes, walkway } = cityPaths(net);
  pavements.push(...walkway);
  lines.push(...dashes);
  const paint = practiceMarkings(net, traffic);
  for (const mesh of [
    asphalt,
    pavements,
    lines,
    curbs,
    island,
    paint,
    cycle,
    shared,
  ])
    for (let i = 0; i < mesh.length; i += 3)
      mesh[i + 1] = mesh[i + 1]! + height([mesh[i]!, mesh[i + 2]!]);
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
  // Keep the horizon beyond the camera even on the outermost bend.
  const bounds = new T.Box2();
  for (const road of net.roads)
    for (const [x, z] of road.points) bounds.expandByPoint(new T.Vector2(x, z));
  const { min, max } = bounds.expandByScalar(camera.far + 12);
  quad(
    ground,
    [min.x, min.y],
    [max.x, min.y],
    [max.x, max.y],
    [min.x, max.y],
    -0.16,
  );
  for (const [vertices, color] of [
    [ground, 0x9dbc82],
    [asphalt, 0x545e68],
    [shared, 0xa48e7e],
    [cycle, 0xb94840],
    [island, 0x598841],
    [pavements, 0xbeb9ad],
    [curbs, 0xe2dfd4],
    [lines, white],
    [paint, white],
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
  const { cabin, place, renderMirrors } = driverCabin();
  const glance = headTurn();
  scene.add(cabin);
  let previous = "";
  let insideFov: number;
  function resize() {
    previous = "";
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    insideFov = driverFieldOfView(camera.aspect);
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
    gaze?: Look,
  ) {
    const { p, yaw, braking, speed, travel, curvature } = vehicle;
    const turn = gaze?.yaw ?? glance(view, seconds, replay);
    const inside =
      !!gaze ||
      (view === "chase" && driver) ||
      view.endsWith("Shoulder") ||
      turn !== 0;
    const fov = inside ? insideFov : camera.aspect < 1 ? 72 : 54;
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
      gaze?.pitch,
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
      place(camera, car, turn, curvature, gaze?.pitch);
      renderMirrors(renderer, scene, camera);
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
