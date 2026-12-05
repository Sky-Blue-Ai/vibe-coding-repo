// 集成脚本用：从运行中的服务端 /health 读取加入房间必须携带的版本字段。
// 服务端强制校验 configHash + buildVersion；headless 客户端不再手写 / 猜测。
export async function fetchServerVersion(baseUrl) {
  const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/health`);
  if (!response.ok) throw new Error(`GET /health failed: ${response.status}`);
  const health = await response.json();
  if (!health?.configHash || !health?.buildVersion) {
    throw new Error('/health must expose configHash and buildVersion');
  }
  return {
    configHash: health.configHash,
    buildVersion: health.buildVersion,
  };
}