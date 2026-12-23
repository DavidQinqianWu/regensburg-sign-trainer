import { local } from "../algorithms/roads/geometry.ts";
import type { Point } from "../data/roads.ts";
import { boardLines, important } from "./nameSigns.ts";
import { landmarkKinds, type SurroundingsSource } from "./surroundings.ts";

// The next well-known place beside the road ahead: a church, a petrol
// station, a supermarket. Its board stands in the scene, so the driver can
// match the name with the view.
export function landmarkGuide(source: Pick<SurroundingsSource, "landmarks">) {
  const items = source.landmarks.flatMap(([k, name, x, z]) => {
    const kind = landmarkKinds[k - 1];
    return kind && important(kind, name) ? [{ name: boardLines(name).join(" "), p: [x, z] as Point }] : [];
  });
  return (p: Point, yaw: number) => {
    let best: { name: string; metres: number; side: "left" | "right" } | undefined;
    for (const { name, p: at } of items) {
      if (Math.abs(at[0] - p[0]) > 200 || Math.abs(at[1] - p[1]) > 200) continue;
      const { ahead, right } = local(at, p, yaw);
      if (ahead < 8 || ahead > 190 || Math.abs(right) > 65 || Math.abs(right) > ahead * 1.6 || (best && best.metres <= ahead)) continue;
      best = { name, metres: ahead, side: right < 0 ? "left" : "right" };
    }
    return best;
  };
}
