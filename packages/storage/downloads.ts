import type { Db } from "./db.ts";

export const requests = { hits: 0, misses: 0 };
function offline() {
  return process.argv.includes("--offline");
}
export async function cached(
  sql: Db,
  key: string,
  load: () => Promise<Buffer>,
) {
  const [row] = await sql`select content from downloads where key=${key}`;
  if (row) {
    requests.hits++;
    return row.content as Buffer;
  }
  if (offline()) throw Error("Offline cache miss: " + key);
  requests.misses++;
  const content = await load();
  if (key.startsWith("graph/") && ["null", "{}"].includes(content.toString()))
    return content;
  await sql`insert into downloads(key,content) values(${key},${content}) on conflict do nothing`;
  return content;
}
export async function download(url: string, init: RequestInit = {}) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(120000),
    ...init,
  });
  if (!response.ok)
    throw Error(new URL(url).hostname + " HTTP " + response.status);
  return Buffer.from(await response.arrayBuffer());
}
