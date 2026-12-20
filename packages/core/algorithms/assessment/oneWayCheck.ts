import { CAR_LENGTH } from "../../config.ts";
import type { DrivingSession } from "../driving/drivingSession.ts";
import { roadWidth } from "../roads/lanes.ts";
import { local } from "../roads/geometry.ts";
import type { Network } from "../roads/network.ts";
import type { Point, Road } from "../../data/roads.ts";

type Check = { active: boolean; message?: string; basis?: string };
const inactive = { active: false };
const tracking = { active: true };

// A forbidden direction has no routing edge. Check the physical road only
// where a signed entrance or a complete one-way ring establishes direction.
export function createOneWayCheck(net: Network) {
  let run:
    | { road: Road; start: Point; fromGate: boolean; reported: boolean }
    | undefined;

  return (session: DrivingSession): Check => {
    const { currentRoad: road, currentEdge, speed, yaw, p } = session;
    if (run?.road !== road || currentEdge) run = undefined;
    const gate = road.noEntryIndex;
    const ring =
      road.roundabout &&
      road.nodeIds?.length &&
      road.nodeIds[0] === road.nodeIds.at(-1);
    if (
      !session.free ||
      currentEdge ||
      road.profile?.directionSource !== "oneway" ||
      (gate === undefined && !ring)
    )
      return inactive;

    // Keep an existing finding latched across a stop or brief correction.
    // Reversing never starts a new event or counts towards forward travel.
    if (run?.reported) return tracking;
    if (speed < 0) {
      run = undefined;
      return inactive;
    }

    const segment = net.nearby(p).find((s) => {
      if (s.road !== road || Math.cos(yaw - s.yaw) > -0.7) return false;
      const { ahead, right } = local(p, s.a, s.yaw);
      // Allow gaps between curved chords, never across the signed boundary.
      const end = s.length + (s.i + 1 === gate ? 0 : 0.3);
      return (
        ahead >= -0.3 && ahead < end && Math.abs(right) <= roadWidth(road) / 2
      );
    });
    if (!segment) {
      run = undefined;
      return inactive;
    }

    const outside = gate !== undefined && segment.i >= gate;
    run ??= { road, start: [...p], fromGate: outside, reported: false };
    if (speed === 0 || outside) return tracking;

    if (run.fromGate) {
      run.reported = true;
      return {
        active: true,
        message: "从禁止驶入端进入单行道",
        basis: "标志 267 · 车辆从禁入侧越过标志，驶向单行道内",
      };
    }

    // Away from a gate require a full car length against the local tangent.
    // A brief alignment with an opposing chord while turning is ambiguous.
    if (local(p, run.start, segment.yaw).ahead > -CAR_LENGTH) return tracking;
    run.reported = true;
    return {
      active: true,
      message: ring ? "环岛内逆行" : "单行道逆行",
      basis: "沿单向路段的相反方向前进至少一个车身长度",
    };
  };
}
