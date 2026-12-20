import { delta } from "../roads/geometry.ts";

export function lightPhase(seconds: number, opposite = false) {
  const t = (seconds + (opposite ? 12 : 0)) % 24;
  return t < 7 ? 0 : t < 8 ? 3 : t < 16 ? 2 : t < 19 ? 1 : 0;
}

// A brief steering correction should not count as a turn. Save the indicator
// at the start of the manoeuvre so switching it on mid-turn cannot erase a miss.
export class TurnJudge {
  start = 0;
  signal = 0;
  turn = 0;
  update(yaw: number, approach: number, indicator: number) {
    const angle = delta(yaw, approach);
    const side = Math.sign(angle);
    if (this.turn) return;
    if (Math.abs(angle) < 0.11) {
      this.start = 0;
      return;
    }
    if (this.start !== side) {
      this.start = side;
      this.signal = indicator;
    }
    if (Math.abs(angle) < 0.52) return;
    this.turn = side;
    const label = side === 1 ? "右转" : "左转";
    if (!this.signal)
      return label + (indicator === side ? "转向灯开启过晚" : "前未打转向灯");
    if (this.signal !== side) return label + "前打错了方向灯";
    if (indicator !== side) return label + "时未保持正确转向灯";
  }
}
