import * as T from "three";

// Driver and mirrors share the cabin's local coordinates. The right mirror
// is further from the driver's eye, so its viewing angles differ from the left.
export const eye = new T.Vector3(-0.36, 1.35, -0.23);
export const forwardPitch = -0.035;
export const mirrorTargets = [-1, 1].map((side) => {
  const position = new T.Vector3(side * 1.06, 1.19, -0.55);
  const offset = position.clone().sub(eye);
  return {
    side,
    position,
    yaw: Math.atan2(offset.x, -offset.z),
    pitch: Math.asin(offset.y / offset.length()) - forwardPitch,
  };
});

function roundedFace(width: number, height: number) {
  const x = width / 2,
    y = height / 2,
    r = 0.045;
  const shape = new T.Shape();
  shape.moveTo(-x + r, -y);
  shape.lineTo(x - r, -y);
  shape.quadraticCurveTo(x, -y, x, -y + r);
  shape.lineTo(x, y - r);
  shape.quadraticCurveTo(x, y, x - r, y);
  shape.lineTo(-x + r, y);
  shape.quadraticCurveTo(-x, y, -x, y - r);
  shape.lineTo(-x, -y + r);
  shape.quadraticCurveTo(-x, -y, -x + r, -y);
  return shape;
}

export function sideMirrors(cabin: T.Group, trim: T.Material) {
  const width = 0.32,
    height = 0.17;
  const glass = new T.ShapeGeometry(roundedFace(width, height));
  const uv = glass.attributes.uv!;
  // Reverse the rear-facing camera image horizontally like the keyboard view.
  for (let i = 0; i < uv.count; i++)
    uv.setXY(i, 0.5 - uv.getX(i) / width, 0.5 + uv.getY(i) / height);
  const housing = new T.ExtrudeGeometry(
    roundedFace(width + 0.03, height + 0.03),
    {
      depth: 0.05,
      bevelEnabled: false,
    },
  );
  const mirrors = mirrorTargets.map(({ side, position }) => {
    const target = new T.WebGLRenderTarget(384, 204);
    const face = new T.Mesh(
      glass,
      new T.MeshBasicMaterial({ map: target.texture, fog: false }),
    );
    face.position.copy(position);
    face.lookAt(eye);
    const rim = new T.Mesh(housing, trim);
    rim.position.z = -0.053;
    face.add(rim);
    const arm = new T.Mesh(new T.BoxGeometry(0.32, 0.04, 0.055), trim);
    arm.position.set(side * 0.97, 1.016, position.z - 0.065);
    arm.rotation.z = side * 0.62;
    cabin.add(face, arm);
    const camera = new T.PerspectiveCamera(36, width / height, 0.1, 160);
    return { side, position, face, camera, target };
  });
  const frustum = new T.Frustum();
  const matrix = new T.Matrix4();
  return function renderMirrors(
    renderer: T.WebGLRenderer,
    scene: T.Scene,
    driver: T.PerspectiveCamera,
  ) {
    driver.updateMatrixWorld();
    cabin.updateMatrixWorld();
    frustum.setFromProjectionMatrix(
      matrix.multiplyMatrices(
        driver.projectionMatrix,
        driver.matrixWorldInverse,
      ),
    );
    // Hide the entire cabin during the rear pass to avoid sampling the
    // render target while writing to it. Skip mirrors outside the viewport.
    cabin.visible = false;
    for (const { side, position, face, camera, target } of mirrors) {
      if (!frustum.intersectsObject(face)) continue;
      camera.position.copy(position).applyMatrix4(cabin.matrixWorld);
      camera.rotation.set(-0.11, side * 0.32 - Math.PI, 0, "YXZ");
      camera.quaternion.premultiply(cabin.quaternion);
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
    }
    renderer.setRenderTarget(null);
    cabin.visible = true;
  };
}
