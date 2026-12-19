import {
  defineConfig,
  loadEnv,
  type ViteDevServer,
  type PreviewServer,
} from "vite";
import { connect } from "./scripts/db.ts";
import { localApi } from "./scripts/local-api.ts";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), [
    "TRAINER_DB_PASSWORD",
    "MAPILLARY_TOKEN",
  ]);
  function install(server: ViteDevServer | PreviewServer) {
    if (!env.TRAINER_DB_PASSWORD) return;
    const sql = connect(env.TRAINER_DB_PASSWORD);
    server.httpServer?.once("close", () => {
      void sql.end();
    });
    server.middlewares.use(localApi(sql, env.MAPILLARY_TOKEN ?? ""));
  }
  return {
    plugins: [
      {
        name: "trainer-postgres",
        configureServer: install,
        configurePreviewServer: install,
      },
    ],
  };
});
