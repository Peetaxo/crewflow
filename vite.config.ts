import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

// https://vitejs.dev/config/
export default defineConfig(() => ({
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        // Capacitor's iOS asset handler has a JavaScript MIME fallback for .js.
        // Keep the PDF module worker on that path when .mjs isn't registered.
        assetFileNames: ({ names }) => names.includes("pdf.worker.min.mjs")
          ? "assets/pdf-worker-[hash].js"
          : "assets/[name]-[hash][extname]",
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime", "@tanstack/react-query", "@tanstack/query-core"],
  },
}));
