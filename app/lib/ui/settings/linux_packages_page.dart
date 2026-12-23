import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../runtime/runtime_bridge.dart';
import '../../runtime/runtime_state.dart' show runtimeBridgeProvider;
import '../shell/page_frame.dart';
import '../theme/app_icons.dart';
import '../theme/theme.dart';
import 'settings_widgets.dart';

/// 设置 · 安装 Linux 软件包：五套工具包，点「下载」就在本机 runtime 的 rootfs 里跑 apt。
///
/// 安装是后台线程里的一次 proot 调用，页面只等结果；失败把 apt 输出原样给出来。
/// 页面文案固定中文（和用户给的名字一致），不依赖 l10n 生成。
class LinuxPackagesPage extends ConsumerStatefulWidget {
  const LinuxPackagesPage({super.key});

  @override
  ConsumerState<LinuxPackagesPage> createState() => _LinuxPackagesPageState();
}

class _LinuxPackagesPageState extends ConsumerState<LinuxPackagesPage> {
  late Future<List<LinuxPackageSet>> _sets;
  String? _busy;
  String? _log;
  String? _error;

  RuntimeBridge get _bridge => ref.read(runtimeBridgeProvider);

  @override
  void initState() {
    super.initState();
    _sets = _loadSets();
  }

  Future<List<LinuxPackageSet>> _loadSets() async {
    try {
      return await _bridge.linuxPackageSets();
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
      return const [];
    }
  }

  Future<void> _install(LinuxPackageSet set) async {
    if (_busy != null) return;
    setState(() {
      _busy = set.id;
      _log = null;
      _error = null;
    });
    LinuxPackageInstallResult? result;
    String? error;
    try {
      result = await _bridge.installLinuxPackages(set.id);
    } catch (e) {
      error = e.toString();
    }
    if (!mounted) return;
    setState(() {
      _busy = null;
      _error = error;
      _log = result?.output;
    });
    if (result != null) {
      final ok = result.ok;
      final text = result.output.isEmpty
          ? (ok ? '安装完成' : '安装失败')
          : (ok ? '安装完成\n\n${result.output}' : '安装失败\n\n${result.output}');
      await showDialog<void>(
        context: context,
        builder: (dialog) => AlertDialog(
          title: Text('${set.label} · ${ok ? '完成' : '失败'}'),
          content: SizedBox(
            width: 520,
            child: SingleChildScrollView(child: SelectableText(text)),
          ),
          actions: [
            FilledButton(onPressed: () => Navigator.pop(dialog), child: const Text('好')),
          ],
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = DshColors.of(context);
    return AppPage.list(
      title: '安装 Linux 软件包',
      subtitle: const Text('跑在本机 runtime 的 Linux 环境里（apt），终端与 AI 的 bash 都能直接用'),
      children: [
        if (_error != null)
          SettingsSection(
            children: [
              Padding(
                padding: const EdgeInsets.all(14),
                child: Text(_error!, style: TextStyle(color: colors.danger)),
              ),
            ],
          ),
        FutureBuilder<List<LinuxPackageSet>>(
          future: _sets,
          builder: (context, snapshot) {
            final sets = snapshot.data ?? const <LinuxPackageSet>[];
            if (snapshot.connectionState != ConnectionState.done) {
              return const Padding(
                padding: EdgeInsets.all(24),
                child: Center(child: CircularProgressIndicator()),
              );
            }
            if (sets.isEmpty) {
              return const SettingsSection(
                children: [
                  Padding(
                    padding: EdgeInsets.all(14),
                    child: Text('没有取到软件包清单：先在「引擎」里装好本机运行环境。'),
                  ),
                ],
              );
            }
            return SettingsSection(
              children: [
                for (final set in sets)
                  SettingsTile(
                    key: ValueKey('linux-packages-${set.id}'),
                    title: set.label,
                    subtitle: set.detail,
                    trailing: _busy == set.id
                        ? const SizedBox.square(
                            dimension: 20,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : TextButton(
                            onPressed: _busy == null ? () => unawaited(_install(set)) : null,
                            child: const Text('下载'),
                          ),
                  ),
              ],
            );
          },
        ),
        const SizedBox(height: 12),
        SettingsSection(
          children: [
            Padding(
              padding: const EdgeInsets.all(14),
              child: Text(
                '每套工具用 apt 安装，第一次会先更新索引；缺包名会自动跳过。'
                '安装过程需要联网，时间取决于网速与包体积。',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(color: colors.textTertiary),
              ),
            ),
          ],
        ),
      ],
    );
  }
}

/// 设置主页「能力」分组里的入口行。
class LinuxPackagesTile extends StatelessWidget {
  const LinuxPackagesTile({super.key, this.tint = 0});
  final int tint;

  @override
  Widget build(BuildContext context) {
    return SettingsTile(
      key: const ValueKey('settings-linux-packages'),
      icon: AppIcons.command,
      tint: tint,
      title: '安装 Linux 软件包',
      onTap: () => Navigator.of(context).push(
        MaterialPageRoute<void>(builder: (_) => const LinuxPackagesPage()),
      ),
    );
  }
}
