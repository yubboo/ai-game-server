/**
 * Mojang 官方原版核心提供器（packages/game/minecraft/src/cores/vanilla.ts）
 * 职责：对接 Mojang piston-meta 官方版本清单，强制校验官方 HTTPS 域名与 SHA-1 摘要。
 * 运行环境：Host / Node.js 22+。
 */

import { createHash } from "node:crypto";
import type { MinecraftCoreInfo, MinecraftInstanceSummary } from "@ai-game-server/core-contracts";
import type { Fetcher, MinecraftCoreProvider, MinecraftCoreRelease } from "../types.js";

const VERSION_MANIFEST_URL = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const USER_AGENT = "ai-game-server/0.1.0 (Minecraft Java server manager)";
const META_HOST = "piston-meta.mojang.com";
const SERVER_HOSTS = new Set(["piston-data.mojang.com", "launcher.mojang.com"]);

interface MojangVersionEntry {
  id: string;
  type: string;
  url: string;
  sha1: string;
}

interface MojangVersionManifest {
  versions: MojangVersionEntry[];
}

interface MojangVersionDocument {
  id: string;
  type: string;
  javaVersion?: { majorVersion?: number };
  downloads?: {
    server?: {
      sha1?: string;
      size?: number;
      url?: string;
    };
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSha1(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{40}$/i.test(value);
}

function parseVersionManifest(value: unknown): MojangVersionManifest {
  if (!isRecord(value) || !Array.isArray(value.versions)) {
    throw new Error("Mojang 没有返回有效的 Minecraft 版本清单");
  }
  const versions = value.versions.filter(
    (entry): entry is MojangVersionEntry =>
      isRecord(entry) &&
      typeof entry.id === "string" &&
      typeof entry.type === "string" &&
      typeof entry.url === "string" &&
      isSha1(entry.sha1),
  );
  if (versions.length === 0) {
    throw new Error("Mojang 版本清单中没有可用版本");
  }
  return { versions };
}

function assertOfficialUrl(value: string, hosts: Set<string> | string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Mojang 元数据中的下载地址无效");
  }
  const allowedHosts = typeof hosts === "string" ? new Set([hosts]) : hosts;
  if (
    url.protocol !== "https:" ||
    !allowedHosts.has(url.hostname) ||
    (url.port !== "" && url.port !== "443") ||
    url.username !== "" ||
    url.password !== ""
  ) {
    throw new Error("Mojang 元数据包含非官方 HTTPS 地址，已拒绝请求");
  }
  return url;
}

/**
 * Mojang 官方原版核心提供器实现。
 */
export class VanillaCoreProvider implements MinecraftCoreProvider {
  readonly info: MinecraftCoreInfo = {
    id: "vanilla",
    name: "Vanilla 原版",
    category: "vanilla",
    description: "Mojang 官方 Minecraft Java 原版服务端（版本清单与下载校验）",
    supportsPlugins: false,
    supportsMods: false,
    isProxy: false,
    implemented: true,
  };

  readonly readyLogMarker = "Done (";
  readonly stopCommand = "stop";

  constructor(private readonly fetcher: Fetcher = fetch) {}

  async listVersions(): Promise<string[]> {
    const manifest = await this.requestManifest();
    return manifest.versions.filter((version) => version.type === "release").map((version) => version.id);
  }

  async getRelease(minecraftVersion: string): Promise<MinecraftCoreRelease> {
    const manifest = await this.requestManifest();
    const entry = manifest.versions.find(
      (version) => version.id === minecraftVersion && version.type === "release",
    );
    if (!entry) {
      throw new Error(`Mojang 官方清单中找不到正式版 ${minecraftVersion}`);
    }

    const metadataUrl = assertOfficialUrl(entry.url, META_HOST);
    const metadataResponse = await this.fetcher(metadataUrl, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    });
    if (!metadataResponse.ok) {
      throw new Error(`Mojang 版本元数据返回 HTTP ${metadataResponse.status}`);
    }
    const metadataBytes = Buffer.from(await metadataResponse.arrayBuffer());
    const metadataSha1 = createHash("sha1").update(metadataBytes).digest("hex");
    if (metadataSha1 !== entry.sha1.toLowerCase()) {
      throw new Error("Mojang 版本元数据 SHA-1 校验失败，已中止安装");
    }

    let parsedDocument: unknown;
    try {
      parsedDocument = JSON.parse(metadataBytes.toString("utf8")) as unknown;
    } catch {
      throw new Error("Mojang 版本元数据不是有效 JSON");
    }
    if (!isRecord(parsedDocument)) {
      throw new Error("Mojang 版本元数据结构无效");
    }
    const document = parsedDocument as unknown as MojangVersionDocument;
    if (document.id !== minecraftVersion || document.type !== "release") {
      throw new Error("Mojang 返回的版本元数据与请求版本不一致");
    }

    const server = document.downloads?.server;
    const fileSize = server?.size;
    if (
      !server ||
      !isSha1(server.sha1) ||
      typeof fileSize !== "number" ||
      !Number.isSafeInteger(fileSize) ||
      fileSize <= 0
    ) {
      throw new Error(`Mojang 没有为 ${minecraftVersion} 提供有效的原版服务端下载信息`);
    }
    const downloadUrl = assertOfficialUrl(server.url ?? "", SERVER_HOSTS);
    const minimumJava = document.javaVersion?.majorVersion ?? 8;
    if (!Number.isInteger(minimumJava) || minimumJava < 1) {
      throw new Error("Mojang 没有返回有效的 Java 最低版本信息");
    }

    return {
      core: this.info.id,
      category: this.info.category,
      minecraftVersion,
      minimumJava,
      build: minecraftVersion,
      channel: "release",
      fileName: "server.jar",
      url: downloadUrl.toString(),
      checksum: server.sha1.toLowerCase(),
      checksumAlgorithm: "sha1",
      fileSize,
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

  private async requestManifest(): Promise<MojangVersionManifest> {
    const response = await this.fetcher(VERSION_MANIFEST_URL, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`Mojang 版本清单返回 HTTP ${response.status}`);
    }
    return parseVersionManifest(await response.json());
  }
}
