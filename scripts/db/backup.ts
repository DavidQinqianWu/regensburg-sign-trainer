import { spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const folder = join(
  homedir(),
  "Library",
  "Application Support",
  "Regensburg Sign Trainer",
  "Backups",
);
mkdirSync(folder, { recursive: true, mode: 0o700 });
const file = join(
  folder,
  "trainer-" + new Date().toISOString().replaceAll(":", "-") + ".dump",
);
const fd = openSync(file + ".partial", "wx", 0o600);
try {
  const result = spawnSync(
    "docker",
    [
      "compose",
      "exec",
      "-T",
      "postgres",
      "pg_dump",
      "-U",
      "trainer",
      "-d",
      process.env.TRAINER_DB_NAME ?? "sign_trainer",
      "-Fc",
      "--no-owner",
    ],
    { stdio: ["ignore", fd, "inherit"] },
  );
  if (result.status !== 0) throw Error("Backup failed");
} finally {
  closeSync(fd);
}
renameSync(file + ".partial", file);
console.log(file);
