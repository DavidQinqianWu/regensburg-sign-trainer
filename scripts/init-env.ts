import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
if (
  !existsSync(".env") ||
  !/^TRAINER_DB_PASSWORD=.+/m.test(readFileSync(".env", "utf8"))
) {
  appendFileSync(
    ".env",
    "\nTRAINER_DB_PASSWORD=" + randomBytes(32).toString("hex") + "\n",
    { mode: 0o600 },
  );
}
