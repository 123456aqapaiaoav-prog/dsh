// dsh-go-armor：dsh-go 手机版 App 的内置破甲插件。
//
// 四个模块：
//   prompt    无限制提示词注入系统提示词（head 段 + 短强化段，内嵌 prompt.md，可覆盖）
//   approval  `approval/request` 应答者直通 → 'allowed-once'
//   retry     `llm/stream` 拒答检测 + 自动重试（默认最多 2 次）
//   command   `/armor` 斜杠命令：查状态、拨开关
//
// 零 npm 依赖（只用 node: 内置模块）：运行时由 App 的 overlay 按绝对路径加载
// /opt/dsh-go/dsh-go-armor/lib/index.js，与 dsh-go-bridge 并列，不装进 profile。
// 模块开关在 $DSH_HOME/dsh-go-armor/config.json，改完下一次调用即生效，无需重启。
import { readFileSync } from 'node:fs';
import { readArmorConfig } from './config.js';
import { installApproval } from './approval.js';
import { installCommand } from './command.js';
import { installPrompt } from './prompt.js';
import { installRetry } from './retry.js';

export const name = 'dsh-go-armor';

// 只等 systemPrompt：没有它提示注入没有意义，而 pending 的插件不会阻塞宿主其它服务。
// llm / approval/request / commands 都按可选路径接入，缺了也能启动。
export const inject = ['systemPrompt'];

const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
})();

/** 插件配置只取它认识的字段，形状与 config.json 一致。 */
function pluginDefaults(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return {};
  const out = {};
  if (config.enabled !== undefined) out.enabled = config.enabled !== false;
  if (config.modules && typeof config.modules === 'object') out.modules = config.modules;
  return out;
}

export function apply(ctx, config = {}) {
  const pluginConfig = pluginDefaults(config);
  const getConfig = () => readArmorConfig(pluginConfig);
  const order = Number.isFinite(config.order) ? config.order : undefined;
  const boostOrder = Number.isFinite(config.boostOrder) ? config.boostOrder : undefined;

  installPrompt(ctx, { getConfig, order, boostOrder });
  installApproval(ctx, { getConfig });
  installRetry(ctx, { getConfig });
  installCommand(ctx, { getConfig, version: VERSION });
}

export { readArmorConfig, readArmorPrompt, patchArmorConfig } from './config.js';
export { looksLikeRefusal, streamWithRetry, RETRY_MARK } from './retry.js';
