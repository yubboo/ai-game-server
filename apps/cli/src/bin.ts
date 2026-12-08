/**
 * AI Game Server 命令行入口（apps/cli/src/bin.ts）
 * 职责：解析 `pnpm ags <subcommand>` 参数并分发给对应宿主包；严禁在 apps/ 编写业务路由。
 * 支持命令：
 *   - pnpm ags web [--port 24444] [--host 127.0.0.1] [--open]
 *   - pnpm ags mcp [--data-root <path>]
 * 运行环境：Node.js 22+（由根 package.json 的 `ags` 脚本通过 tsx 启动）。
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { startMcpStdio, startWeb } from "@ai-game-server/host-web-server";

/**
 * 从命令行参数中读取指定标志后的值（例如 `--port 24444`）。
 */
function readArgValue(argv: readonly string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  if (index === -1 || index + 1 >= argv.length) return undefined;
  return argv[index + 1];
}

/**
 * CLI 主入口：解析子命令、拉起 Web 宿主并注册 SIGINT/SIGTERM 优雅停机钩子。
 */
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const target = argv[0];

  if (target === "web") {
    const cliDir = path.dirname(fileURLToPath(import.meta.url));
    const webDistDir = path.resolve(cliDir, "../../web/dist");

    const rawPort = readArgValue(argv, "--port");
    const parsedPort = rawPort ? Number(rawPort) : 24444;
    if (!Number.isInteger(parsedPort) || parsedPort < 0 || parsedPort > 65535) {
      throw new Error(`无效端口号：${rawPort}`);
    }

    const host = readArgValue(argv, "--host") ?? "127.0.0.1";
    const open = argv.includes("--open") || process.env.AGS_OPEN_BROWSER === "1";

    const running = await startWeb({
      host,
      port: parsedPort,
      webDistDir,
      open,
      adminPassword: process.env.AGS_ADMIN_PASSWORD,
      mcpToken: process.env.AGS_MCP_TOKEN,
    });

    console.log(`[AI Game Server] Web 面板已启动：${running.url}`);
    console.log(`[AI Game Server] 按 Ctrl+C 优雅停止服务。`);

    // 幂等优雅关停：收到中断信号后依次关闭 HTTP 监听与 Cordis 插件树。
    let stopping = false;
    const shutdown = () => {
      if (stopping) return;
      stopping = true;
      console.log("\n[AI Game Server] 正在停止服务并卸载 Cordis 插件...");
      void running
        .stop()
        .then(() => process.exit(0))
        .catch((error: unknown) => {
          console.error("[AI Game Server] 关闭服务失败：", error);
          process.exit(1);
        });
    };

    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    return;
  }

  if (target === "mcp") {
    const dataRoot = readArgValue(argv, "--data-root");
    const running = await startMcpStdio({ dataRoot });

    // stdio 模式下协议流量走 stdout，状态提示仅输出到 stderr，防止污染 JSON-RPC 帧。
    console.error("[AI Game Server] MCP stdio 服务已就绪，等待 AI Agent 连接。");

    let stopping = false;
    const shutdown = () => {
      if (stopping) return;
      stopping = true;
      void running
        .stop()
        .then(() => process.exit(0))
        .catch((error: unknown) => {
          console.error("[AI Game Server] 关闭 MCP 服务失败：", error);
          process.exit(1);
        });
    };

    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    return;
  }

  console.error(
    "用法：\n  pnpm ags web [--port 24444] [--host 127.0.0.1] [--open]\n  pnpm ags mcp [--data-root <path>]",
  );
  process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error("[AI Game Server] 启动失败：", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
