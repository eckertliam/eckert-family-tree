import { defineConfig } from "vite";

export default defineConfig({
  // Relative asset paths so the built dist/ works both locally and on GitHub Pages subpaths
  base: "./",
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  build: {
    outDir: "dist",
    assetsDir: "assets",
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: {
          maplibre: ["maplibre-gl"],
        },
      },
    },
  },
});
