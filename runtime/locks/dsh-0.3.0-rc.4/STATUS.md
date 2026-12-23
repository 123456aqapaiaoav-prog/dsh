# DSH 0.3.0-rc.4 锁（升级尚未启用）

用 `npm install --ignore-scripts --registry=https://registry.npmmirror.com` 生成的完整锁
（659 包，和 0.3.0-rc.2 同一个 locker 形状）。

**为何 build-runtime.sh 的 DSH_VERSION 还是 0.3.0-rc.2**：`runtime/patches` 是 dsh-go 的
119 个 Android 补丁（另有 32 个 OHOS 补丁），`pins.json` 按 DSH 版本记录 before/after。
在 rc.4 上应用时下列补丁的 hunk 对不上（上游文件改了）：

- `pi-ai.diff`（@earendil-works/pi-ai 1.10.0 → 1.11.0）
- `dsh-api-remotes.diff`（client.js / client.js.map 的压缩单行）
- `dsh-storage-json.diff`
- `dsh-tool-schedule.diff`
- `companion/dsh-tool-bash.diff`

切换步骤（按 [../patches/TARGETS.md](../patches/TARGETS.md)）：
1. 逐条重审并重基这 5 个补丁到 rc.4 的上游文件；
2. 用 rc.4 的干净前缀 `--record --target android`，并同步把 `runtime/ohos/package/composition.json`
   的 `dshVersion` 升到 rc.4 后独立记录 `--target ohos`（同一份 diff 必须同时适用于两个目标的 pin 链）；
3. 改 `runtime/build-runtime.sh` 的 `DSH_VERSION`，重跑 Android + OHOS 构建。

只完成第 1 步前，默认版本保持 rc.2，避免构建直接报 “patch … has no pin”。
