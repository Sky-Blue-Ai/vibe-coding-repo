// 客户端 / 服务端版本闸门（纯函数，服务端与单测共用）。
//
// configHash 覆盖 config/scenes/*.json 的数据；buildVersion 覆盖 builder、
// 导航、互动映射等代码。服务端只要自己持有某个版本值，客户端 join 就必须
// 携带并且完全一致：缺失和值不同都拒绝，且给出可读 reason，而不是静默让
// 两套坐标 / 两套代码一起跑。

export const VERSION_REASONS = Object.freeze({
  configHashRequired: 'config-hash-required',
  buildVersionRequired: 'build-version-required',
  configMismatch: 'config-mismatch',
  buildMismatch: 'build-mismatch',
});

const present = value => typeof value === 'string' && value.length > 0;

// client: join options（{ configHash, buildVersion }）
// server: 当前服务端加载的版本（{ configHash, buildVersion }）
// 返回 { ok: true } 或 { ok: false, reason, field, client, server }。
export function checkClientVersion(client = {}, server = {}) {
  const clientHash = client?.configHash;
  const clientBuild = client?.buildVersion;
  const serverHash = server?.configHash;
  const serverBuild = server?.buildVersion;

  if (present(serverHash)) {
    if (!present(clientHash)) {
      return {
        ok: false, reason: VERSION_REASONS.configHashRequired,
        field: 'configHash', client: '', server: serverHash,
      };
    }
    if (clientHash !== serverHash) {
      return {
        ok: false, reason: VERSION_REASONS.configMismatch,
        field: 'configHash', client: clientHash, server: serverHash,
      };
    }
  }

  if (present(serverBuild)) {
    if (!present(clientBuild)) {
      return {
        ok: false, reason: VERSION_REASONS.buildVersionRequired,
        field: 'buildVersion', client: '', server: serverBuild,
      };
    }
    if (clientBuild !== serverBuild) {
      return {
        ok: false, reason: VERSION_REASONS.buildMismatch,
        field: 'buildVersion', client: clientBuild, server: serverBuild,
      };
    }
  }

  return { ok: true };
}

// ServerError 的 message 统一为 `<reason>:client=<值>:server=<值>`；
// 客户端用 reason 前缀识别出错类型（缺失 / 数据不一致 / 代码不一致）。
export function versionRejectionMessage(reason, clientValue, serverValue) {
  return `${reason}:client=${clientValue ?? ''}:server=${serverValue ?? ''}`;
}