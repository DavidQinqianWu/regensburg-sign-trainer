import postgres from "postgres";
import { readFile } from "node:fs/promises";
export function connect(password = process.env.TRAINER_DB_PASSWORD) {
  if (!password) throw Error("Run npm run db:up first");
  return postgres({
    host: "127.0.0.1",
    port: 5438,
    database: "sign_trainer",
    username: "trainer",
    password,
    max: 5,
    onnotice: () => {},
    connect_timeout: 4,
  });
}
export type Db = ReturnType<typeof connect>;
export async function initialize(sql: Db) {
  await sql.unsafe(
    await readFile(new URL("./schema.sql", import.meta.url), "utf8"),
  );
}
export const requests = { hits: 0, misses: 0 };
export function offline() {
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
