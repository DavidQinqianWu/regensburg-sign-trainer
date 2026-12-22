type Rgb = [number, number, number];

/** A few colours that stand for many, so that a file can name them by number. */
export function palette(all: Rgb[], size: number) {
  const away = (a: Rgb, b: Rgb) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const closest = (from: Rgb[], c: Rgb) => {
    let [best, least] = [0, Infinity];
    from.forEach((p, k) => {
      const d = away(p, c);
      if (d < least) [best, least] = [k, d];
    });
    return best;
  };
  // Start with colours far from each other, so that rare ones get a place.
  const chosen: Rgb[] = all.length ? [all[0]!] : [];
  const gap = all.map((c) => away(c, chosen[0]!));
  while (chosen.length < Math.min(size, all.length)) {
    const next = all[gap.indexOf(gap.reduce((a, b) => Math.max(a, b), 0))]!;
    chosen.push(next);
    all.forEach((c, k) => (gap[k] = Math.min(gap[k]!, away(c, next))));
  }
  for (let round = 0; round < 12; round++) {
    const sums = chosen.map(() => [0, 0, 0, 0]);
    for (const c of all) {
      const s = sums[closest(chosen, c)]!;
      for (const n of [0, 1, 2] as const) s[n]! += c[n];
      s[3]!++;
    }
    sums.forEach((s, k) => s[3]! && (chosen[k] = [s[0]! / s[3]!, s[1]! / s[3]!, s[2]! / s[3]!]));
  }
  const colours = chosen.map((c) => c.map((n) => Math.round(n).toString(16).padStart(2, "0")).join(""));
  return { colours, nearest: (c: Rgb) => closest(chosen, c) };
}
