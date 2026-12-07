/**
 * Web 控制面板 Vite 构建配置（apps/web/vite.config.ts）
 * 职责：将四栏工作台前端编译输出到 apps/web/dist，供 @ai-game-server/host-web-server 统一静态托管。
 */

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: Number(process.env.AGS_WEB_DEV_PORT ?? 5173),
    strictPort: true,
    proxy: {
      "/api": { target: `http://127.0.0.1:${process.env.AGS_PORT ?? 24444}` },
      "/mcp": { target: `http://127.0.0.1:${process.env.AGS_PORT ?? 24444}` },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
