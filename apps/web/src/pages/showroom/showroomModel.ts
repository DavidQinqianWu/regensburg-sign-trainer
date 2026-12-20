import * as T from "three";
import { createTrainingCar } from "../../models/ix3/trainingCar.ts";
import { models, type TrafficModel } from "../../models/catalog.ts";

function trafficModel(id: string, coat: number): TrafficModel {
  if (id === "pedestrian") return models.pedestrian(coat);
  if (id === "cyclist") return models.bicycle();
  if (
    id === "car" ||
    id === "truck" ||
    id === "schoolBus" ||
    id === "bus" ||
    id === "child"
  )
    return models[id]();
  throw new Error("Unknown model " + id);
}

function shadow(width: number, depth: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.filter = "blur(10px)";
  ctx.fillStyle = "#19161e80";
  ctx.fillRect(22, 22, 84, 84);
  const plane = new T.Mesh(
    new T.PlaneGeometry(width * 1.52, depth * 1.52),
    new T.MeshBasicMaterial({
      map: new T.CanvasTexture(canvas),
      transparent: true,
      depthWrite: false,
    }),
  );
  plane.rotation.x = -Math.PI / 2;
  return plane;
}

function chooseColor(
  material: T.MeshStandardMaterial,
  palette: readonly (readonly [string, number])[],
  render: () => void,
) {
  const trigger = document.getElementById("paint-picker")!;
  const menu = document.getElementById("paint-colors")!;
  trigger.hidden = false;
  function select(button: HTMLButtonElement, hex: number) {
    for (const other of menu.children)
      other.setAttribute("aria-pressed", String(other === button));
    material.color.setHex(hex);
    trigger.style.setProperty("--swatch", "#" + material.color.getHexString());
    trigger.title = "换色 · " + button.title;
    trigger.setAttribute("aria-label", trigger.title);
  }
  for (const [name, hex] of palette) {
    const button = document.createElement("button");
    button.title = name;
    button.setAttribute("aria-label", name);
    button.setAttribute("aria-pressed", "false");
    button.style.setProperty(
      "--swatch",
      "#" + hex.toString(16).padStart(6, "0"),
    );
    menu.append(button);
    if (hex === material.color.getHex()) select(button, hex);
    button.onclick = () => {
      select(button, hex);
      menu.hidePopover();
      render();
    };
  }
}

export function showroomModel(render: () => void) {
  const select = document.querySelector<HTMLSelectElement>("#car-model")!;
  const url = new URL(location.href);
  const requested = url.searchParams.get("car") ?? "";
  const coat = ["pedestrian", "blue", "green", "red"].indexOf(requested);
  select.value = coat >= 0 ? "pedestrian" : requested;
  if (select.selectedIndex < 0) select.selectedIndex = 0;
  select.onchange = () => {
    url.searchParams.set("car", select.value);
    location.replace(url);
  };
  const id = select.value;
  const name = select.selectedOptions[0]!.text;
  document.title = name + " · 360° 看模型";
  const canvas = document.getElementById("car-stage")!;
  canvas.ariaLabel = canvas.ariaLabel!.replace("BMW iX3", name);
  if (!id)
    return {
      ...createTrainingCar("showroom"),
      centreY: 0.74,
      frameWidth: 5.53,
    };

  const model = trafficModel(id, coat);
  if ("palette" in model) chooseColor(model.paint, model.palette, render);
  const motor = "updateLights" in model;
  const bike = id === "cyclist";
  if (!motor) {
    for (const selector of ["[data-steer]", "#car-brake"])
      document.querySelector<HTMLElement>(selector)!.parentElement!.hidden =
        true;
    document.querySelector<HTMLElement>("[data-motion='-1']")!.hidden = true;
    document.querySelector<HTMLElement>("[data-motion='1']")!.textContent = bike
      ? "骑行"
      : "走路";
  }
  // Normalize only the display group. Scene models retain their metre scale.
  const car = new T.Group();
  const size = new T.Box3()
    .setFromObject(model.body, true)
    .getSize(new T.Vector3());
  const scale = Math.min(4.28 / size.z, 1.96 / size.y);
  car.scale.setScalar(scale);
  car.add(model.body, shadow(size.x * 0.89, Math.max(size.z, 0.57)));
  function updateWheels(travel: number, curvature: number, moving = false) {
    if (motor) model.updateMotion(travel, curvature);
    else model.updateMotion(travel * (bike ? 2.5 : 1), moving);
  }
  return {
    car,
    centreY: (size.y * scale) / 2,
    frameWidth: motor ? 5.53 : bike ? 2.69 : 1.94,
    updateWheels,
    updateLights: motor ? model.updateLights : undefined,
  };
}
