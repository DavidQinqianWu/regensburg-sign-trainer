import * as T from "three";
import type { View } from "#core/algorithms/assessment/examiner.ts";
import { shoulderSeconds } from "#core/algorithms/assessment/observation.ts";
import { eye, forwardPitch, sideMirrors } from "./sideMirrors.ts";

const shoulderAngle = T.MathUtils.degToRad(112);

// Keep 62° vertically on wide displays, 90° across near-square screens,
// and at least 74° across tall phones to show the kerbside signal at the
// line. Maintain a constant focal length throughout each drive.
export function driverFieldOfView(aspect: number) {
  const minHalfWidth = Math.tan(T.MathUtils.degToRad(37));
  const halfHeight = T.MathUtils.clamp(
    1 / aspect,
    Math.tan(T.MathUtils.degToRad(31)),
    1,
  );
  return T.MathUtils.radToDeg(
    2 * Math.atan(Math.max(halfHeight, minHalfWidth / aspect)),
  );
}

// Rotate about the driver's eye, never about the centre of the road. Use
// simulation time so holding a key works at rest and pausing freezes the view.
export function headTurn() {
  let angle = 0,
    last = -Infinity;
  return (view: View | "side", time: number, snap = false) => {
    const target =
      view === "leftShoulder"
        ? -shoulderAngle
        : view === "rightShoulder"
          ? shoulderAngle
          : 0;
    const dt = time - last;
    last = time;
    const step = (shoulderAngle * dt) / shoulderSeconds;
    if (
      snap ||
      dt < 0 ||
      dt > 0.2 ||
      time === 0 ||
      (!target && view !== "chase")
    )
      angle = target;
    else angle += T.MathUtils.clamp(target - angle, -step, step);
    return angle;
  };
}

// A separate interior lets the driver see through the exterior model's
// opaque glazed shell. The camera and cabin share a single vehicle transform.
export function driverCabin() {
  const cabin = new T.Group();
  const trim = new T.MeshStandardMaterial({ color: 0x151d27, roughness: 0.87 });
  const graphite = new T.MeshStandardMaterial({
    color: 0x333f49,
    roughness: 0.74,
  });
  const silver = new T.MeshStandardMaterial({
    color: 0x9caab5,
    metalness: 0.24,
  });
  const blue = new T.MeshBasicMaterial({ color: 0x51b5ec });
  const renderMirrors = sideMirrors(cabin, trim);
  function block(
    material: T.Material,
    width: number,
    height: number,
    depth: number,
    x: number,
    y: number,
    z: number,
  ) {
    const part = new T.Mesh(new T.BoxGeometry(width, height, depth), material);
    part.position.set(x, y, z);
    cabin.add(part);
    return part;
  }
  // Bonnet and raised outside creases, just visible above the dash.
  const hood = new T.PlaneGeometry(1.58, 1.14, 36, 16);
  const vertices = hood.attributes.position!;
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i),
      d = vertices.getY(i) + 0.57;
    const crease =
      0.026 * Math.exp(-(((Math.abs(x) - 0.58 - 0.04 * d) / 0.07) ** 2));
    vertices.setXYZ(
      i,
      x * (1 - 0.04 * d),
      1.01 - 0.14 * d * d - 0.045 * x * x + crease,
      -0.94 - d + 0.14 * x * x,
    );
  }
  hood.computeVertexNormals();
  cabin.add(new T.Mesh(hood, silver));
  block(trim, 1.66, 0.24, 0.39, 0, 0.921, -0.894);
  block(graphite, 1.64, 0.08, 0.35, 0, 0.89, -0.79);
  block(blue, 1.61, 0.004, 0.014, 0, 0.929, -0.615);
  for (const side of [-1, 1]) {
    block(trim, 0.085, 0.95, 2.8, side * 0.82, 0.47, 0.28);
    block(graphite, 0.095, 0.025, 2.76, side * 0.814, 0.95, 0.28);
    block(silver, 0.015, 0.012, 2.7, side * 0.77, 0.926, 0.28);
    block(trim, 0.14, 0.84, 0.36, side * 0.78, 1.3, 1.56);
    block(trim, 0.16, 0.09, 2.12, side * 0.74, 1.62, 0.59);
    // Keep the side windows clear for the blind-spot view.
    const pillar = block(trim, 0.042, 0.99, 0.042, side * 0.785, 1.29, -0.704);
    pillar.rotation.set(0.81, 0, side * 0.07);
  }
  block(trim, 1.59, 0.96, 0.31, 0, 0.47, 1.65);
  block(trim, 1.63, 0.9, 0.16, 0, 0.465, -0.8);
  block(trim, 1.59, 0.09, 0.14, 0, 1.62, -0.408);
  block(trim, 1.58, 0.055, 2.03, 0, 1.65, 0.57);
  const wheel = new T.Group();
  wheel.position.set(eye.x, 0.913, -0.68);
  wheel.rotation.x = -0.31;
  wheel.add(new T.Mesh(new T.TorusGeometry(0.18, 0.018, 12, 72), trim));
  for (const s of [-1, 1]) {
    const spoke = new T.Mesh(new T.BoxGeometry(0.15, 0.041, 0.025), graphite);
    spoke.position.x = s * 0.095;
    spoke.rotation.z = s * 0.14;
    wheel.add(spoke);
  }
  const centre = new T.Mesh(
    new T.CylinderGeometry(0.075, 0.081, 0.047, 32),
    trim,
  );
  centre.rotation.x = Math.PI / 2;
  wheel.add(centre);
  const mark = new T.Mesh(
    new T.TorusGeometry(0.18, 0.0195, 12, 4, 0.065),
    blue,
  );
  mark.rotation.z = Math.PI / 2 - 0.0325;
  wheel.add(mark);
  cabin.add(wheel);
  function place(
    camera: T.PerspectiveCamera,
    vehicle: T.Object3D,
    look: number,
    curvature: number,
    pitch = 0,
  ) {
    cabin.position.copy(vehicle.position);
    cabin.quaternion.copy(vehicle.quaternion);
    wheel.rotation.z = -curvature * 5.2 * Math.PI;
    camera.position
      .copy(eye)
      .applyQuaternion(cabin.quaternion)
      .add(cabin.position);
    camera.rotation.set(pitch + forwardPitch, -look, 0, "YXZ");
    camera.quaternion.premultiply(cabin.quaternion);
  }
  return { cabin, place, renderMirrors };
}
