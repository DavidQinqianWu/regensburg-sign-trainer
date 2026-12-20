import { finish, sides, white } from "../parts.ts";
import { walker } from "./person.ts";

export function createChild() {
  return walker("Schoolchild", finish(0xffc326), (m) => {
    const pack = finish(0x1851a9);
    m.box(pack, [0, 0.3, 0.22], [0.403, 0.478, 0.222], 0.075);
    m.box(pack, [0, 0.24, 0.347], [0.336, 0.214, 0.091], 0.042);
    m.box(white, [0, 0.235, 0.395], [0.29, 0.047, 0.009]);
    for (const s of sides)
      m.line(pack, 0.026, [
        [0.147 * s, 0.112, 0.166],
        [0.159 * s, 0.252, -0.13],
        [0.141 * s, 0.564, -0.108],
        [0.139 * s, 0.61, 0.094],
        [0.129 * s, 0.466, 0.223],
      ]);
    m.oval(pack, [0, 0.89, 0], [0.147, 0.096, 0.156]);
    m.oval(pack, [0, 0.866, -0.134], [0.138, 0.014, 0.122]);
  });
}
