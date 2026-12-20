export type Point = [number, number];
export type Road = {
  id: number;
  kind?: string;
  nodeIds?: number[];
  roundabout?: boolean;
  /** Background vehicles may enter the practice network along this road. */
  trafficSource?: boolean;
  layer?: number;
  tunnel?: boolean;
  bridge?: boolean;
  name: string;
  lanes: number;
  forward: number;
  profile?: LaneProfile;
  rules?: Record<string, string>;
  /** Authored 267 sign facing traffic entering the exit of a one-way street. */
  noEntryIndex?: number;
  crossings?: { node: number; index: number; zebra: boolean }[];
  marked: boolean;
  points: Point[];
  turn?: string[];
  back?: string[];
  controls?: {
    index: number;
    reverse: boolean;
    stop: boolean;
    yield?: boolean;
    node?: number;
  }[];
};
export type MapData = {
  roads: Road[];
  heights: number[][];
  heightSpacing?: number;
  origin?: Point;
  routing?: RoutingData;
  paths?: {
    id: number;
    points: Point[];
    kind: "cycleway" | "sidewalk" | "shared";
    width: number;
  }[];
};

export type SidePath = {
  kind: "cycleway" | "sidewalk";
  offset: number;
  width: number;
};
export type LaneProfile = {
  countSource: "lanes" | "directional" | "turns" | "default";
  directionSource: "oneway" | "directional" | "turns" | "shared" | "default";
  widthSource: "width" | "default";
  width: number;
  // Authored taper on the final segment only. The inside lane ends while
  // the two outside lanes follow the kerbs at their original lane width.
  endWidth?: number;
  sides?: SidePath[];
};

export type Tags = Record<string, string>;
export type Restriction = {
  id: number;
  from: number;
  via: number;
  to: number;
  // An authored cross street can continue through the via node as a
  // single way. Its two departing edges then have the same way ID.
  toReverse?: boolean;
  rule: string;
};
export type RoutingData = {
  ways: Record<number, Tags>;
  restrictions: Restriction[];
  unsupported: {
    kind: "way" | "relation";
    id: number;
    reason: string;
    wayIds?: number[];
  }[];
};
