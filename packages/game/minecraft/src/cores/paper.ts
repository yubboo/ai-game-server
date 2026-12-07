/**
 * PaperMC 官方核心提供器（packages/game/minecraft/src/cores/paper.ts）
 * 职责：对接 PaperMC Fill v3 官方 API，列出版本、解析 STABLE 构建与 SHA-256 校验值。
 * 运行环境：Host / Node.js 22+。
 */

import type { MinecraftCoreInfo, MinecraftInstanceSummary } from "@ai-game-server/core-contracts";
import type { Fetcher, MinecraftCoreProvider, MinecraftCoreRelease } from "../types.js";

const API_ROOT = "https://fill.papermc.io/v3/projects/paper";
const USER_AGENT = "ai-game-server/0.1.0 (PaperMC Fill v3 client)";

interface PaperVersionDocument {
  version: {
    id: string;
    java: { version: { minimum: number } };
    support?: { status?: string; end?: string };
  };
}

interface PaperBuild {
  id: number;
  channel: string;
  downloads?: {
    "server:default"?: {
      name: string;
      url: string;
      checksums: { sha256: string };
    };
  };
}

/**
 * Paper 插件端核心提供器实现。
 */
export class PaperCoreProvider implements MinecraftCoreProvider {
  readonly info: MinecraftCoreInfo = {
    id: "paper",
    name: "Paper",
    category: "plugin",
    description: "高性能 Minecraft Java 插件服务端（PaperMC Fill v3，SHA-256 校验）",
    supportsPlugins: true,
    supportsMods: false,
    isProxy: false,
    implemented: true,
  };

  readonly readyLogMarker = "Done (";
  readonly stopCommand = "stop";

  constructor(private readonly fetcher: Fetcher = fetch) {}

  async listVersions(): Promise<string[]> {
    const document = await this.requestJson<{ versions?: Record<string, string[]> }>(API_ROOT);
    return Object.values(document.versions ?? {}).flat();
  }

  async getRelease(minecraftVersion: string): Promise<MinecraftCoreRelease> {
    const versionPath = encodeURIComponent(minecraftVersion);
    const versionDoc = await this.requestJson<PaperVersionDocument>(`${API_ROOT}/versions/${versionPath}`);
    if (versionDoc.version?.id !== minecraftVersion) {
      throw new Error("PaperMC 没有返回所请求的版本");
    }
    const minimumJava = versionDoc.version.java?.version?.minimum;
    if (!Number.isInteger(minimumJava)) {
      throw new Error("PaperMC 没有返回 Java 最低版本信息");
    }

    const builds = await this.requestJson<PaperBuild[]>(`${API_ROOT}/versions/${versionPath}/builds`);
    const stable = builds.find((build) => build.channel === "STABLE" && build.downloads?.["server:default"]);
    const download = stable?.downloads?.["server:default"];
    if (!stable || !download || !/^[a-f0-9]{64}$/i.test(download.checksums?.sha256 ?? "")) {
      throw new Error("这个 Paper 版本目前没有可用的 STABLE 服务端构建");
    }

    return {
      core: this.info.id,
      category: this.info.category,
      minecraftVersion,
      minimumJava,
      build: stable.id,
      channel: stable.channel,
      fileName: download.name,
      url: download.url,
      checksum: download.checksums.sha256.toLowerCase(),
      checksumAlgorithm: "sha256",
      ...(versionDoc.version.support?.status ? { supportStatus: versionDoc.version.support.status } : {}),
    };
  }

  buildLaunchArgs(instance: MinecraftInstanceSummary): string[] {
    return [
      `-Xms${instance.minRamMb}M`,
      `-Xmx${instance.maxRamMb}M`,
      "-jar",
      "server.jar",
      "--nogui",
    ];
  }

  private async requestJson<T>(url: string): Promise<T> {
    const response = await this.fetcher(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`PaperMC Fill API 返回 HTTP ${response.status}`);
    }
    return response.json() as Promise<T>;
  }
}
