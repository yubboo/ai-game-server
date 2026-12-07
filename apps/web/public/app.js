/**
 * AI Game Server Web 面板前端入口脚本（apps/web/public/app.js）
 * 职责：向同源宿主接口 /api/health 与 /api/system 拉取实时运行状态并渲染到监控卡片。
 * 运行环境：现代浏览器 ESM。
 */

/**
 * 将键值列表安全渲染为 <dl> 子节点，使用 textContent 避免任何 XSS 风险。
 */
function renderPairs(container, pairs) {
  container.innerHTML = "";
  for (const [label, value] of pairs) {
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = String(value);
    container.append(dt, dd);
  }
}

/**
 * 刷新宿主健康状态与系统环境信息。
 */
async function refreshDashboard() {
  const dot = document.getElementById("status-dot");
  const badge = document.getElementById("host-badge");
  const healthKv = document.getElementById("health-kv");
  const systemKv = document.getElementById("system-kv");

  try {
    const [healthRes, sysRes] = await Promise.all([
      fetch("/api/health"),
      fetch("/api/system"),
    ]);

    if (!healthRes.ok || !sysRes.ok) {
      throw new Error(`HTTP 状态异常 (${healthRes.status} / ${sysRes.status})`);
    }

    const health = await healthRes.json();
    const sys = await sysRes.json();

    dot.className = "dot ok";
    badge.textContent = `${sys.listen.host}:${sys.listen.port}`;

    renderPairs(healthKv, [
      ["服务状态", health.ok ? "在线运行中" : "异常"],
      ["Cordis 沙箱", health.cordis?.sandboxReady ? "已挂载" : "未就绪"],
      ["已运行时长", `${health.uptimeSec} 秒`],
    ]);

    renderPairs(systemKv, [
      ["操作系统", `${sys.platform} (${sys.arch})`],
      ["Node 版本", sys.nodeVersion],
      ["可用内存", `${sys.memoryMb.free} MB / ${sys.memoryMb.total} MB`],
      ["数据根目录", sys.dataRoot],
    ]);
  } catch (error) {
    dot.className = "dot err";
    badge.textContent = "连接断开";
    renderPairs(healthKv, [["错误", error instanceof Error ? error.message : String(error)]]);
  }
}

await refreshDashboard();
setInterval(() => void refreshDashboard(), 5000);
