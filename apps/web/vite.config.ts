import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  plugins: [react()],
  // @lifeos/shared 是 workspace 内的 CJS 产物，必须预打包成 ESM，浏览器才能拿到命名导出
  optimizeDeps: { include: ["@lifeos/shared"] },
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      "/api": { target: "http://localhost:8100", changeOrigin: true },
    },
  },
  build: {
    outDir: "dist",
    commonjsOptions: {
      // pnpm 符号链接下 @lifeos/shared 的真实路径不含 node_modules，
      // 默认 include 会导致 CJS 命名导出分析失败（"localDay" is not exported）
      include: [/node_modules/, /packages[/\\]shared[/\\]dist/],
      transformMixedEsModules: true,
    },
    // 构建清单：核对"首屏必须下载多少"用（node scripts/bundle-report.mjs）
    manifest: true,
  },
});
