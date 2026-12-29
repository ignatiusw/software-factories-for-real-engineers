import { defineConfig, configDefaults } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    exclude: [...configDefaults.exclude],
    // Blank counts as missing. So even with real keys in the shell, code that
    // isn't given fake ones logs notifications instead of calling Knock.
    env: {
      KNOCK_API_KEY: "",
      KNOCK_PUBLIC_API_KEY: "",
      KNOCK_FEED_CHANNEL_ID: "",
      KNOCK_SIGNING_KEY: "",
    },
  },
});
