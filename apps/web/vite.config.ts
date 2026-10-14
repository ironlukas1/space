import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const api = process.env.SPACE_API ?? "http://localhost:3901";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "novnc-core": fileURLToPath(new URL("./node_modules/@novnc/novnc/core", import.meta.url)) },
  },
  server: {
    port: 5173,
    proxy: { "/api": { target: api, ws: true, changeOrigin: false } },
  },
});
