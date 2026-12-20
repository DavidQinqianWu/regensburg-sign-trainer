import { readFile, writeFile } from "node:fs/promises";
import { derivePracticeReference } from "#core/practice/practiceReference.ts";
import { loadSnapshot } from "#core/data/snapshot.ts";

// Keep the same pair and manifest checks as the city viewer, entirely offline.
const { city, traffic, version } = await loadSnapshot(async (name) => {
  const file = new URL("../../public/" + name, import.meta.url);
  return new Response(await readFile(file));
});
const course = { version, ...derivePracticeReference(city, traffic) };
await writeFile(
  new URL("../../packages/core/practice/course.json", import.meta.url),
  JSON.stringify(course, null, 2) + "\n",
);
console.log("Built packages/core/practice/course.json from snapshot", version);
