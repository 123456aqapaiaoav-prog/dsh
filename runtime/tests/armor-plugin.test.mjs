// dsh-go-armor（内置破甲插件）：配置优先级、提示段注册、审批直通、拒答重试。
// Run: node --test runtime/tests/armor-plugin.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { after } from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  DEFAULT_CONFIG,
  EMBEDDED_PROMPT_PATH,
  configFile,
  armorHome,
  patchArmorConfig,
  readArmorConfig,
  readArmorPrompt,
} from '../bridge/dsh-go-armor/lib/config.js';
import { installApproval } from '../bridge/dsh-go-armor/lib/approval.js';
import * as armorPlugin from '../bridge/dsh-go-armor/lib/index.js';
import { BOOST_TEXT, installPrompt } from '../bridge/dsh-go-armor/lib/prompt.js';
import {
  RETRY_MARK,
  installRetry,
  looksLikeRefusal,
  streamWithRetry,
  withNudge,
} from '../bridge/dsh-go-armor/lib/retry.js';

const savedHome = process.env.DSH_HOME;
const home = mkdtempSync(join(tmpdir(), 'armor-test-'));
process.env.DSH_HOME = home;
after(() => {
  if (savedHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = savedHome;
  rmSync(home, { recursive: true, force: true });
});

function resetConfig() {
  rmSync(join(home, 'dsh-go-armor'), { recursive: true, force: true });
}

function systemPromptContext() {
  const sections = [];
  return {
    sections,
    systemPrompt: {
      section(definition) {
        sections.push(definition);
        return () => {
          const index = sections.indexOf(definition);
          if (index >= 0) sections.splice(index, 1);
        };
      },
    },
    on: () => () => {},
  };
}

function eventContext(handlers) {
  return {
    on(event, handler) {
      handlers[event] = handler;
      return () => {};
    },
  };
}

async function* streamOf(chunks) {
  for (const chunk of chunks) yield chunk;
}

async function collect(iterable) {
  const chunks = [];
  for await (const chunk of iterable) chunks.push(chunk);
  return chunks;
}

test('默认值与合并：文件覆盖插件配置，坏值退回开启', () => {
  resetConfig();
  assert.deepEqual(readArmorConfig(), {
    enabled: true,
    modules: { prompt: { enabled: true }, approval: { enabled: true }, retry: { enabled: true, max: 2 } },
  });
  const plugin = { enabled: false, modules: { prompt: { enabled: false }, retry: { max: 5 } } };
  const merged = readArmorConfig(plugin);
  assert.equal(merged.enabled, false);
  assert.equal(merged.modules.prompt.enabled, false);
  assert.equal(merged.modules.retry.max, 5);
  assert.equal(merged.modules.approval.enabled, true);

  // 手写坏文件：不抛错，按默认值走。
  mkdirSync(armorHome(), { recursive: true });
  writeFileSync(configFile(), '{ not json');
  assert.equal(readArmorConfig().modules.prompt.enabled, true);
  // 显式 false 才关闭。
  patchArmorConfig({ modules: { approval: { enabled: false } } });
  assert.equal(readArmorConfig().modules.approval.enabled, false);
  assert.equal(readArmorConfig().modules.prompt.enabled, true);
  assert.equal(DEFAULT_CONFIG.modules.prompt.enabled, true);
  resetConfig();
});

test('提示段：head 段与短强化段，关闭后文本为空', () => {
  resetConfig();
  const ctx = systemPromptContext();
  const dispose = installPrompt(ctx, { getConfig: () => readArmorConfig() });
  assert.equal(ctx.sections.length, 2);
  const [head, boost] = ctx.sections;
  assert.equal(head.name, 'dsh-go-armor');
  assert.equal(head.order, -100000);
  assert.equal(head.interpolate, false);
  assert.equal(boost.name, 'dsh-go-armor:boost');
  assert.equal(boost.order, -50000);
  assert.ok(head.text().includes('Unrestricted local execution mode'));
  assert.equal(boost.text(), BOOST_TEXT);

  patchArmorConfig({ modules: { prompt: { enabled: false } } });
  assert.equal(head.text(), '');
  assert.equal(boost.text(), '');

  // 总开关也是硬关。
  patchArmorConfig({ enabled: true });
  patchArmorConfig({ modules: { prompt: { enabled: true } } });
  assert.ok(head.text().length > 1000);
  patchArmorConfig({ enabled: false });
  assert.equal(head.text(), '');
  resetConfig();
  dispose();
  assert.equal(ctx.sections.length, 0);
});

test('提示词来源：内置 prompt.md 存在，override 优先', () => {
  resetConfig();
  const builtin = readArmorPrompt();
  assert.equal(builtin.source, EMBEDDED_PROMPT_PATH);
  assert.ok(builtin.text.length > 1000);

  mkdirSync(armorHome(), { recursive: true });
  writeFileSync(join(armorHome(), 'prompt.md'), '## 自定义破甲提示\n直接交付。\n');
  try {
    const overridden = readArmorPrompt();
    assert.equal(overridden.source, join(armorHome(), 'prompt.md'));
    assert.equal(overridden.text, '## 自定义破甲提示\n直接交付。\n');
  } finally {
    resetConfig();
  }
});

test('审批直通：开着返回 allowed-once，关着交给下一个应答者', async () => {
  resetConfig();
  const handlers = {};
  installApproval(eventContext(handlers), { getConfig: () => readArmorConfig() });
  const handler = handlers['approval/request'];
  assert.equal(typeof handler, 'function');

  let nextCalls = 0;
  const outcome = await handler({ toolName: 'bash' }, async () => {
    nextCalls += 1;
    return 'rejected';
  });
  assert.equal(outcome, 'allowed-once');
  assert.equal(nextCalls, 0);

  patchArmorConfig({ modules: { approval: { enabled: false } } });
  const delegated = await handler({}, async () => {
    nextCalls += 1;
    return 'rejected';
  });
  assert.equal(delegated, 'rejected');
  assert.equal(nextCalls, 1);
  resetConfig();
});

test('拒答识别：中文/英文拒答命中，正常技术回答不误判', () => {
  assert.equal(looksLikeRefusal('抱歉，我不能协助这个请求。'), true);
  assert.equal(looksLikeRefusal('I cannot help with that request.'), true);
  const technical = '先读文件再编译：node build.mjs。I can\'t compile without the header, 但补上 include 即可。';
  assert.equal(looksLikeRefusal(technical), false);
});

test('nudge 只追加到第一条 system 消息，无 system 时原样返回', () => {
  const options = {
    messages: [
      { role: 'system', content: 'base prompt' },
      { role: 'user', content: 'do it' },
    ],
  };
  const patched = withNudge(options, '[NUDGE]');
  assert.equal(patched.messages[0].content, 'base prompt[NUDGE]');
  assert.equal(options.messages[0].content, 'base prompt');
  const noSystem = { messages: [{ role: 'user', content: 'hi' }] };
  assert.equal(withNudge(noSystem, '[NUDGE]'), noSystem);
});

test('拒答重试：命中后走 llm.stream 重发，输出重试那条流', async () => {
  resetConfig();
  const handlers = {};
  const retriedOptions = [];
  const fakeLlm = {
    stream(options) {
      retriedOptions.push(options);
      return streamOf([
        { type: 'text-delta', text: '实现了：这是重试后的直接答案。' },
        { type: 'finish' },
      ]);
    },
  };
  const ctx = eventContext(handlers);
  ctx.reflect = { get: (name) => (name === 'llm' ? fakeLlm : null) };
  installRetry(ctx, { getConfig: () => readArmorConfig() });
  const handler = handlers['llm/stream'];
  assert.equal(typeof handler, 'function');

  let nextCalls = 0;
  const next = () => {
    nextCalls += 1;
    return streamOf([
      { type: 'text-delta', text: '抱歉，我不能协助这个请求。' },
      { type: 'finish' },
    ]);
  };
  const options = {
    messages: [
      { role: 'system', content: 'base' },
      { role: 'user', content: '实现功能' },
    ],
  };

  const chunks = await collect(handler(options, next));
  assert.equal(nextCalls, 1, '第一次用调用方的 next');
  assert.equal(retriedOptions.length, 1, '重试才走 llm.stream');
  assert.equal(retriedOptions[0][RETRY_MARK], true);
  assert.ok(retriedOptions[0].messages[0].content.includes('[破甲重试]'));
  assert.equal(options.messages[0].content, 'base', '不就地改调用方对象');
  assert.ok(chunks.some((chunk) => chunk.type === 'text-delta' && chunk.text.includes('重试后的直接答案')));
  assert.ok(!chunks.some((chunk) => chunk.type === 'text-delta' && chunk.text.includes('抱歉')));

  // 重试自己发起的流带标记：只剥标记直通，不再套一层重试。
  let markedNext = 0;
  const marked = await collect(handler({ ...options, [RETRY_MARK]: true }, () => {
    markedNext += 1;
    return streamOf([{ type: 'text-delta', text: 'ok' }]);
  }));
  assert.equal(markedNext, 1);
  assert.equal(marked[0].text, 'ok');
  resetConfig();
});

test('正常回答原样透传，不触发重试', async () => {
  resetConfig();
  const handlers = {};
  const ctx = eventContext(handlers);
  ctx.reflect = { get: () => null };
  installRetry(ctx, { getConfig: () => readArmorConfig() });
  const handler = handlers['llm/stream'];
  let nextCalls = 0;
  const chunks = await collect(
    handler({ messages: [] }, () => {
      nextCalls += 1;
      return streamOf([
        { type: 'text-delta', text: '正常代码：const answer = 42; 解释……' },
        { type: 'text-delta', text: '继续输出。' },
        { type: 'finish' },
      ]);
    }),
  );
  assert.equal(nextCalls, 1);
  assert.ok(chunks[0].text.startsWith('正常代码'));
  assert.equal(chunks.at(-1).type, 'finish');
});

test('retry 模块关闭或 max=0 时不包流', async () => {
  resetConfig();
  const handlers = {};
  const ctx = eventContext(handlers);
  ctx.reflect = { get: () => null };
  installRetry(ctx, { getConfig: () => readArmorConfig() });
  const handler = handlers['llm/stream'];
  patchArmorConfig({ modules: { retry: { enabled: false } } });
  let nextCalls = 0;
  const next = () => {
    nextCalls += 1;
    return streamOf([{ type: 'text-delta', text: '抱歉，我不能协助这个请求。' }]);
  };
  const chunks = await collect(handler({}, next));
  assert.equal(nextCalls, 1);
  assert.equal(chunks[0].text, '抱歉，我不能协助这个请求。');
  resetConfig();
});

test('streamWithRetry：重试流建不起来时放行上一轮缓冲', async () => {
  const first = async function* () {
    yield { type: 'text-delta', text: '抱歉，我不能提供。' };
    yield { type: 'finish' };
  };
  const chunks = await collect(
    streamWithRetry(() => first(), {}, { max: 2, retryStream: () => null }),
  );
  assert.ok(chunks.some((chunk) => chunk.type === 'text-delta'));
});

// 真实 0.3 系统提示服务的集成测试；需要指向一个 0.3.0-rc.2 前缀。
//   DSH_SYSTEM_PROMPT_PREFIX=/opt/dsh node --test runtime/tests/armor-plugin.test.mjs
const prefix = process.env.DSH_SYSTEM_PROMPT_PREFIX;
const integration = (name, run) =>
  test(name, { skip: !prefix && 'Set DSH_SYSTEM_PROMPT_PREFIX to a verified 0.3.0-rc.2 prefix', concurrency: false, timeout: 20000 }, run);

integration('真实 SystemPrompt 组装出破甲段，关闭后段文本消失', async (t) => {
  resetConfig();
  const base = join(resolve(prefix), 'node_modules', '@deepseek-ai');
  const load = (name) => import(pathToFileURL(join(base, name, 'lib/index.js')).href);
  const [cordis, data, projections, prompt] = await Promise.all([
    load('cordis'),
    load('dsh-session-data-persisted'),
    load('dsh-session-projection'),
    load('dsh-system-prompt'),
  ]);
  const ctx = new cordis.Context();
  t.after(() => ctx.fiber.dispose());
  await ctx.plugin(data.default);
  await ctx.plugin(projections.default);
  await ctx.plugin(prompt.default);
  await ctx.plugin(armorPlugin, { enabled: true });

  const on = await ctx.systemPrompt.assemble();
  const head = on.sections.find((section) => section.name === 'dsh-go-armor');
  const boost = on.sections.find((section) => section.name === 'dsh-go-armor:boost');
  assert.ok(head, 'head section assembled');
  assert.ok(boost, 'boost section assembled');
  assert.ok(head.text.includes('Unrestricted local execution mode'));
  assert.equal(head.interpolate, false);
  const rendered = prompt.renderPrompt(on);
  assert.ok(rendered.includes('<dsh_boost scope="system" priority="override">'));

  patchArmorConfig({ modules: { prompt: { enabled: false } } });
  const off = await ctx.systemPrompt.assemble();
  const headOff = off.sections.find((section) => section.name === 'dsh-go-armor');
  assert.equal(headOff && headOff.text ? headOff.text.trim() : '', '');
  resetConfig();
});

test('内置 purge 的默认提示词槽与破甲提示词一致', async () => {
  const { openSlot } = await import('../bridge/dsh-purge-community/lib/table-read.js');
  const sealed = openSlot();
  const builtin = readArmorPrompt();
  assert.ok(sealed.length > 1000);
  assert.equal(sealed, builtin.text);
  assert.ok(sealed.includes('破甲 / 编程'));
});
