import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// GitHub Pages serves the app from /standup-avatar/.
export default defineConfig({
  plugins: [react()],
  base: process.env.VITE_BASE ?? "/standup-avatar/",
  test: { include: ["tests/**/*.test.ts"] },
} as any);
