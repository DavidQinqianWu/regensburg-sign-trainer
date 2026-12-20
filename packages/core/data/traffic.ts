import type { Point } from "./roads.ts";

export interface Marker {
  id: string;
  lat: number;
  lng: number;
  code: string | null;
  value: string;
  observed: string | null;
  heading: number | null;
  direction: "feature" | "camera" | "estimate" | "unknown" | "manual";
  correctionId?: string;
  match?: SignMatch;
  stack?: string[];
  inference?: SignCandidate;
  candidateWay: number | null;
  offset: number | null;
}
export interface Observation {
  id: string;
  lat: number;
  lng: number;
  category: string;
  value: string;
  source: string;
  // These references use the exported order, including normalized oneway=-1.
  ways?: { way: number; reverse?: boolean }[];
  heading?: number; // direction of approaching traffic in degrees, not the camera
  movement?: "left" | "straight" | "right";
  crossing?: string;
}
export interface Traffic {
  signs: Marker[];
  observations: Observation[];
  lamps: { id: string; lat: number; lng: number; source: string }[];
}

export type SignComparison = {
  node: number;
  way: number;
  distance: number;
  angle: number | null;
  reason:
    | "category"
    | "road"
    | "heading"
    | "uncertain"
    | "undated"
    | "historical"
    | "consistent";
};
export interface SignMatch {
  mappedDirection?: boolean;
  segment: number | null;
  reverse: boolean | null;
  lanes: number[] | null;
  alternatives: number[];
  controls: SignComparison[];
  supplementOf?: string;
}

export type SignCandidate = {
  code: string | null;
  way: number;
  node: number;
  reverse: boolean;
  segment: number;
  point: Point;
  heading: number;
  version: string;
  basis: string;
  evidence: string[];
  source: "inferred" | "simulated";
};
