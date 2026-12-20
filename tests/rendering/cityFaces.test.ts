import assert from "node:assert/strict";
import test from "node:test";
import { signFace } from "#web/rendering/roadSigns.ts";
import { supportedFace } from "#core/data/signFaces.ts";
import { signLabel } from "#core/data/signs.ts";

test("the bridge limit is explicit and never inferred from bare 265", () => {
  assert.equal(supportedFace("265-3.8"), true);
  assert.equal(signLabel("265-3.8"), "限高 3.8 米");
  assert.equal(signLabel("265"), "限高（高度未知）");
  for (const code of ["265", "265-", "265-0", "265-3.8?", "265-3.8m"])
    assert.equal(supportedFace(code), false);
});

test("town faces draw locally with German decimals and landscape play streets", async () => {
  // Capture the canvas drawing commands without a browser or external images.
  const text: string[] = [];
  const panels: number[][] = [];
  const ctx = {
    fillText: (s: string) => text.push(s),
    roundRect: (_x: number, _y: number, w: number, h: number) =>
      panels.push([w, h]),
    beginPath() {},
    arc() {},
    fill() {},
    stroke() {},
    clip() {},
    fillRect() {},
  };
  Object.assign(globalThis, {
    document: { createElement: () => ({ getContext: () => ctx }) },
    Path2D: class {},
  });
  try {
    await signFace("265-3.8");
    await signFace("265");
    assert.deepEqual(text, ["3,8 m", "?"]);
    for (const code of ["325.1", "325.2", "274.1", "274.2", "314", "357"]) {
      await signFace(code, true);
      assert.deepEqual(panels.pop(), [
        244,
        code.startsWith("325.") ? 162 : 244,
      ]);
    }
    assert.deepEqual(text.slice(2), ["30", "ZONE", "30", "ZONE"]);
  } finally {
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "Path2D");
  }
});
