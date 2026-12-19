/** Where a sign sits in its photo, as shares (0–1) of the photo width and height. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** One quiz question: the signs on one side of a real pole in Regensburg, in a photo they were all detected in. */
export interface Question {
  /** Mapillary map feature id of the pole's main sign. */
  id: string;
  /** StVO sign numbers without "DE:", top to bottom, e.g. ["205", "214"]. One entry for a single sign. */
  codes: string[];
  /** Mapillary image id. The photo URL expires, so the page asks for it when it shows the photo. */
  imageId: string;
  /** One box around all the signs. */
  box: Box;
  /** ISO date the photo was taken. */
  capturedAt: string;
  /** Where the main sign stands. */
  lat: number;
  lng: number;
  /** Where the photo was taken, and the compass direction the camera looked (0 = north). */
  camera: { lat: number; lng: number; heading: number };
  /** Street and district of the camera, e.g. "Proskestraße, Steinweg". */
  street: string;
}

export interface QuestionBank {
  generatedAt: string;
  questions: Question[];
}
