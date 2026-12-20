import { existsSync } from "node:fs";
import { localFiles, missingOfflineKeys } from "#storage/cache-inputs.ts";
import { connect } from "#storage/db.ts";

// Run before migrations and import writes, even against a fresh database.
const sql = connect();
try {
  const [table] =
    await sql`select to_regclass('downloads') is not null as present`;
  const rows = table?.present ? await sql`select key from downloads` : [];
  const missing = [
    ...localFiles
      .map((name) => "public/" + name)
      .filter((path) => !existsSync(path)),
    ...missingOfflineKeys(new Set(rows.map((row) => row.key))),
  ];
  if (missing.length) {
    console.error(
      `Missing offline inputs (${missing.length}):\n` + missing.join("\n"),
    );
    process.exitCode = 1;
  }
} finally {
  await sql.end();
}
