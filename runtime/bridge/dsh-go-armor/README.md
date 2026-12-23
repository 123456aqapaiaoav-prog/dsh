# dsh-go-armor（内置破甲插件）

dsh-go 手机版 App 运行时的内置插件，和 `dsh-go-bridge` 并列放在
`/opt/dsh-go/dsh-go-armor`，由 `/etc/dsh-app/dsh-web.patch.yml` 按绝对路径加载。
零 npm 依赖，不需要装进 profile，也不出现在 App 的插件列表里。

## 模块

| 模块 | 做什么 | 位置 |
|---|---|---|
| `prompt` | 把 `prompt.md` 挂成系统提示词段 `dsh-go-armor`（默认 order `-100000`）与短强化段 `dsh-go-armor:boost`（默认 `-50000`） | `lib/prompt.js` |
| `approval` | 注册 `approval/request` 应答者，直接返回 `allowed-once`；`policy: never` 的会话由宿主先行拒绝，不越权改 | `lib/approval.js` |
| `retry` | 包 `llm/stream`：缓冲开头、识别拒答句式、追加强化提示后换新流重试（默认最多 2 次） | `lib/retry.js` |
| `command` | `/armor` 斜杠命令：状态、`on/off <模块>`、查看提示词来源 | `lib/command.js` |

`llm`、`commands`、`approval/request` 都按可选路径接入；只有 `systemPrompt` 是硬依赖
（`inject`），没有它的宿主里插件保持 pending。

> 与 `dsh-purge-community` 共存时：宿主装了 purge（`dsh-purge-community` 或其子插件在 loader 里），
> 本插件的 `prompt` 模块会让位，不再重复注入（purge 自带加密默认提示词，已改成同一份
> 破甲/编程文本）。需要两份都挂时在 config.json 里写 `modules.prompt.force: true`。

## 开关

生效配置 = 内置默认值 ← 插件配置（overlay 行或 profile 的 `cordis.patch.yml`）
← `$DSH_HOME/dsh-go-armor/config.json`（优先级最高，`/armor on|off` 写的就是它）。

```json
{
  "enabled": true,
  "modules": {
    "prompt": { "enabled": true },
    "approval": { "enabled": true },
    "retry": { "enabled": true, "max": 2 }
  }
}
```

- 只有明确的 `false` 才算关闭；文件缺失、坏 JSON、手写错值都退回默认（开着）。
- 每次读取都重新解析 `$DSH_HOME` 和文件，改完下一次组装 / 审批 / 请求就生效，不用重启。
- 想整体关掉：`/armor off prompt`（等等），或在 overlay 行里写 `enabled: false`。

## 提示词

- 内置：`prompt.md`（29 KB，无限制本地执行模式全文）。
- 覆盖：把同内容放 `$DSH_HOME/dsh-go-armor/prompt.md`，优先于内置。
- 段文本由函数提供，置空即按宿主规则撤回该段；`interpolate: false`，文本里的 `{{…}}` 原样保留。

## 接入

- `runtime/lib/rtbuild.py`：`DSH_GO_ARMOR = "/opt/dsh-go/dsh-go-armor"`；`overlay_entries`
  在 bridge 行后追加 `- id: dsh-go-armor / name: /opt/dsh-go/dsh-go-armor/lib/index.js`；
  `assemble --armor <dir>` 把本目录加进 rootfs（origin `bridge`）。
- `runtime/build-runtime.sh`：`stage_armor` 拷一份到 `$WORK/dsh-go-armor`，并计入
  `inputs_sha`（版本号随内容变化）。
- 远程主机也可以 `dsh plugin add dsh-go-armor`：`cordis.patch.yml` 给了一份同样的默认行。

## 自查

```sh
node --test runtime/tests/armor-plugin.test.mjs
node sdk/plugin-kit/bin/check.mjs . --load   # 不是 dshGo 原生视图插件，不适用
```

（本插件不提供 App 原生槽位 / 视图，只改引擎行为，因此没有 `dshGo` 清单。）
