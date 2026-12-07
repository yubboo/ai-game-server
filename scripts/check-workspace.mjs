/**
 * 工作区与架构门禁脚本（scripts/check-workspace.mjs）
 * 职责：在本地开发与 CI 阶段自动校验 AGENTS.md 与 docs/standards/ 规定的多包结构、
 *       Cordis 默认导出约定、Host/Client 隔离边界及源码文件行数硬上限。
 * 运行环境：Node.js 22+ ESM（无第三方依赖，可直接通过 `pnpm check` 执行）。
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 解析仓库根目录：以当前脚本所在 scripts/ 目录的上一级作为基准，避免依赖运行时的 cwd。
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");

// 已登记的合法包分组白名单（与 .agents/rules/01-architecture-boundaries.md 严格一致）。
const ALLOWED_GROUPS = new Set([
  "core",
  "runtime",
  "ops",
  "game",
  "api",
  "host",
  "bundle",
  "ui",
  "client",
]);

// 纯 Host 能力分组集合：这些分组禁止出现 React/DOM 界面目录与 .tsx 文件。
const HOST_ONLY_GROUPS = new Set([
  "core",
  "runtime",
  "ops",
  "game",
  "api",
  "host",
  "bundle",
]);

// core 内核分组禁止引入的外部重型/AI/Web 依赖黑名单，确保内核零外部框架耦合。
const CORE_FORBIDDEN_DEPS = new Set([
  "react",
  "react-dom",
  "fastify",
  "express",
  "koa",
  "@modelcontextprotocol/sdk",
]);

// 不同后缀源码文件的行数硬上限（与规则 04-naming-comments-and-style.md 保持一致）。
const MAX_LINES_BY_SUFFIX = [
  { suffix: ".module.css", max: 400 },
  { suffix: ".tsx", max: 400 },
  { suffix: ".ts", max: 500 },
  { suffix: ".mjs", max: 500 },
];

/**
 * 判断路径是否存在且可读，用于安全探测目录与文件，避免抛异常中断全仓扫描。
 */
async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * 递归收集指定目录下的所有文件路径，自动跳过 node_modules、lib、dist 等产物目录。
 */
async function collectFiles(dirPath) {
  const results = [];
  if (!(await pathExists(dirPath))) return results;

  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "lib" || entry.name === "dist") {
      continue;
    }

    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      const nested = await collectFiles(fullPath);
      results.push(...nested);
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }

  return results;
}

// DSH 标配双语文档三件套：每个分组目录与每个包目录都必须齐全。
const README_TRIO = ["README.md", "README.zh.md", "README.i18n.yaml"];

/**
 * 校验指定目录是否齐全 DSH 双语文档三件套（README.md / README.zh.md / README.i18n.yaml）。
 */
async function checkReadmeTrio(dirPath, relLabel, errors) {
  for (const fileName of README_TRIO) {
    if (!(await pathExists(path.join(dirPath, fileName)))) {
      errors.push(`[readme-trio] 缺少双语文档三件套文件 ${fileName}：${relLabel}`);
    }
  }
}

/**
 * 校验 packages/<group>/<package> 多包结构、DSH 标配文件、Cordis 默认导出与边界依赖。
 */
