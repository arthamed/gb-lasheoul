import { defineNitroConfig } from "nitropack/config";

export default defineNitroConfig({
  srcDir: "server",
  compatibilityDate: "2025-11-01",
  externals: {
    external: ["playwright"],
  },
});
