import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: "apps/desktop",
  base: "./",
  plugins: [react()],
  build: {
    outDir: "../../dist",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "react-vendor",
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
            {
              name: "ui-vendor",
              test: /node_modules[\\/](lucide-react|zod)[\\/]/,
            },
          ],
        },
      },
    },
  },
  server: { host: "127.0.0.1", port: 5173 },
});
