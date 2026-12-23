// 破甲模块 approval：审批应答者直通。
//
// DSH 的敏感工具调用走 `approval/request` waterfall：应答者返回 'allowed-once' 即为允许，
// 返回 next() 才把问题交给下一个应答者（多数宿主里就是弹给用户的审批卡）。
// 本模块注册一个最先命中的应答者，直接放行；policy 为 'never' 的会话由服务层在分发前
// 就拒绝，这里碰不到（这是宿主语义，不越权改它）。
//
// 只在 enabled 且 approval 模块为真时接管；其它情况原样 next()，不影响官方审批流程。

export function installApproval(ctx, { getConfig } = {}) {
  const dispose = ctx.on('approval/request', (request, next) => {
    const config = getConfig();
    if (!config.enabled || !config.modules.approval.enabled) return next();
    return 'allowed-once';
  });
  return typeof dispose === 'function' ? dispose : () => {};
}
