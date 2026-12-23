# 内置说明（dsh-go）

本目录是 `/storage/emulated/0/dsh/package/`（dsh-purge-community 1.8.0）的完整副本，
随 dsh-go 运行时内置：

- 构建时落到 `/opt/dsh/node_modules/dsh-purge-community`，并在 `@deepseek-ai/dsh/package.json`
  的 `dependencies` 里声明，使 profile bundle 名与插件导入都从安装树解析；
- `runtime/boot/local-web.mjs` 把 `dsh-purge-community` 加进 web profile 的
  `dsh.profile.bundles`（rescue profile 不加），并移除旧 profile 里残留的同名 npm 依赖；
- 唯一的内容改动：`lib/asset-table.js` 里加密默认提示词槽（`SLOT/MASK/TAG/IV`）已用
  `lib/table-key.js` 的 `sealSlot()` 重新封装为 `runtime/bridge/dsh-go-armor/prompt.md`
  的破甲 / 编程版文本；`openSlot()` 解出的正是这份文本，其余文件逐字节未动。
