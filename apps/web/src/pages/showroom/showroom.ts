import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { showroomModel } from "./showroomModel.ts";

const canvas = document.querySelector<HTMLCanvasElement>("#car-stage")!;
const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
const scene = new T.Scene();
const { car, centreY, frameWidth, updateLights, updateWheels } =
  showroomModel(render);
const key = new T.DirectionalLight(0xfff6ea, 1.65);
key.position.set(-5, 8, -4);
const rim = new T.DirectionalLight(0xe4efff, 0.65);
rim.position.set(4, 5, 6);
scene.add(car, key, rim, new T.HemisphereLight(0xfffcfa, 0xd9d8d6, 1.35));

const camera = new T.PerspectiveCamera(20, 1, 0.1, 50);
const controls = new OrbitControls(camera, canvas);
const centre = new T.Vector3(0, centreY, 0);
controls.target.copy(centre);
controls.cursor.copy(centre);
controls.maxTargetRadius = 1.95;
controls.rotateSpeed = 0.65;
controls.minDistance = 4;
controls.maxDistance = 16;
controls.minPolarAngle = Math.PI / 7;
controls.maxPolarAngle = Math.PI / 2;

const button = (id: string) =>
  document.querySelector<HTMLButtonElement>("#car-" + id)!;
const views = document.querySelectorAll<HTMLButtonElement>(
  "#showroom [data-angle]",
);
const radians = (b: HTMLButtonElement) =>
  T.MathUtils.degToRad(Number(b.dataset.angle));
const radius = 10,
  polar = T.MathUtils.degToRad(82.5);
function pose(azimuth: number, angle: number, distance: number) {
  camera.position
    .setFromSphericalCoords(distance, angle, azimuth)
    .add(controls.target);
  controls.update();
}
function render() {
  const horizontal = controls.getAzimuthalAngle();
  for (const view of views)
    view.setAttribute(
      "aria-pressed",
      String(Math.cos(horizontal - radians(view)) > 0.999),
    );
  button("plus").disabled =
    controls.getDistance() <= controls.minDistance + 0.001;
  button("minus").disabled =
    controls.getDistance() >= controls.maxDistance - 0.001;
  renderer.render(scene, camera);
}
function fit() {
  const { clientWidth: w, clientHeight: h } = canvas;
  if (!w || !h) return;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(w, h, false);
  // Keep the lens position fixed across rotations and portrait screens.
  camera.aspect = w / h;
  const height = Math.max(
    h < 480 ? 3.9 : 3.24,
    Math.min(w < 650 ? 5.15 : 5.53, frameWidth) / camera.aspect,
  );
  camera.fov = T.MathUtils.radToDeg(2 * Math.atan(height / (2 * radius)));
  camera.updateProjectionMatrix();
  render();
}
pose(radians(views[0]!), polar, radius);
fit();
new ResizeObserver(fit).observe(canvas);
controls.addEventListener("change", render);

let transition = 0;
const cancelMove = () => cancelAnimationFrame(transition);
controls.addEventListener("start", cancelMove);
for (const view of views)
  view.onclick = () => {
    cancelMove();
    const azimuth = controls.getAzimuthalAngle(),
      angle = controls.getPolarAngle(),
      distance = controls.getDistance();
    const target = radians(view);
    const from = controls.target.clone();
    const delta = Math.atan2(
      Math.sin(target - azimuth),
      Math.cos(target - azimuth),
    );
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      controls.target.copy(centre);
      pose(target, polar, radius);
      return;
    }
    const start = performance.now();
    function turn(now: number) {
      const t = T.MathUtils.smoothstep(now - start, 0, 440);
      controls.target.lerpVectors(from, centre, t);
      pose(
        azimuth + delta * t,
        T.MathUtils.lerp(angle, polar, t),
        T.MathUtils.lerp(distance, radius, t),
      );
      if (t < 1) transition = requestAnimationFrame(turn);
    }
    transition = requestAnimationFrame(turn);
  };
button("plus").onclick = () => {
  cancelMove();
  controls.dollyIn(0.85);
};
button("minus").onclick = () => {
  cancelMove();
  controls.dollyOut(0.85);
};
canvas.onkeydown = (e) => {
  if (!e.code.startsWith("Arrow")) return;
  e.preventDefault();
  cancelMove();
  if (e.code === "ArrowLeft" || e.code === "ArrowRight")
    controls.rotateLeft(e.code === "ArrowLeft" ? 0.1 : -0.1);
  else controls.rotateUp(e.code === "ArrowUp" ? 0.05 : -0.05);
};

let braking = false,
  indicator = 0,
  lit = false;
let motion = 0,
  travel = 0,
  steering = 0,
  targetSteering = 0;
let frame = 0,
  last = 0;

// Keep the body on the turntable. Wheel travel is signed in world metres.
function animateWheels(now: number) {
  const dt = T.MathUtils.clamp((now - last) / 1000, 0, 0.08);
  last = now;
  const speed = braking ? 0 : motion * 1.2;
  travel += speed * dt;
  steering += T.MathUtils.clamp(targetSteering - steering, -3 * dt, 3 * dt);
  updateWheels(travel, steering / 5.2, speed !== 0);
  render();
  frame =
    speed || steering !== targetSteering
      ? requestAnimationFrame(animateWheels)
      : 0;
}
function startWheels() {
  if (frame) return;
  last = performance.now();
  frame = requestAnimationFrame(animateWheels);
}
function choices(name: "motion" | "steer", select: (value: number) => void) {
  const options = document.querySelectorAll<HTMLButtonElement>(
    `#showroom [data-${name}]`,
  );
  for (const option of options) {
    const value = Number(option.dataset[name]);
    option.setAttribute("aria-pressed", String(value === 0));
    option.onclick = () => {
      for (const other of options)
        other.setAttribute("aria-pressed", String(other === option));
      select(value);
      startWheels();
    };
  }
}
choices("motion", (value) => {
  motion = value;
  lights();
});
choices("steer", (value) => {
  targetSteering = value;
});

let interval: number | undefined;
function lights() {
  updateLights?.(braking, lit ? indicator : 0, motion < 0);
  render();
}
function signal(direction: number) {
  window.clearInterval(interval);
  indicator = indicator === direction ? 0 : direction;
  button("left").setAttribute("aria-pressed", String(indicator === -1));
  button("right").setAttribute("aria-pressed", String(indicator === 1));
  lit = true;
  lights();
  if (indicator)
    interval = window.setInterval(() => {
      lit = !lit;
      lights();
    }, 400);
}
button("left").onclick = () => signal(-1);
button("right").onclick = () => signal(1);
button("brake").onclick = () => {
  braking = !braking;
  button("brake").setAttribute("aria-pressed", String(braking));
  startWheels();
  lights();
};
updateWheels(0, 0);
lights();
document.getElementById("car-status")!.hidden = true;
document.querySelector<HTMLElement>(".car-tools")!.hidden = false;
