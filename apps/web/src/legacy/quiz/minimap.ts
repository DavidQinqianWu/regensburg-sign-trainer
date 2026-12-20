import "leaflet/dist/leaflet.css";
import {
  circleMarker,
  layerGroup,
  map as createMap,
  polygon,
  polyline,
  canvas,
} from "leaflet";
import {
  MAP_ATTRIBUTION,
  MAP_COLORS,
  MAP_ZOOM,
  VIEW_CONE_ANGLE_DEG,
  VIEW_CONE_LENGTH_M,
} from "../config.ts";
import { offsetPoint, type LatLng } from "#core/algorithms/roads/geo.ts";
import type { Question } from "#core/data/questions.ts";

const CONE_STEPS = 8;
const CONE_STYLE = { color: MAP_COLORS.camera, weight: 1, fillOpacity: 0.25 };
const dotStyle = (fillColor: string, radius: number) => ({
  radius,
  fillColor,
  color: MAP_COLORS.outline,
  weight: 2,
  fillOpacity: 1,
});
const CAMERA_DOT = dotStyle(MAP_COLORS.camera, 6);
const SIGN_DOT = dotStyle(MAP_COLORS.sign, 5);

/** The camera point plus an arc in front of it: the part of the street the photo shows. */
function viewCone(camera: Question["camera"]): LatLng[] {
  const firstBearing = camera.heading - VIEW_CONE_ANGLE_DEG / 2;
  const arc = Array.from({ length: CONE_STEPS + 1 }, (_, step) =>
    offsetPoint(
      camera,
      firstBearing + (VIEW_CONE_ANGLE_DEG * step) / CONE_STEPS,
      VIEW_CONE_LENGTH_M,
    ),
  );
  return [camera, ...arc];
}

/** A small OpenStreetMap map: where the photo was taken, where the camera looked, where the sign stands. */
export function createMiniMap(
  element: HTMLElement,
): (question: Question) => void {
  const miniMap = createMap(element, {
    attributionControl: true,
    zoomControl: false,
  });
  miniMap.attributionControl.addAttribution(MAP_ATTRIBUTION);
  miniMap.createPane("streets").style.zIndex = "250";
  const renderer = canvas({ pane: "streets" });
  void fetch("/local/streets")
    .then(async (response) => {
      if (!response.ok) return;
      const lines = (await response.json()) as [number, number][][];
      miniMap.whenReady(() => {
        polyline(lines, {
          renderer,
          interactive: false,
          weight: 4,
          color: "#a6b0bd",
        }).addTo(miniMap);
      });
    })
    .catch(() => {
      /* The camera and sign markers still work without the road layer. */
    });
  const layers = layerGroup().addTo(miniMap);

  return (question) => {
    layers.clearLayers();
    polygon(viewCone(question.camera), CONE_STYLE).addTo(layers);
    circleMarker(question.camera, CAMERA_DOT).addTo(layers);
    circleMarker(question, SIGN_DOT).addTo(layers);
    miniMap.setView(question.camera, MAP_ZOOM);
  };
}
