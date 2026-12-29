import { defineConfig } from "vite";

export default defineConfig({
  // Relative paths, so the built site works from any folder (GitHub Pages, a subpath of another site).
  base: "./",
  build: {
    // The trained model is bundled in; it is ~130 KB gzipped.
    chunkSizeWarningLimit: 1000,
  },
});
