import {
  defineConfig,
  loadEnv,
  type ViteDevServer,
  type PreviewServer,
} from "vite";
import { connect } from "#storage/db.ts";
import { localApi } from "./apps/api/src/local-api.ts";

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
    root: "apps/web",
    envDir: "../..",
    publicDir: "../../public",
    build: { outDir: "../../dist", emptyOutDir: true },
    plugins: [
      {
        name: "trainer-postgres",
        configureServer: install,
        configurePreviewServer: install,
      },
    ],
  };
});
