export type Point = [number, number];
export type ControlSource = "osm" | "photo" | "inferred";
export type SpeedRule = {
  limit: number | null;
  zone?: boolean;
  source: "osm" | "inferred";
};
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
  /** Lanes reserved for buses, by index in the direction of travel. */
  busLanes?: { forward?: number[]; backward?: number[] };
  /** Refuge islands on the axis, also those just beyond the end of the way. */
  refuges?: Refuge[];
  /** What OSM says about a side that has no facility of its own. */
  beside?: { left?: Beside; right?: Beside };
  /** Offset of a separate cycle path that accompanies a side of the way. */
  cyclePath?: { left?: number; right?: number };
  marked: boolean;
  /** Heights of evenly spaced samples along each segment, in metres. */
  profileHeights?: number[][];
  /** Decides kerbs, verges and the default speed limit. */
  setting?: "urban" | "rural" | "motorway";
  /** Legal limit per direction. Null means no numeric limit. */
  limits?: { forward: SpeedRule; backward: SpeedRule };
  points: Point[];
  turn?: string[];
  back?: string[];
  controls?: {
    index: number;
    reverse: boolean;
    stop: boolean;
    yield?: boolean;
    node?: number;
    /** Where the priority comes from. OSM and photos show a real control. */
    source?: ControlSource;
    /** Gives way without a sign, e.g. leaving a yard (StVO §10). */
    implicit?: boolean;
  }[];
};
export type MapData = {
  roads: Road[];
  heights: number[][];
  heightSpacing?: number;
  origin?: Point;
  routing?: RoutingData;
  paths?: SeparatePath[];
};
export type SeparatePath = {
  id: number;
  points: Point[];
  kind: "cycleway" | "sidewalk" | "shared";
  width: number;
  /** Cyclists and walkers have their own half. Side of the cycle half. */
  split?: 1 | -1;
  /** Gravel or earth instead of a sealed surface. */
  loose?: boolean;
  /** The crossing of a road is marked for cyclists. */
  marked?: boolean;
};
/** No pavement here, or one that is mapped as a way of its own. */
export type Beside = "no" | "separate";
export type Refuge = { p: Point; shift: number };

export type SidePath = {
  kind: "cycleway" | "sidewalk";
  offset: number;
  width: number;
  /** A cycle lane on the carriageway instead of a raised track. */
  lane?: "advisory" | "exclusive";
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
