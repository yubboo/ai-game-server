/**
 * @ai-game-server/core-sandbox 路径沙箱 Cordis 服务插件（packages/core/sandbox/src/index.ts）
 * 职责：为全仓库提供跨平台（Windows + Linux）的目录沙箱与防路径穿越校验能力，
 *       确保所有实例文件读写、配置修改与快照操作严格限制在允许的根目录内。
 * 运行环境：Host / Node.js 22+（零 Web / AI 依赖）。
 */

import path from "node:path";
import { type Context, Service } from "@deepseek-ai/cordis";

// 向 Cordis 全局 Context 声明本插件挂载的服务属性，便于下游插件通过 `ctx.sandbox` 强类型调用。
declare module "@deepseek-ai/cordis" {
  interface Context {
    sandbox: SandboxService;
  }
}

/**
 * 路径越界错误类型：当外部传入的相对/绝对路径试图逃逸出实例沙箱根目录时抛出。
 * 携带统一结构化错误码 `PATH_TRAVERSAL_DENIED`，方便 HTTP API 与 MCP 层直接透传。
 */
export class PathTraversalError extends Error {
  readonly code = "PATH_TRAVERSAL_DENIED" as const;
  readonly recoverable = false;
  readonly suggestedAction = "请检查传入路径，确保仅访问目标游戏实例目录内的合法相对路径。";

  constructor(rootDir: string, targetInput: string) {
    super(`路径越界拦截：目标 "${targetInput}" 超出允许的沙箱目录 "${rootDir}"`);
    this.name = "PathTraversalError";
  }
}

/**
 * 规范化比较用路径：在 Windows 平台下盘符与路径大小写不敏感，统一转为小写后再做前缀边界判断，
 * 避免出现 `E:\foo` 与 `e:\foo` 误判，同时避免 `C:\app` 错误放行 `C:\app-evil`。
 */
function normalizeForBoundary(inputPath: string): string {
  const resolved = path.resolve(inputPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/**
 * 路径沙箱核心服务（挂载于 Cordis `ctx.sandbox`）。
 * 封装所有与路径安全边界相关的纯逻辑，供 instance、snapshot、gateway、mcp 等插件复用。
 */
export class SandboxService extends Service {
  constructor(ctx: Context) {
    super(ctx, "sandbox");
  }

  /**
   * 将用户输入的目标路径解析为绝对路径，并严格校验其位于 `rootDir` 沙箱内部。
   * 实现机理：
   * 1. 先拦截包含空字节（`\0`）的恶意路径，防止底层系统调用截断；
   * 2. 使用 `path.resolve(rootDir, targetPath)` 折叠所有 `..` 与 `.`；
   * 3. 用 `path.relative` 判断目标是否仍在根目录内（不允许以 `..` 开头，也不允许跨盘符绝对路径）。
   */
  resolveInside(rootDir: string, targetPath: string): string {
    if (targetPath.includes("\0")) {
      throw new PathTraversalError(rootDir, targetPath);
    }

    const normalizedRoot = path.resolve(rootDir);
    const resolvedTarget = path.resolve(normalizedRoot, targetPath);

    // 通过相对路径判定边界：在 Windows 上跨盘符（如 D:\ 与 C:\）时 path.relative 会返回绝对路径，
    // 因此同时检查 `startsWith("..")` 与 `path.isAbsolute(rel)` 即可彻底封堵两种逃逸方式。
    const rel = path.relative(
      normalizeForBoundary(normalizedRoot),
      normalizeForBoundary(resolvedTarget),
    );

    if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      throw new PathTraversalError(normalizedRoot, targetPath);
    }

    return resolvedTarget;
  }

  /**
   * 快速布尔判定：检查 `targetPath` 是否落在 `rootDir` 沙箱内，不抛异常，适合只读过滤场景。
   */
  isInside(rootDir: string, targetPath: string): boolean {
    try {
      this.resolveInside(rootDir, targetPath);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Cordis 插件函数入口：在当前 Context 上挂载 `ctx.sandbox` 服务。
 * 遵循 `export default xxxPlugin` 约定，供 Bundle 或 Cordis Loader 直接装载。
 */
export function sandboxPlugin(ctx: Context): void {
  new SandboxService(ctx);
}

export default sandboxPlugin;
