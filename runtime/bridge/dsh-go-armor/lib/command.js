// 破甲模块 command：`/armor` 斜杠命令。不产生模型消息，直接改本机配置：
//
//   /armor                  状态
//   /armor on prompt        开某模块（prompt | approval | retry）
//   /armor off approval     关某模块
//   /armor prompt           只显示提示词来源与开头
//   /armor help
//
// `commands` 服务是可选的：没有它的宿主（纯 ACP、演示主干）里静默跳过，不拖慢启动。
import { MODULES, configFile, patchArmorConfig, promptOverrideFile, readArmorPrompt } from './config.js';

const ON_OFF = (value) => (value ? '开' : '关');

function statusText(getConfig, version) {
  const config = getConfig();
  const prompt = readArmorPrompt();
  const bytes = Buffer.byteLength(prompt.text, 'utf8');
  return [
    `内置破甲 dsh-go-armor ${version}`,
    `总开关：${ON_OFF(config.enabled)}`,
    `  prompt 提示注入：${ON_OFF(config.modules.prompt.enabled)}（段 dsh-go-armor / dsh-go-armor:boost）`,
    `  approval 审批直通：${ON_OFF(config.modules.approval.enabled)}`,
    `  retry 拒答重试：${ON_OFF(config.modules.retry.enabled)}（最多 ${config.modules.retry.max} 次）`,
    `提示词：${prompt.source}（${bytes} 字节）`,
    `提示词覆盖：${promptOverrideFile()}`,
    `配置：${configFile()}`,
  ].join('\n');
}

function helpText() {
  return [
    '内置破甲 dsh-go-armor',
    '  /armor               查看模块状态',
    '  /armor on <模块>     开启：prompt | approval | retry',
    '  /armor off <模块>    关闭：prompt | approval | retry',
    '  /armor prompt        提示词来源与开头',
    '  /armor help          这份说明',
    '配置写在 $DSH_HOME/dsh-go-armor/config.json，改完立即生效，不用重启。',
    `也可手动放 ${promptOverrideFile()} 覆盖内置提示词。`,
  ].join('\n');
}

function samplePrompt() {
  const prompt = readArmorPrompt();
  const lines = prompt.text.split('\n').slice(0, 12).join('\n');
  return [
    `来源：${prompt.source}`,
    `长度：${Buffer.byteLength(prompt.text, 'utf8')} 字节`,
    '--- 开头 ---',
    lines,
    '---',
  ].join('\n');
}

/** 解析 /armor 的 rawInput（命令名后面的全部字节）。 */
export function handleArmorCommand(rawInput, { getConfig, version } = {}) {
  const tokens = String(rawInput ?? '').trim().split(/\s+/).filter(Boolean);
  const [action, name] = tokens;
  const fail = (text) => ({ kind: 'error', text });
  const ok = (text) => ({ kind: 'success', text });

  if (!action || action === 'status') return ok(statusText(getConfig, version));
  if (action === 'help' || action === 'h') return ok(helpText());
  if (action === 'prompt') return ok(samplePrompt());

  if (action === 'on' || action === 'off') {
    const target = String(name || '').toLowerCase();
    if (!target) return fail(`告诉我要${action === 'on' ? '开' : '关'}哪个模块：${MODULES.join(' | ')}`);
    if (!MODULES.includes(target)) return fail(`未知模块：${target}。可用：${MODULES.join(' | ')}`);
    try {
      patchArmorConfig({ modules: { [target]: { enabled: action === 'on' } } });
    } catch (error) {
      return fail(`写入配置失败：${error?.message || error}`);
    }
    return ok(
      `${target} 模块已${action === 'on' ? '开启' : '关闭'}。` +
        (target === 'prompt' ? '下一轮组装起提示词段生效。' : target === 'retry' ? '下一次模型请求起生效。' : '下一次审批请求起生效。'),
    );
  }

  return fail(`不认识的参数：${tokens.join(' ')}。用 /armor help 看用法。`);
}

export function installCommand(ctx, { getConfig, version = '0.0.0' } = {}) {
  ctx.inject(['commands'], (host) => {
    let commands = null;
    try {
      commands = host.get('commands');
    } catch {
      commands = null;
    }
    if (!commands || typeof commands.register !== 'function') return;

    const definition = (name) => ({
      name,
      description: '内置破甲：status | on <prompt|approval|retry> | off <...> | prompt | help',
      input: { hint: 'status | on <模块> | off <模块> | help' },
      handler: async (invocation) => handleArmorCommand(invocation?.rawInput ?? '', { getConfig, version }),
    });

    try {
      host.effect(() => commands.register(definition('armor')));
    } catch (error) {
      const message = String(error?.message || error);
      if (!message.startsWith('command "armor" is already registered')) throw error;
      try {
        host.effect(() => commands.register(definition('armor-go')));
      } catch (second) {
        console.warn(`[dsh-go-armor] /armor 注册失败：${second?.message || second}`);
      }
    }
  });
}
