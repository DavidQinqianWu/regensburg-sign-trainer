import { createCar } from "./vehicles/car.ts";
import { createChild } from "./people/child.ts";
import { createCyclist } from "./people/cyclist.ts";
import { createPedestrian } from "./people/pedestrian.ts";
import { createBus } from "./vehicles/bus.ts";
import { createTruck } from "./vehicles/truck.ts";
import { createSchoolBus } from "./vehicles/schoolBus.ts";

export const models = {
  car: createCar,
  bus: createBus,
  truck: createTruck,
  schoolBus: createSchoolBus,
  pedestrian: createPedestrian,
  child: createChild,
  bicycle: createCyclist,
};
export type Kind = keyof typeof models;
export type Hatchback = ReturnType<typeof createCar>;
export type TrafficModel =
  ReturnType<(typeof models)[Kind]> | ReturnType<Hatchback["copy"]>;
