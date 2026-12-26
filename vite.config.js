import { defineConfig } from "vite";
import fs from "node:fs";
import path from "node:path";

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif)$/i;

// Auto-discovers any digitized record images placed in public/ at dev and build time
function publicImagesPlugin() {
  const virtualId = "virtual:public-images";
  const resolvedId = "\0" + virtualId;
  const publicDir = path.resolve(process.cwd(), "public");

  function scanImages() {
    try {
      return fs.readdirSync(publicDir).filter((f) => IMAGE_EXT.test(f));
    } catch {
      return [];
    }
  }

  return {
    name: "public-images-manifest",
    resolveId(id) {
      if (id === virtualId) return resolvedId;
    },
    load(id) {
      if (id === resolvedId) {
        return `export default ${JSON.stringify(scanImages())};`;
      }
    },
    configureServer(server) {
      server.watcher.add(publicDir);
    },
  };
}

export default defineConfig({
  // Relative asset paths so the built dist/ works both locally and on GitHub Pages subpaths
  base: "./",
  plugins: [publicImagesPlugin()],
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
