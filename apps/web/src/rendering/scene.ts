import * as T from "three";
import type { View } from "#core/algorithms/assessment/examiner.ts";
import type { VehiclePose } from "#core/algorithms/driving/drivingSession.ts";
import type { Look } from "#core/algorithms/driving/look.ts";
import { move } from "#core/algorithms/roads/geometry.ts";
import type { SignalCycle } from "#core/algorithms/traffic/signalCycle.ts";
import type { Actor } from "#core/algorithms/traffic/trafficSimulation.ts";
import type { Road } from "#core/data/roads.ts";
import type { LandscapeSource } from "#core/regensburg/landscape.ts";
import type { SurroundingsSource } from "#core/regensburg/surroundings.ts";
import type { Regensburg } from "#core/regensburg/city.ts";
import { loadGroundIndex } from "#core/regensburg/groundPhoto.ts";
import type { NamePlan } from "#core/regensburg/nameSigns.ts";
import { createTrainingCar } from "../models/ix3/trainingCar.ts";
import { driverCabin, driverFieldOfView, headTurn } from "./driverView.ts";
import { createSignAtlas } from "./signAtlas.ts";
import { createSky, horizonColour } from "./sky.ts";
import { createTiles } from "./tiles.ts";
import { createTrafficModels } from "./trafficModels.ts";

export async function createScene(
  canvas: HTMLCanvasElement,
  map: Regensburg,
  cycle: SignalCycle,
  surroundings?: SurroundingsSource,
  names?: NamePlan,
  landscape?: LandscapeSource,
) {
  const { net, traffic } = map;
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  const sharpest = Math.min(1.75, devicePixelRatio);
  let ratio = sharpest;
  renderer.setPixelRatio(ratio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const scene = new T.Scene();
  scene.background = new T.Color(horizonColour);
  scene.fog = new T.FogExp2(horizonColour, 0.0027);
  const sky = createSky(1900);
  scene.add(sky);
  const camera = new T.PerspectiveCamera(54, 1, 0.2, 2400);
  const sun = new T.DirectionalLight(0xffecd0, 2.75);
  const towards = new T.Vector3(-52, 88, 40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1536, 1536);
  Object.assign(sun.shadow.camera, {
    left: -55,
    right: 55,
    top: 55,
    bottom: -55,
    near: 1,
    far: 260,
  });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target, new T.HemisphereLight(0xe6f0ff, 0xb3b39a, 1.32));

  const updateTraffic = createTrafficModels(scene, net);
  const atlas = await createSignAtlas(
    traffic.signs.flatMap((s) => s.stack ?? [s.code ?? ""]),
  );
  const tiles = createTiles(scene, map, atlas, cycle, surroundings, names, landscape, await loadGroundIndex());
  const { car, updateLights, updateWheels } = createTrainingCar();
  car.traverse((o) => (o.castShadow = o instanceof T.Mesh));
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

  // Trade sharpness for a steady frame rate on slower graphics hardware.
  let slow = 0,
    last = 0;
  function adapt(now: number) {
    const frame = now - last;
    last = now;
    if (frame > 250) return;
    slow = slow * 0.97 + (frame > 27 ? 0.03 : 0);
    if (slow < 0.6 || ratio <= 0.7) return;
    ratio = Math.max(0.7, ratio * 0.8);
    slow = 0;
    renderer.setPixelRatio(ratio);
    if (ratio < 0.9) renderer.shadowMap.enabled = false;
    resize();
  }

  let located = false;
  function render(
    vehicle: VehiclePose,
    blink: number,
    active: Road,
    seconds: number,
    view: View | "side",
    actors: Actor[],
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
    const streamed = tiles.update(p, !located);
    located = true;
    const switched = tiles.signals(seconds);
    const state = [
      p[0],
      p[1],
      yaw,
      braking,
      speed < 0,
      travel,
      curvature,
      blink,
      view,
      inside,
      turn,
      gaze?.pitch,
      active.id,
      actors.length ? seconds : "",
      canvas.width,
      canvas.height,
    ].join(",");
    if (!streamed && !switched && previous === state) return;
    previous = state;
    adapt(performance.now());
    updateTraffic(actors, seconds);
    const y = net.height(p, active);
    car.position.set(p[0], y, p[1]);
    const pitch = Math.atan(net.grade(p, yaw, active));
    car.rotation.set(pitch, -yaw, 0, "YXZ");
    updateLights(braking, blink, speed < 0);
    updateWheels(travel, curvature);
    // Move the shadow frustum in whole texels to keep edges from crawling.
    const snap = 110 / 1536;
    const ahead = move(p, yaw, 26);
    sun.target.position.set(
      Math.round(ahead[0] / snap) * snap,
      y,
      Math.round(ahead[1] / snap) * snap,
    );
    sun.position.copy(sun.target.position).add(towards);
    car.visible = true;
    renderer.shadowMap.needsUpdate = true;

    cabin.visible = inside;
    if (inside) {
      place(camera, car, turn, curvature, gaze?.pitch);
      sky.position.copy(camera.position);
      // The shadow of the own car needs its model, the view does not.
      car.visible = false;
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
      camera.position.set(eye[0], y + 2.35, eye[1]);
      camera.lookAt(p[0], y + 0.69, p[1]);
      sky.position.copy(camera.position);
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
    camera.position.set(eye[0], y + (chase ? 4.3 - pitch * 5 : 1.43), eye[1]);
    camera.rotation.set(
      chase
        ? -0.205 + pitch * 0.45
        : -0.07 + Math.atan(net.grade(p, look, active)),
      -look,
      0,
      "YXZ",
    );
    sky.position.copy(camera.position);
    canvas.style.transform = chase ? "" : "scaleX(-1)";
    renderer.render(scene, camera);
  }
  return {
    render,
    faces: atlas.faces,
    get signs() {
      return tiles.signs;
    },
    get statistics() {
      const { calls, triangles } = renderer.info.render;
      return { calls, triangles, tiles: tiles.count, ratio };
    },
    relocate() {
      located = false;
    },
  };
}
