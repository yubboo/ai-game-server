/**
 * @ai-game-server/host-web-server 宿主 Web 服务插件（packages/host/web-server/src/index.ts）
 * 职责：负责装配 Cordis local-web Bundle、执行公网监听安全门禁、提供 /api 健康与系统状态接口，
 *       并托管 apps/web 前端构建产物，统一支撑 Windows 家用机、Windows Server 与 Linux 云端访问。
 * 运行环境：Host / Node.js 22+（不依赖 React/DOM，严格遵守界面与能力分家红线）。
 */

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { Context, type Fiber, type Plugin } from "@deepseek-ai/cordis";
import "@ai-game-server/api-ai-assistant";
import "@ai-game-server/api-mcp";
import localWebBundle from "@ai-game-server/bundle-local-web";
import { handleControlApi } from "./api-router.js";
import { handleOpsRoutes } from "./ops-routes.js";

/**
 * Web 宿主启动配置项。
 */
export interface StartWebOptions {
  /** 监听地址：默认 127.0.0.1（仅本机访问）；若设为 0.0.0.0 必须提供管理员密码与 MCP Token。 */
  host?: string;
  /** 监听端口：默认 24444，传入 0 可由操作系统分配随机空闲端口（适合自动化测试）。 */
  port?: number;
  /** 数据持久化根目录：默认当前工作目录下的 data/。 */
  dataRoot?: string;
  /** Web 前端产物目录（apps/web/dist），用于静态托管唯一全平台 Web 面板。 */
  webDistDir?: string;
  /** 是否在服务就绪后自动调用系统默认浏览器打开面板地址。 */
  open?: boolean;
  /** 公网监听门禁凭据：当 host 为非本机地址时强制校验。 */
  adminPassword?: string;
  mcpToken?: string;
}

/**
 * 已启动的 Web 宿主运行实例句柄。
 */
export interface RunningWebServer {
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly stop: () => Promise<void>;
}

// 静态资源后缀到 Content-Type 的映射表，覆盖 Vite 前端产物常见文件类型。
const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

/**
 * 校验公网监听安全门禁（规则 02）：
 * 只要监听地址不是本机回环（127.0.0.1 / localhost / ::1），必须同时设置管理员密码与 MCP Token，
 * 防止用户在云服务器上无鉴权裸奔暴露管理面板与 MCP 控制口。
 */
export function assertNetworkSecurityGate(options: StartWebOptions): void {
  const host = options.host ?? "127.0.0.1";
  const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "::1";
  if (isLoopback) return;

  const hasPassword = typeof options.adminPassword === "string" && options.adminPassword.trim().length >= 8;
  const hasToken = typeof options.mcpToken === "string" && options.mcpToken.trim().length >= 16;

  if (!hasPassword || !hasToken) {
    throw new Error(
      `安全门禁拦截：禁止在未配置管理员密码（>=8位）与 MCP Bearer Token（>=16位）时监听公网地址 ${host}。`,
    );
  }
}

/**
 * 统一输出 JSON 响应，带 UTF-8 编码头并关闭缓存，避免面板读到过期状态。
 */
function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

/**
 * 按平台调用系统默认浏览器打开面板地址；采用 detached 子进程避免阻塞主服务。
 */
function openBrowser(url: string): void {
  if (process.platform === "win32") {
    const child = spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" });
    child.unref();
    return;
  }

  const cmd = process.platform === "darwin" ? "open" : "xdg-open";
  const child = spawn(cmd, [url], { detached: true, stdio: "ignore" });
  child.unref();
}

/**
 * 尝试从 apps/web/dist 静态托管前端文件（含路径沙箱校验与 SPA index.html 回退）。
 */
async function serveStaticWeb(
  ctx: Context,
  webDistDir: string,
  reqPath: string,
  res: ServerResponse,
): Promise<boolean> {
  const sandbox = ctx.get("sandbox");
  if (!sandbox) return false;

  // 将 URL 路径归一化为相对路径；根路径默认映射到 index.html。
  const cleanRel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
  let targetPath: string;
  try {
    targetPath = sandbox.resolveInside(webDistDir, cleanRel);
  } catch {
    sendJson(res, 403, { code: "PATH_TRAVERSAL_DENIED", message: "非法静态资源路径。" });
    return true;
  }

  // 若目标文件不存在且非静态资源扩展名，则回退到 SPA 入口 index.html。
  let finalFile = targetPath;
  try {
    const stat = await fs.stat(finalFile);
    if (!stat.isFile()) {
      finalFile = path.join(webDistDir, "index.html");
    }
  } catch {
    if (path.extname(cleanRel)) {
      return false;
    }
    finalFile = path.join(webDistDir, "index.html");
  }

  try {
    const content = await fs.readFile(finalFile);
    const ext = path.extname(finalFile).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_BY_EXT[ext] ?? "application/octet-stream",
    });
    res.end(content);
    return true;
  } catch {
    return false;
  }
}

/**
 * 启动完整的本地/云端 Web 宿主：
 * 1. 先执行公网监听安全门禁校验；
 * 2. 创建 Cordis Context 并装配 local-web Bundle；
 * 3. 启动 HTTP 服务，挂载 /api/health、/api/system 与静态前端面板；
 * 4. 返回幂等的 stop() 句柄，确保退出时同时释放 HTTP 端口与 Cordis 插件树。
 */
