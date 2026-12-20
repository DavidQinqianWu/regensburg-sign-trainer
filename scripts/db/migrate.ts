import { connect, initialize } from "#storage/db.ts";

const sql = connect();
try {
  await initialize(sql);
  console.table(
    await sql`select name, applied_at from trainer_migrations order by name`,
  );
} finally {
  await sql.end();
}
