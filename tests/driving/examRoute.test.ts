import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { approachMap } from "#core/algorithms/roads/approaches.ts";
import {
  examRoutes,
  createExamNavigator,
  type ExamRoute,
} from "#core/algorithms/driving/examRoute.ts";
import { speakInstruction, stopInstruction } from "#web/pages/drive/instructions.ts";
import type { MapData, Point, Road } from "#core/data/roads.ts";
import type { Traffic } from "#core/data/traffic.ts";
import {
  validateCity,
  isExamEligible,
} from "#core/algorithms/assessment/validation.ts";

test("seeded exam routes follow eligible pilot paths and reach their destination offline", () => {
  const city: MapData = JSON.parse(readFileSync("public/city.json", "utf8"));
  const traffic: Traffic = JSON.parse(
    readFileSync("public/traffic.json", "utf8"),
  );
  const model = approachMap(city, traffic);
  const report = validateCity(city, traffic, "sample", model);
  const routes = examRoutes(model, report, 8);
  assert.ok(routes.length >= 2);
  assert.deepEqual(routes, examRoutes(model, report, 8));
  assert.deepEqual(examRoutes(model, { ...report, eligibleWays: [] }), []);
  for (const route of routes) {
    const { path, start } = route;
    assert.equal(
      path[0],
      model.junctions.edge(start.way, start.segment, start.reverse),
    );
    assert.ok(
      isExamEligible(
        report,
        path.map((e) => e.road.id),
      ),
    );
    const nav = createExamNavigator(model, report, route);
    for (const e of path) {
      const result = nav.update(e, e.road.points[e.i + Number(!e.reverse)]!);
      assert.equal(result.rerouted, false);
      assert.equal(result.offRoute, false);
      assert.equal(result.finished, e === path.at(-1));
      assert.ok(result.instruction.length > 0);
    }
    assert.equal(nav.update(undefined, [0, 0]).finished, true);
  }
  assert.equal(speakInstruction("Geradeaus."), false);
  stopInstruction();
});

// 1 -> 2 -> 3 is the intended route. A right turn onto 4 can rejoin 3 via 5.
function setup() {
  const road = (id: number, nodes: number[], points: Point[]): Road => ({
    id,
    lanes: 1,
    forward: 1,
    name: String(id),
    marked: true,
    nodeIds: nodes,
    points,
  });
  const city: MapData = {
    heights: [
      [330, 330],
      [330, 330],
    ],
    roads: [
      road(
        1,
        [10, 20],
        [
          [0, 120],
          [0, 0],
        ],
      ),
      road(
        2,
        [20, 30],
        [
          [0, 0],
          [0, -30],
        ],
      ),
      road(
        3,
        [30, 40],
        [
          [0, -30],
          [0, -60],
        ],
      ),
      road(
        4,
        [20, 50],
        [
          [0, 0],
          [30, 0],
        ],
      ),
      road(
        5,
        [50, 60, 30],
        [
          [30, 0],
          [30, -30],
          [0, -30],
        ],
      ),
    ],
    routing: {
      ways: Object.fromEntries(
        [1, 2, 3, 4, 5].map((id) => [id, { oneway: "yes" }]),
      ),
      restrictions: [],
      unsupported: [],
    },
  };
  const traffic: Traffic = { lamps: [], signs: [], observations: [] };
  const model = approachMap(city, traffic);
  const report = validateCity(city, traffic, "fixture", model);
  const route: ExamRoute = {
    id: "test",
    title: "test",
    path: [1, 2, 3].map((id) => model.junctions.edge(id, 0)!),
    start: { way: 1, segment: 0, at: 0, reverse: false },
    metres: 180,
  };
  return { model, route, report, alternate: model.junctions.edge(4, 0)! };
}

test("announce the next decision in advance, keep the target after a wrong turn", () => {
  const { model, report, route, alternate } = setup();
  const nav = createExamNavigator(model, report, route);
  assert.match(
    nav.update(route.path[0], [0, 120]).instruction,
    /Straßenverlauf/,
  );
  assert.match(nav.update(route.path[0], [0, 70]).instruction, /geradeaus/);
  assert.equal(nav.update(undefined, [0, 0]).rerouted, false);
  assert.equal(nav.update(alternate, [4, 0]).rerouted, true);
  assert.deepEqual(
    nav.path.map((e) => e.road.id),
    [4, 5, 5, 3],
  );
  assert.equal(nav.update(alternate, [8, 0]).rerouted, false);
  assert.equal(nav.update(nav.path.at(-1), [0, -60]).finished, true);
});

test("no detour or initial path can traverse a quarantined intermediate way", () => {
  const { model, report, route, alternate } = setup();
  const blocked = { ...report, eligibleWays: [1, 2, 3, 4] };
  const nav = createExamNavigator(model, blocked, route);
  assert.equal(nav.update(alternate, [4, 0]).offRoute, true);
  assert.equal(nav.update(route.path[1], [0, -10]).offRoute, false);
  assert.throws(
    () =>
      createExamNavigator(model, { ...report, eligibleWays: [1, 3] }, route),
    /eligible/,
  );
  assert.throws(
    () =>
      createExamNavigator(model, report, {
        ...route,
        path: [route.path[0]!, route.path[2]!],
      }),
    /eligible/,
  );
});
