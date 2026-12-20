import { local } from "../algorithms/roads/geometry.ts";
import type { Network } from "../algorithms/roads/network.ts";
import type { Point } from "../data/roads.ts";
import { laneWidth } from "../algorithms/roads/lanes.ts";

// The same straight street can pass an unsigned junction before it reaches
// a STOP or yield line. Keep that next line out of both live and replay cues.
export function approachControl(
  net: Network,
  p: Point,
  front: Point,
  yaw: number,
) {
  return net.controls.find((s) => {
    if (Math.cos(yaw - s.yaw) < 0.9) return false;
    const { ahead } = local(front, s.point, s.yaw);
    const { right, ahead: origin } = local(p, s.point, s.yaw);
    if (
      ahead > 0 ||
      ahead < -60 ||
      right < s.edge - s.lanes * laneWidth(s.road) ||
      right > s.edge
    )
      return false;
    return !net.junctions.some((point) => {
      const cross = local(point, s.point, s.yaw);
      return (
        Math.abs(cross.right) < s.edge &&
        cross.ahead > origin &&
        cross.ahead < 0
      );
    });
  });
}

// The inspection points are measured on the centre lines. Find the
// segment from its position so adding an upstream node cannot renumber it.
export const places: {
  id: string;
  way: number;
  from: Point;
  reverse: boolean;
  label: string;
  icon: string;
  at: Point;
  size: number;
  description: string;
}[] = [
  {
    id: "central",
    way: 1,
    from: [0, 46],
    reverse: false,
    label: "中心十字路口",
    icon: "222",
    at: [0, 0],
    size: 104,
    description:
      "彩霞南路向北有两条车道。左转与直行、右转分开配灯。中央隔离岛在停止线旁。",
  },
  {
    id: "north",
    way: 2,
    from: [0, -12],
    reverse: false,
    label: "彩霞北路",
    icon: "merge-right",
    at: [0, -66],
    size: 132,
    description:
      "北行左车道逐渐结束，右车道保持直行。再向北是接入环城路的 STOP 路口。",
  },
  {
    id: "ring",
    way: 3,
    from: [53, 0],
    reverse: false,
    label: "旭日环岛",
    icon: "215",
    at: [102, 0],
    size: 118,
    description:
      "三处入口连接虹桥路和环城路。沿单车道逆时针通行，入口有让行线和组合牌。",
  },
  {
    id: "alley",
    way: 4,
    from: [88, -116],
    reverse: false,
    label: "月牙巷",
    icon: "267",
    at: [0, -171],
    size: 203,
    description:
      "从环城路北段东口进入，沿弯道单向驶往西口。西口朝外设禁止驶入牌，出巷方向设让行牌。",
  },
  {
    id: "school",
    way: 7,
    from: [-140, -60],
    reverse: false,
    label: "学园路",
    icon: "136",
    at: [-240, 0],
    size: 245,
    description: "学园路绕过西侧操场，两个方向都有儿童警告、限速牌和过街标志。",
  },
  {
    id: "ginkgo",
    way: 8,
    from: [-224, -42],
    reverse: false,
    label: "银杏路",
    icon: "206",
    at: [-224, 0],
    size: 166,
    description:
      "双向各一条车道。南端停车让行，北端减速让行。两端都接入学园路。",
  },
  {
    id: "west",
    way: 4,
    from: [-116, -87],
    reverse: false,
    label: "环城路西段",
    icon: "306",
    at: [-116, 0],
    size: 202,
    description:
      "沿东侧红色自行车道向南，依次经过学园路北口、虹桥路和花园街。转入东侧支路前留意双向骑行过街带。",
  },
  {
    id: "crossing",
    way: 3,
    from: [-19, 0],
    reverse: true,
    label: "虹桥路",
    icon: "350",
    at: [-56, 0],
    size: 150,
    description:
      "西接环城路，东接旭日环岛。斑马线在中心信号路口以西，两侧均有过街标志。",
  },
  {
    id: "stone",
    way: 3,
    from: [-80, 0],
    reverse: true,
    label: "石板巷",
    icon: "325.1",
    at: [-153, 0],
    size: 167,
    description:
      "沿虹桥路向西，越过红色自行车道和环城路进入交通安宁区。浅褐色路面由行人和车辆共用，两端都有起止牌。",
  },
  {
    id: "garden",
    way: 7,
    from: [-146, 60],
    reverse: false,
    label: "花园街",
    icon: "274.1",
    at: [-81, 72],
    size: 150,
    description:
      "从学园路南口直行进入 30 区。区内第一个丁字路口没有优先牌，留意右侧南苑街来车。",
  },
  {
    id: "court",
    way: 12,
    from: [-75, 72],
    reverse: false,
    label: "南苑街",
    icon: "209",
    at: [-75, 92],
    size: 90,
    description:
      "驶离 30 区，在出口让行。南苑街接入双向环城路，这个方向只允许右转。",
  },
  {
    id: "bridge",
    way: 4,
    from: [116, 90],
    reverse: false,
    label: "拱桥下穿",
    icon: "265-3.8",
    at: [116, 50],
    size: 125,
    description:
      "从南向北穿过拱桥，出口接旭日环岛。桥上与桥下不连通。限高 3.8 米为模拟值。",
  },
];

export function streetStart(net: Network, id: string | null) {
  const place = places.find((p) => p.id === id);
  if (!place) return;
  for (const s of net.segments) {
    if (s.road.id !== place.way) continue;
    const { right, ahead } = local(place.from, s.a, s.yaw);
    if (Math.abs(right) < 0.001 && ahead > 0 && ahead < s.length)
      return {
        way: s.road.id,
        segment: s.i,
        reverse: place.reverse,
        at: ahead,
      };
  }
  throw Error("Street viewpoint is off the centreline: " + id);
}
