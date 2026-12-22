import * as T from "three";

// A painted sky dome that follows the camera. Its horizon has the colour of
// the fog, so distant hills fade into it without an edge.
export const horizonColour = 0xdbe8ee;
export function createSky(radius: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 1024;
  const c = canvas.getContext("2d")!;
  const sky = c.createLinearGradient(0, 0, 0, 1024);
  sky.addColorStop(0, "#4f93d2");
  sky.addColorStop(0.3, "#86bbe4");
  sky.addColorStop(0.47, "#c9e0ec");
  sky.addColorStop(0.505, "#dbe8ee");
  sky.addColorStop(1, "#dbe8ee");
  c.fillStyle = sky;
  c.fillRect(0, 0, 2048, 1024);
  let seed = 11;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 26; i++) {
    const [x, y] = [random() * 2048, 250 + random() * 200];
    const size = 26 + random() * 46;
    for (let k = 0; k < 16; k++) {
      const px = x + (random() - 0.5) * size * 5,
        py = y + (random() - 0.6) * size * 0.7,
        r = size * (0.45 + random() * 0.6);
      for (const wrap of [-2048, 0, 2048]) {
        const g = c.createRadialGradient(px + wrap, py, 0, px + wrap, py, r);
        g.addColorStop(0, "rgba(255,255,255,.3)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        c.fillStyle = g;
        c.fillRect(px + wrap - r, py - r, 2 * r, 2 * r);
      }
    }
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const dome = new T.Mesh(
    new T.SphereGeometry(radius, 40, 24),
    new T.MeshBasicMaterial({ map, side: T.BackSide, fog: false, depthWrite: false }),
  );
  dome.renderOrder = -1;
  dome.frustumCulled = false;
  return dome;
}
