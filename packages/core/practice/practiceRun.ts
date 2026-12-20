import { places } from "./cityStreets.ts";

// Only starting conditions belong to a saved exercise. Motion and decisions
// are simulated afresh. A course revision also pins its signal plan.
export const signalSeed = 0;
export type PracticeRun = {
  street: string;
  density: number;
  seed: number;
};

export function nextSeed(previous?: number) {
  const seed = Math.floor(Math.random() * 2 ** 32);
  return seed === previous ? (seed + 1) >>> 0 : seed;
}

function prefix(version: string) {
  return version.replace(/[^a-z0-9]+/gi, "-") + "." + signalSeed + ".";
}

export function runParams(run: PracticeRun, version: string) {
  return new URLSearchParams({
    street: run.street,
    density: String(run.density),
    run: prefix(version) + run.seed,
  });
}

export function readRun(
  params: URLSearchParams,
  version: string,
): PracticeRun | undefined {
  const street = params.get("street");
  const token = params.get("run");
  const density = params.get("density");
  const expected = prefix(version);
  if (
    !street ||
    !places.some((p) => p.id === street) ||
    !token?.startsWith(expected) ||
    !density ||
    !/^[0-3]$/.test(density)
  )
    return;
  const seed = token.slice(expected.length);
  if (!/^(0|[1-9]\d{0,9})$/.test(seed) || Number(seed) > 0xffffffff) return;
  return { street, density: Number(density), seed: Number(seed) };
}

// Keep the physics clock independent of monitor refresh rate. Discard large
// browser stalls instead of jumping through a junction in a single frame.
export function practiceClock() {
  let remainder = 0;
  return (elapsed: number, advance: (step: number) => boolean) => {
    const step = 1 / 60;
    remainder += Math.min(Math.max(0, elapsed), 0.12);
    while (remainder + 1e-10 >= step) {
      remainder -= step;
      if (!advance(step)) break;
    }
  };
}
