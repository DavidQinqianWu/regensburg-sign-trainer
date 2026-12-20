import { finish } from "../parts.ts";
import { walker } from "./person.ts";

const palette = [
  ["橙色", 0xe06b22],
  ["蓝色", 0x2266af],
  ["绿色", 0x25856b],
  ["酒红", 0xa43d60],
  ["黄色", 0xf3c32f],
  ["紫色", 0x8054b3],
  ["米白", 0xece3d3],
  ["炭灰", 0x3c4656],
] as const;

export function createPedestrian(variant = 0) {
  const paint = finish((palette[variant] ?? palette[0])[1]);
  return { ...walker("Pedestrian", paint), paint, palette };
}
