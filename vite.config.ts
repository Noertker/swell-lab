import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  resolve: {
    extensions: [
      ".web.tsx",
      ".web.ts",
      ".web.js",
      ".tsx",
      ".ts",
      ".mjs",
      ".js",
      ".jsx",
      ".json",
    ],
    alias: {
      "react-native": "react-native-web",
      "@threegpu/ocean-fft": path.resolve(
        __dirname,
        "node_modules/@threegpu/fiber/src/ocean-fft.ts",
      ),
      "@threegpu/ocean-material": path.resolve(
        __dirname,
        "node_modules/@threegpu/fiber/src/ocean-material.ts",
      ),
    },
  },
  optimizeDeps: {
    exclude: ["@threegpu/fiber"],
    include: ["base64-js", "fast-text-encoding", "react-native-web", "its-fine"],
    esbuildOptions: {
      target: "esnext",
    },
  },
  build: {
    target: "esnext",
  },
});
