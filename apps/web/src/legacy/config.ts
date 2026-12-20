export const CHOICE_COUNT = 4;
/** The zoom view shows the area around the box, this many times the box size. */
export const ZOOM_AREA_SCALE = 3;
export const HIDDEN_QUESTIONS_STORAGE_KEY = "regensburg-sign-trainer:hidden-questions";

export const MAP_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const MAP_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
export const MAP_ZOOM = 17;
/** The view cone: how far it reaches and how wide it opens (a typical phone camera sees ~60°). */
export const VIEW_CONE_LENGTH_M = 45;
export const VIEW_CONE_ANGLE_DEG = 60;
export const MAP_COLORS = { camera: "#0969da", sign: "#ff1f1f", outline: "white" } as const;
