import vinext from "vinext";
import fs from "node:fs";
import { defineConfig } from "vite";
import { sites } from "./build/sites-vite-plugin";
import { frontendCompositionPlugin } from "./build/frontend-composition.mjs";

const SITE_CREATOR_PLACEHOLDER_DATABASE_ID =
  "00000000-0000-4000-8000-000000000000";

const { d1, r2 } = process.env.CAD_FRONTEND_TARGET === "cloudflare"
  ? JSON.parse(fs.readFileSync(new URL("./.openai/hosting.json", import.meta.url), "utf8")) : {};

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";

const localBindingConfig = {
  main: "./worker/index.ts",
  compatibility_flags: ["nodejs_compat"],
  d1_databases: d1
    ? [
        {
          binding: d1,
          database_name: "site-creator-d1",
          database_id: SITE_CREATOR_PLACEHOLDER_DATABASE_ID,
        },
      ]
    : [],
  r2_buckets: r2
    ? [
        {
          binding: r2,
          bucket_name: "site-creator-r2",
        },
      ]
    : [],
};

export default defineConfig(async () => {
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Local engineering services do not need a Workers emulator. Keep the
  // hosting target explicit rather than running Miniflare in a desktop daemon.
  const cloudTarget = process.env.CAD_FRONTEND_TARGET === "cloudflare";
  const hostingPlugins = cloudTarget ? [sites(), (await import("@cloudflare/vite-plugin")).cloudflare({
    viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
    config: localBindingConfig,
  })] : [];

  return {
    server: {
      strictPort: true,
      watch: {
        ignored: ["**/.artifacts/**", "**/.releases/**", "**/.backend-releases/**", "**/.data/**"],
        ...(isCodexSeatbeltSandbox ? { useFsEvents: false, usePolling: true } : {}),
      },
    },
    plugins: [
      vinext(),
      ...hostingPlugins,
      ...(cloudTarget ? [] : [frontendCompositionPlugin()]),
    ],
  };
});
