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
  match?: import("./signEvidence.ts").SignMatch;
  stack?: string[];
  inference?: import("./signInference.ts").Candidate;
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
