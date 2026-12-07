/**
 * apps/web 轻量构建脚本（apps/web/scripts/build-web.mjs）
 * 职责：在尚未引入重型前端打包器前，将 apps/web/public 下的静态入口同步构建到 apps/web/dist/，
 *       供 packages/host/web-server 统一托管；后续接入 React + Vite 时无缝切换为 vite build。
 * 运行环境：Node.js 22+。
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(scriptDir, "..");
const srcDir = path.join(webRoot, "public");
const distDir = path.join(webRoot, "dist");

await fs.rm(distDir, { recursive: true, force: true });
await fs.mkdir(distDir, { recursive: true });
await fs.cp(srcDir, distDir, { recursive: true });

console.log(`[app-web] 前端产物已构建到 ${distDir}`);
