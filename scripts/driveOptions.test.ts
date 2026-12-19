import test from "node:test";
import assert from "node:assert/strict";
import { driveOptions } from "../src/driveOptions.ts";

test("mode changes cannot inherit a training overlay or enable speed scoring implicitly", () => {
  const read = (query: string) => driveOptions(new URLSearchParams(query));
  const training = read("?topic=works&seed=3&hazard=1");
  assert.equal(training.topic, "works");
  assert.ok(training.hazard);
  assert.equal(training.scoreSpeed, false);
  const familiar = read(
    "?way=123&topic=works&seed=3&hazard=1&speed=1&inferred=0",
  );
  assert.equal(familiar.mode, "familiar");
  assert.equal(familiar.seed, 0);
  assert.equal(familiar.topic, "lesson");
  assert.ok(!familiar.hazard && !familiar.inferred && !familiar.scoreSpeed);
  const exam = read("?mode=exam&hazard=1&topic=merge&density=99");
  assert.ok(!exam.hazard && !exam.inferred && !exam.scoreSpeed);
  assert.equal(exam.density, 1);
  assert.equal(read("?topic=works&speed=1").scoreSpeed, true);
});
