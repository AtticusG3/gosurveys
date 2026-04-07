import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 1420,
    strictPort: true,
    // Default bind can be IPv6-only (::1); then http://127.0.0.1:1420 fails in the browser
    // and some WebView stacks fail to load devUrl. Bind IPv4 loopback explicitly.
    host: "127.0.0.1"
  },
  clearScreen: false,
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    benchmark: {
      include: ["src/__benchmarks__/**/*.bench.ts"]
    }
  }
});
