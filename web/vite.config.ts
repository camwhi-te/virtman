import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// In development, Vite serves the app and forwards /api to Nest, so the
// browser sees one origin (as in production, where Nest serves web/dist).
// The Host header is kept as-is: the API checks that sign-in posts come from
// the same origin.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: `http://localhost:${process.env.API_PORT ?? 3000}`, changeOrigin: false },
    },
  },
})
