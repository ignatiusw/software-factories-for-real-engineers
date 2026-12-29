import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, isRunnableDevEnvironment, type Plugin } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

/**
 * Loads the server entry as soon as the dev server is listening, as production
 * does. Otherwise Vite waits for the first request, and notifications left
 * from before a restart wait with it.
 */
function loadServerEntryAtStartup(): Plugin {
  return {
    name: "load-server-entry-at-startup",
    apply: "serve",
    configureServer(server) {
      server.httpServer?.once("listening", () => {
        const { ssr } = server.environments;
        if (!isRunnableDevEnvironment(ssr)) return;

        ssr.runner.import("/app/entry.server.tsx").catch((error: unknown) => {
          server.config.logger.error(
            `Could not load the server entry: ${String(error)}`
          );
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [
    tailwindcss(),
    reactRouter(),
    tsconfigPaths(),
    loadServerEntryAtStartup(),
  ],
});
