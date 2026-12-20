import test from "node:test";
import assert from "node:assert/strict";
import { driveOptions } from "#web/pages/drive/driveOptions.ts";

const read = (query: string) => driveOptions(new URLSearchParams(query));

test("old deep links cannot select another exercise, location or scoring rule", () => {
  for (const query of [
    "",
    "?quiz",
    "?map&pilot=2",
    "?way=123&segment=7&at=3&reverse=1",
    "?mode=practice&lesson=7",
    "?mode=familiar&inferred=1",
    "?mode=exam&route=3&voice=1",
    "?mode=training&topic=works&speed=1&hazard=1&seed=2",
  ]) {
    assert.deepEqual(
      read(query),
      { density: 2, feedback: true, driverView: true },
      query,
    );
  }
});

test("traffic, feedback and camera remain independent practice preferences", () => {
  for (const density of [0, 1, 2, 3]) {
    assert.deepEqual(
      read("?mode=exam&feedback=0&view=chase&density=" + density),
      {
        density,
        feedback: false,
        driverView: false,
      },
    );
  }
  assert.deepEqual(read("?feedback=1&view=driver&density=2"), {
    density: 2,
    feedback: true,
    driverView: true,
  });
  for (const value of ["", "4", "-1", "2.5", "1e0", "noise"]) {
    assert.deepEqual(
      read("?density=" + value + "&feedback=no&view=unknown"),
      read(""),
    );
  }
});
