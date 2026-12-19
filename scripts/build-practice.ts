import { readFile, writeFile } from "node:fs/promises";
import { derivePracticeReference } from "../src/practiceReference.ts";
import { loadSnapshot } from "../src/snapshot.ts";

// Keep the same pair and manifest checks as the city viewer, entirely offline.
const { city, traffic, version } = await loadSnapshot(async (name) => {
  const file = new URL("../public/" + name, import.meta.url);
  return new Response(await readFile(file));
});
const course = { version, ...derivePracticeReference(city, traffic) };
await writeFile(
  new URL("../src/course.json", import.meta.url),
  JSON.stringify(course, null, 2) + "\n",
);
console.log("Built src/course.json from snapshot", version);
