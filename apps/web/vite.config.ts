import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // Caminhos relativos: o mesmo build serve o site e o app desktop (Electron).
  base: "./",
  plugins: [react()],
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
});
