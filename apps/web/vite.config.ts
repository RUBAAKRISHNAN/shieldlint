import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import vercel from "./vercel.json" with { type: "json" };

const toApi = { "/api": process.env.API_URL ?? "http://localhost:4000" };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: toApi },
  // `npm run preview` sends the same headers as Vercel will, so a Content-Security-Policy that
  // breaks the page is noticed before deploying.
  preview: {
    proxy: toApi,
    headers: Object.fromEntries((vercel.headers[0]?.headers ?? []).map((h) => [h.key, h.value])),
  },
  // Monaco is large by nature. It is a separate file that only pages with an editor load.
  build: { chunkSizeWarningLimit: 3500 },
  test: { environment: "jsdom", include: ["test/**/*.test.{ts,tsx}"] },
});
