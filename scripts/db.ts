import postgres from "postgres";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
export function connect(password = process.env.TRAINER_DB_PASSWORD) {
  if (!password) throw Error("Run npm run db:up first");
  return postgres({
    host: "127.0.0.1",
    port: 5439,
    database: process.env.TRAINER_DB_NAME ?? "sign_trainer",
    username: "trainer",
    password,
    max: 5,
    onnotice: () => {},
    connect_timeout: 4,
  });
}
export type Db = ReturnType<typeof connect>;
const migrations = ["001-base.sql", "002-spatial.sql", "003-snapshots.sql"];

export async function initialize(sql: Db) {
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(5248032)`;
    await tx`create table if not exists trainer_migrations (
      name text primary key, checksum text not null,
      applied_at timestamptz not null default now()
    )`;
    const applied =
      await tx`select name,checksum from trainer_migrations order by name`;
    if (applied.length > migrations.length)
      throw Error("Database has newer migrations than this checkout");
    for (const [index, name] of migrations.entries()) {
      const file = new URL("./migrations/" + name, import.meta.url);
      const source = await readFile(file, "utf8");
      const checksum = createHash("sha256").update(source).digest("hex");
      const record = applied[index];
      if (record) {
        if (record.name !== name || record.checksum !== checksum)
          throw Error("Migration history mismatch at " + name);
        continue;
      }
      await tx.unsafe(source);
      await tx`insert into trainer_migrations (name,checksum) values(${name},${checksum})`;
    }
  });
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
