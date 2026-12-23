// All local launch modes prepare the same profile before the CLI reads its bundles.
// Keep this outside the optional boot cache: a failed profile write must fail startup.
import './boot-cache.mjs';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [{ initProfile, readProfileManifest, resolveProfileDir }, { PROFILE_TEMPLATES }, { withFileLock, writeFileAtomic }, { isMap, isSeq, parseDocument }] =
  await Promise.all([
    import('../dsh/node_modules/@deepseek-ai/dsh-app-boot/lib/index.js'),
    import('../dsh/node_modules/@deepseek-ai/dsh-official-bundles/lib/index.js'),
    import('../dsh/node_modules/@deepseek-ai/dsh-atomic-write/lib/index.js'),
    import('../dsh/node_modules/yaml/dist/index.js'),
  ]);

// DSH 0.2.x settings writes persisted inherited non-volatile defaults (such as
// agent-loop.agents: []) into cordis.patch.yml; DSH 0.3 rejects removed keys (0.3.0-rc.2 deprecates agent-loop.agents).
const REMOVED_CONFIG_KEYS = {
  'agent-loop': ['agents'],
  tools: ['mode', 'maxParallelSubCalls'],
  'api-session-controller': ['nativeOpen'],
};
const JS_TAG = { tag: 'tag:yaml.org,2002:js', resolve: (value) => value };

async function migratePatchFile(patchPath) {
  if (!existsSync(patchPath)) return;
  const before = await readFile(patchPath, 'utf8');
  if (!Object.keys(REMOVED_CONFIG_KEYS).some((id) => before.includes(id))) return;
  const document = parseDocument(before, { customTags: [JS_TAG] });
  if (document.errors.length > 0 || !isSeq(document.contents)) return;
  let changed = false;
  for (let i = document.contents.items.length - 1; i >= 0; i--) {
    const item = document.contents.items[i];
    if (!isMap(item) || item.has('insert')) continue;
    const id = item.get('id');
    const drop = typeof id === 'string' && Object.hasOwn(REMOVED_CONFIG_KEYS, id) ? REMOVED_CONFIG_KEYS[id] : undefined;
    if (!drop) continue;
    const config = item.get('config', true);
    if (!isMap(config)) continue;
    let rowChanged = false;
    for (const key of drop) {
      if (config.delete(key)) rowChanged = true;
    }
    if (!rowChanged) continue;
    changed = true;
    if (config.items.length === 0) {
      item.delete('config');
      if (item.items.length === Number(item.has('id')) + Number(item.has('name'))) {
        document.delete(i);
      }
    }
  }
  if (!changed) return;
  let after;
  try {
    after = String(document);
  } catch {
    return;
  }
  const mode = (await stat(patchPath)).mode & 0o777;
  await writeFileAtomic(patchPath, after, { mode });
}

// The shim also admits Android's exact rescue invocation. Consume its official
// reset before adding the bundle, so the CLI cannot replace the result again.
const name = process.argv[2] === '--profile' ? process.argv[3] : 'web';
if (name !== 'web') {
  const { initializeProfileFromDefault } = await import('../dsh/node_modules/@deepseek-ai/dsh/lib/profile-boot.js');
  initializeProfileFromDefault(name, 'web');
  process.argv.splice(4, 2);
}
const dir = resolveProfileDir(name);
const filename = join(dir, 'package.json');
const bundle = '@deepseek-ai/dsh-client-ui-exec-host';
// 内置破甲：dsh-go 运行时把完整的 dsh-purge-community 放在 DSH 安装的 node_modules 里
//（bundle 名先按安装树解析），这里把它加进 profile 的 bundles。包不存在时（CI 的测试前缀）
// 不加；rescue profile 保持干净，不加破甲。
const PURGE = 'dsh-purge-community';
const purgeInstalled = existsSync(fileURLToPath(new URL('../dsh/node_modules/dsh-purge-community/package.json', import.meta.url)));
const wantedBundles = [bundle, ...(purgeInstalled && name !== 'dsh-app-safe' ? [PURGE] : [])];
await mkdir(dir, { recursive: true });
await withFileLock(filename, async () => {
  if (!existsSync(filename)) initProfile(dir, PROFILE_TEMPLATES.web.bundles);
  if (name === 'web') await migratePatchFile(join(dir, 'cordis.patch.yml'));
  const original = readProfileManifest('dsh-app', dir);
  let manifest = original;
  // 迁移：dsh-purge-community 现在是运行时内置。profile 里残留的 npm 依赖会让解析器
  // 优先用 profile 里的旧副本（不走内置这份），所以删掉这条依赖；bundle 仍由内置解析。
  if (purgeInstalled && manifest.dependencies && typeof manifest.dependencies === 'object'
      && !Array.isArray(manifest.dependencies) && Object.hasOwn(manifest.dependencies, PURGE)) {
    const { [PURGE]: _builtin, ...dependencies } = manifest.dependencies;
    manifest = { ...manifest, dependencies };
  }
  const dsh = manifest.dsh ?? {};
  const profile = dsh.profile ?? {};
  if (typeof dsh !== 'object' || Array.isArray(dsh) || typeof profile !== 'object' || Array.isArray(profile)) {
    throw new Error('dsh-app: web profile dsh and dsh.profile must be JSON objects');
  }
  const bundles = profile.bundles ?? [];
  if (!Array.isArray(bundles)) throw new Error('dsh-app: web profile bundles must be an array');
  const missing = wantedBundles.filter((name) => !bundles.includes(name));
  if (missing.length === 0 && manifest === original) return;
  const next = { ...manifest, dsh: { ...dsh, profile: { ...profile, bundles: [...bundles, ...missing] } } };
  const mode = (await stat(filename)).mode & 0o777;
  await writeFileAtomic(filename, JSON.stringify(next, null, 2) + '\n', { mode });
});
if (name === 'web') {
  const homePatch = join(dirname(dirname(dir)), 'cordis.patch.yml');
  if (existsSync(homePatch)) {
    await withFileLock(homePatch, () => migratePatchFile(homePatch));
  }
}
