import type { Tags } from "#core/data/roads.ts";

export type LatLon = { lat: number; lon: number };
export type Element = {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  tags?: Tags;
  geometry?: LatLon[];
  members?: { role: string; geometry?: LatLon[] }[];
};
