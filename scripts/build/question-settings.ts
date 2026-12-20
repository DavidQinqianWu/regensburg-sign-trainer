/** Photos older than this year, and signs last seen before it, are skipped. */
export const MIN_IMAGE_YEAR = 2022;
/** Questions per sign type in the bank (a group counts for each of its signs' types once). Exam zone first. */
export const QUESTIONS_PER_SIGN_TYPE = 8;
/** Photos tried per pole; the one where the signs are biggest wins. */
export const PHOTOS_TRIED_PER_POLE = 6;
/** Signs closer than this stand on the same pole. Mapillary positions are estimates, a few meters off. */
export const SAME_POLE_RADIUS_M = 3;
/** A sign faces the camera when it points this close to the opposite of the camera direction. */
export const FACING_TOLERANCE_DEG = 60;
/** Signs that never stand on a motorway: Mapillary mistakes digital gantry signs for them. */
export const NOT_ON_MOTORWAY_CODES = ["274.1", "274.2"] as const;
/** Nominatim names a German motorway "A 93". */
export const MOTORWAY_STREET_PATTERN = /^A \d+/;
/** Photos taken closer than this show the sign cut off at the edge. */
export const MIN_PHOTO_DISTANCE_M = 5;
/** Box width as a share of the photo width. Smaller signs are too hard to read. */
export const MIN_BOX_WIDTH = 0.025;
export const FETCH_CONCURRENCY = 8;

/** OpenStreetMap reverse geocoding. Its usage policy: at most 1 request per second, a real User-Agent. */
export const NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";
export const NOMINATIM_USER_AGENT = "regensburg-sign-trainer/0.1 (local learning project)";
export const NOMINATIM_DELAY_MS = 1_100;
/** Zoom 17 = "major and minor streets" in Nominatim's detail scale. */
export const NOMINATIM_ZOOM = 17;
