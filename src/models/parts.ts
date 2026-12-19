import * as T from "three";
import { createParts, reflections, type Point } from "../ix3/mesh.ts";

export { pi, sides, type Point } from "../ix3/mesh.ts";

let environment: T.DataTexture | undefined;
export function finish(color: number, roughness = 0.78, metalness = 0) {
  return new T.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    side: T.DoubleSide,
    envMap: roughness < 0.5 ? (environment ??= reflections()) : null,
  });
}

export const rubber = finish(0x191d24);
export const silver = finish(0xd0d8dd, 0.28, 0.72);
export const glass = finish(0x193046, 0.17, 0.34);
export const white = finish(0xf6f5ee);

export function parts() {
  const mesh = createParts(false);
  function rod(
    mat: T.Material,
    a: Point,
    b: Point,
    radius: number,
    end = radius,
  ) {
    const start = new T.Vector3(...a);
    const delta = new T.Vector3(...b).sub(start);
    const geometry = new T.CylinderGeometry(end, radius, delta.length(), 12);
    geometry.translate(0, delta.length() / 2, 0);
    geometry.applyQuaternion(
      new T.Quaternion().setFromUnitVectors(
        new T.Vector3(0, 1, 0),
        delta.normalize(),
      ),
    );
    mesh.add(mat, geometry.translate(...a));
  }
  function ring(mat: T.Material, center: Point, radius: number, tube: number) {
    mesh.add(
      mat,
      new T.TorusGeometry(radius, tube, 8, 40)
        .rotateY(Math.PI / 2)
        .translate(...center),
    );
  }
  return { ...mesh, rod, ring };
}
export type Parts = ReturnType<typeof parts>;