export async function startWeb(options: StartWebOptions = {}): Promise<RunningWebServer> {
  assertNetworkSecurityGate(options);

  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 24444;
  const dataRoot = path.resolve(options.dataRoot ?? path.join(process.cwd(), "data"));
  const webDistDir = options.webDistDir ? path.resolve(options.webDistDir) : "";
  const apiToken = options.mcpToken?.trim() || process.env.AGS_API_TOKEN?.trim() || randomBytes(24).toString("hex");
  const startedAt = Date.now();

  // 装配 Cordis 宿主上下文与 local-web Bundle，并等待含多层依赖的 mcp 服务就绪。
  const ctx = new Context();
  const bundleFiber: Fiber = ctx.plugin(localWebBundle, { dataRoot });
  await bundleFiber;
  await new Promise<void>((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error("等待 Cordis MCP 服务就绪超时。")), 3000);
    ctx.inject(["mcp"], () => {
      clearTimeout(timer);
      resolveReady();
    });
  });

  // 创建核心 HTTP 请求分发器：/api/* 走后端接口，其余走统一 Web 面板静态托管。
  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const reqUrl = new URL(req.url ?? "/", `http://${host}`);
      const pathname = reqUrl.pathname;

      if (pathname === "/mcp") {
        const mcp = ctx.get("mcp");
        if (!mcp) {
          sendJson(res, 503, { code: "SERVICE_UNAVAILABLE", message: "mcp 服务未就绪。" });
          return;
        }
        const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "::1";
        const bearerToken = options.mcpToken?.trim() || (isLoopback ? undefined : apiToken);
        await mcp.handleHttpRequest(req, res, { bearerToken });
        return;
      }

      if (pathname === "/api/health" && req.method === "GET") {
        sendJson(res, 200, {
          ok: true,
          service: "ai-game-server",
          uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
          cordis: {
            sandboxReady: Boolean(ctx.get("sandbox")),
            controlStoreReady: Boolean(ctx.get("controlStore")),
            javaManagerReady: Boolean(ctx.get("javaManager")),
            snapshotReady: Boolean(ctx.get("snapshot")),
            logAnalyzerReady: Boolean(ctx.get("logAnalyzer")),
            watchdogReady: Boolean(ctx.get("watchdog")),
            minecraftReady: Boolean(ctx.get("minecraft")),
            mcpReady: Boolean(ctx.get("mcp")),
            aiAssistantReady: Boolean(ctx.get("aiAssistant")),
          },
        });
        return;
      }

      if (pathname === "/api/system" && req.method === "GET") {
        const opsHandled = await handleOpsRoutes(ctx, req, res, reqUrl, dataRoot, sendJson);
      if (opsHandled) return;

      const addr = server.address();
        const activePort = typeof addr === "object" && addr ? addr.port : requestedPort;
        sendJson(res, 200, {
          platform: process.platform,
          arch: process.arch,
          nodeVersion: process.version,
          hostname: os.hostname(),
          memoryMb: {
            total: Math.round(os.totalmem() / (1024 * 1024)),
            free: Math.round(os.freemem() / (1024 * 1024)),
          },
          dataRoot,
          listen: { host, port: activePort },
        });
        return;
      }

      const opsHandled = await handleOpsRoutes(ctx, req, res, reqUrl, dataRoot, sendJson);
      if (opsHandled) return;

      const addr = server.address();
      const activePort = typeof addr === "object" && addr ? addr.port : requestedPort;
      const handled = await handleControlApi(req, res, reqUrl, {
        ctx,
        host,
        port: activePort,
        apiToken,
      });
      if (handled) return;

      if (webDistDir) {
        const served = await serveStaticWeb(ctx, webDistDir, pathname, res);
        if (served) return;
      }

      sendJson(res, 404, {
        code: "NOT_FOUND",
        message: webDistDir
          ? `未找到路由 ${pathname}（请确认已构建 apps/web 产物）。`
          : `未找到接口 ${pathname}。`,
      });
    } catch (error) {
      sendJson(res, 500, {
        code: "INTERNAL_ERROR",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 异步等待端口绑定完成，获取操作系统分配的真实端口（支持 port: 0 测试）。
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : requestedPort;
  const url = `http://${host}:${actualPort}`;

  if (options.open) {
    openBrowser(url);
  }

  // 幂等关闭函数：先停 HTTP 监听，再卸载 Cordis Bundle 释放全部子插件资源。
  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await bundleFiber.dispose();
  };

  return { url, host, port: actualPort, stop };
}

/**
 * 启动纯 stdio 模式的原生 MCP Server（供 `pnpm ags mcp` 被外部 AI Agent 直接拉起）。
 * 注意：stdio 模式下严禁向 stdout 打印非 JSON-RPC 杂讯，所有诊断信息仅写 stderr。
 */
export async function startMcpStdio(options: { dataRoot?: string } = {}): Promise<{
  stop: () => Promise<void>;
}> {
  const dataRoot = path.resolve(options.dataRoot ?? path.join(process.cwd(), "data"));
  const ctx = new Context();
  const bundleFiber: Fiber = ctx.plugin(localWebBundle, { dataRoot });
  await bundleFiber;

  await new Promise<void>((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error("等待 Cordis MCP 服务就绪超时。")), 3000);
    ctx.inject(["mcp"], () => {
      clearTimeout(timer);
      resolveReady();
    });
  });

  const stdio = await ctx.mcp.startStdioServer();
  let stopped = false;
  return {
    stop: async () => {
      if (stopped) return;
      stopped = true;
      await stdio.close();
      await bundleFiber.dispose();
    },
  };
}

/**
 * Cordis 插件默认导出：满足工作区 `plugin-default-export` 门禁，
 * 允许未来作为宿主插件挂载到更高层运行时中。
 */
const webServerPlugin: Plugin.Object<StartWebOptions> = {
  name: "host-web-server",
  apply(ctx: Context, config: StartWebOptions = {}) {
    let running: RunningWebServer | null = null;
    ctx.effect(() => {
      void startWeb(config).then((instance) => {
        running = instance;
      });
      return () => {
        void running?.stop();
      };
    });
  },
};

export default webServerPlugin;
