import type * as T from "three";

// Adds one kind of scenery to a map tile. The group sits at the tile corner
// (tileSize * i, 0, tileSize * j), so positions are relative to that corner.
// The tile disposes geometries and instanced meshes, never shared materials.
export type TileLayer = (group: T.Group, i: number, j: number) => void;
