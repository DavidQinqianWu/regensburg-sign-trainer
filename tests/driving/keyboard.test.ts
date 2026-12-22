import test from "node:test";
import assert from "node:assert/strict";
import { driveKeyboard } from "#web/pages/drive/keyboard.ts";
import { drivingInput } from "#core/algorithms/driving/drivingSession.ts";
import { viewFor } from "#core/algorithms/assessment/examiner.ts";

test("WASD drives and never turns the driver's head", () => {
  const { control } = driveKeyboard();
  const input = (code: string) => drivingInput(new Set([control(code)!]));
  assert.equal(input("KeyW").up, true);
  assert.equal(input("KeyS").down, true);
  assert.equal(input("KeyA").steering, -1);
  assert.equal(input("KeyD").steering, 1);
  for (const [letter, arrow] of [
    ["KeyW", "ArrowUp"],
    ["KeyS", "ArrowDown"],
    ["KeyA", "ArrowLeft"],
    ["KeyD", "ArrowRight"],
  ] as const) {
    assert.equal(control(letter), control(arrow));
    assert.equal(viewFor(new Set([control(letter)!])), "chase");
  }
  assert.equal(control("KeyQ"), undefined);
});

test("a control held by two keys ends with the last one", () => {
  const board = driveKeyboard();
  board.press("KeyW");
  board.press("ArrowUp");
  assert.equal(board.release("KeyW"), undefined);
  assert.equal(board.release("ArrowUp"), "ArrowUp");
  board.press("KeyS");
  board.clear();
  assert.equal(board.release("KeyS"), undefined);
});