async function checkPackages(errors) {
  const packagesRoot = path.join(REPO_ROOT, "packages");
  if (!(await pathExists(packagesRoot))) return;

  const groupEntries = await fs.readdir(packagesRoot, { withFileTypes: true });
  for (const groupEntry of groupEntries) {
    // 禁止在 packages/ 根目录直接放置散包或散文件，必须归属已登记分组目录。
    if (!groupEntry.isDirectory()) {
      errors.push(`[package-group] packages/ 根目录禁止存在散文件：${groupEntry.name}`);
      continue;
    }

    const groupName = groupEntry.name;
    if (!ALLOWED_GROUPS.has(groupName)) {
      errors.push(`[package-group] 发现未登记的包分组：packages/${groupName}`);
      continue;
    }

    const groupDir = path.join(packagesRoot, groupName);
    await checkReadmeTrio(groupDir, `packages/${groupName}`, errors);

    const pkgEntries = await fs.readdir(groupDir, { withFileTypes: true });
    for (const pkgEntry of pkgEntries) {
      if (!pkgEntry.isDirectory()) continue;

      const pkgDir = path.join(groupDir, pkgEntry.name);
      const pkgRel = `packages/${groupName}/${pkgEntry.name}`;
      const pkgJsonPath = path.join(pkgDir, "package.json");

      // 每个二级子目录都必须是完整的 npm 包，具备有效的 package.json 与双语三件套。
      if (!(await pathExists(pkgJsonPath))) {
        errors.push(`[package-manifest] 缺少 package.json：${pkgRel}`);
        continue;
      }

      await checkReadmeTrio(pkgDir, pkgRel, errors);

      // 校验 bundle 装配包必须具备 DSH 风格的 cordis.patch.yml 声明式装配清单。
      if (groupName === "bundle" && !(await pathExists(path.join(pkgDir, "cordis.patch.yml")))) {
        errors.push(`[bundle-patch] packages/bundle/* 缺少 cordis.patch.yml：${pkgRel}`);
      }

      // 校验 client 界面包具备 DSH 标配结构（locale/、src/client/、双 tsconfig、tsdown.config.ts）。
      if (groupName === "client") {
        for (const reqItem of [
          "locale",
          "src/client",
          "tsconfig.host.json",
          "tsconfig.client.json",
          "tsdown.config.ts",
        ]) {
          if (!(await pathExists(path.join(pkgDir, reqItem)))) {
            errors.push(`[client-structure] 界面包缺少 DSH 标配项 ${reqItem}：${pkgRel}`);
          }
        }
      }

      const rawJson = await fs.readFile(pkgJsonPath, "utf8");
      const pkgJson = JSON.parse(rawJson);

      // 校验包名作用域与 ESM 模块类型，防止出现 CommonJS 混用。
      if (typeof pkgJson.name !== "string" || !pkgJson.name.startsWith("@ai-game-server/")) {
        errors.push(`[package-name] 包名必须以 @ai-game-server/ 开头：${pkgRel}（当前为 ${pkgJson.name}）`);
      }

      if (pkgJson.type !== "module") {
        errors.push(`[package-esm] 包必须声明 "type": "module"：${pkgRel}`);
      }

      // 校验 Host 能力分组的界面隔离与 Cordis 默认导出约定。
      if (HOST_ONLY_GROUPS.has(groupName)) {
        const clientDir = path.join(pkgDir, "client");
        if (await pathExists(clientDir)) {
          errors.push(`[ui-separation] 能力包禁止包含 client/ 目录，请拆到 packages/client/ui-*：${pkgRel}`);
        }

        const entryPath = path.join(pkgDir, "src", "index.ts");
        if (!(await pathExists(entryPath))) {
          errors.push(`[plugin-entry] Host 插件包缺少 src/index.ts：${pkgRel}`);
        } else {
          const entryContent = await fs.readFile(entryPath, "utf8");
          if (!/\bexport\s+default\b/.test(entryContent)) {
            errors.push(`[plugin-default-export] Cordis 插件入口必须包含 export default：${pkgRel}/src/index.ts`);
          }
        }
      }

      // 校验 core 内核包禁止引入 Web / AI / MCP 等外部框架依赖。
      if (groupName === "core") {
        const allDeps = {
          ...(pkgJson.dependencies ?? {}),
          ...(pkgJson.peerDependencies ?? {}),
        };
        for (const depName of Object.keys(allDeps)) {
          if (CORE_FORBIDDEN_DEPS.has(depName)) {
            errors.push(`[core-boundary] core 内核包禁止依赖 ${depName}：${pkgRel}`);
          }
        }
      }
    }
  }
}

/**
 * 扫描 packages/ 与 scripts/ 下的源码文件，校验文件行数硬上限与 Host 侧禁止 .tsx 规则。
 */
async function checkSourceFiles(errors) {
  const scanRoots = [path.join(REPO_ROOT, "packages"), path.join(REPO_ROOT, "scripts")];
  for (const root of scanRoots) {
    const files = await collectFiles(root);
    for (const filePath of files) {
      const relPath = path.relative(REPO_ROOT, filePath).replaceAll("\\", "/");

      // 检查 Host 能力分组下是否混入了 .tsx 文件。
      const matchHost = /^packages\/([^/]+)\//.exec(relPath);
      if (matchHost && HOST_ONLY_GROUPS.has(matchHost[1]) && relPath.endsWith(".tsx")) {
        errors.push(`[ui-separation] 能力包禁止包含 .tsx 文件：${relPath}`);
      }

      // 检查单文件行数是否突破硬上限，倒逼按职责拆分模块。
      const limitRule = MAX_LINES_BY_SUFFIX.find((item) => relPath.endsWith(item.suffix));
      if (!limitRule) continue;

      const content = await fs.readFile(filePath, "utf8");
      const lineCount = content.split(/\r?\n/).length;
      if (lineCount > limitRule.max) {
        errors.push(`[file-size] ${relPath} 当前 ${lineCount} 行，超过硬上限 ${limitRule.max} 行`);
      }
    }
  }
}

/**
 * 门禁主入口：串联全部检查项并汇总输出，有任何违规项时返回非零退出码。
 */
async function main() {
  const errors = [];

  await checkPackages(errors);
  await checkSourceFiles(errors);

  if (errors.length > 0) {
    console.error(`工作区门禁检查失败，共发现 ${errors.length} 项违规：\n`);
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log("工作区门禁检查通过（包分组 / Cordis 默认导出 / 边界隔离 / 文件行数全部合规）。");
}

await main();
