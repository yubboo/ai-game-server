/**
 * @ai-game-server/bundle-local-web 本地 Web 形态装配插件（packages/bundle/local-web/src/index.ts）
 * 职责：把本地 Windows / Linux 运行形态所需的全部 Cordis 插件按顺序组合装配，
 *       使上层 apps/cli 或探针脚本只需挂载这一个 Bundle 即可拉起完整服务。
 * 运行环境：Host / Node.js 22+。
 */

import { type Context, type Plugin } from "@deepseek-ai/cordis";
import SandboxService from "@ai-game-server/core-sandbox";

/**
 * local-web 装配配置：声明数据持久化根目录等运行期基础参数。
 */
export interface LocalWebBundleConfig {
  /** 软件数据根目录（存放实例、快照与运行期配置），默认为当前工作目录下的 data/。 */
  dataRoot: string;
}

/**
 * local-web Cordis 装配插件本体。
 * 实现逻辑：
 * 1. 按依赖层级依次挂载核心底座插件（当前已接入 core-sandbox）；
 * 2. 后续 Phase 1 增量接入 instance、java-manager、minecraft、snapshot、gateway、web-server；
 * 3. 所有子插件随当前 Context 生命周期自动卸载，不在本文件手写分散清理逻辑。
 */
const localWebBundle: Plugin.Object<LocalWebBundleConfig> = {
  name: "bundle-local-web",
  apply(ctx: Context, _config: LocalWebBundleConfig) {
    // 挂载第一层安全底座：跨平台路径沙箱服务（ctx.sandbox）。
    ctx.plugin(SandboxService);
  },
};

export default localWebBundle;
