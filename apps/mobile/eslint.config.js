// eslint.config.js
const expoConfig = require("eslint-config-expo/flat");
const { defineConfig } = require("eslint/config");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: [
      "node_modules/**",
      ".expo/**",
      "dist/**",
      "web-build/**",
      // Deno Edge Functions (checked with `deno check`, not the app's ESLint).
      "supabase/functions/**",
    ],
  },
]);
