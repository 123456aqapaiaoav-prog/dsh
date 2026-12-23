package io.github.ccch1mneyyy.dsh_app.runtime

import android.content.Context
import org.json.JSONObject
import java.io.File

data class RuntimeArchive(
    val asset: String,
    val bytes: Long,
    val sha256: String?,
    val uncompressedBytes: Long,
)

/** One Linux base offered for install (Ubuntu or Kali); its rootfs archive replaces the default. */
data class RuntimeVariant(
    val name: String,
    val label: String,
    val archive: RuntimeArchive,
)

/**
 * Describes the Linux runtime bundled in this APK flavor
 * (assets/runtime/manifest.json, written by runtime/build-runtime.sh).
 */
data class RuntimeManifest(
    val runtimeVersion: String,
    val abi: String,
    /** Legacy rootfs, or base followed by engine. Upgrades only need the final archive. */
    val archives: List<RuntimeArchive>,
    val dshVersion: String,
    val nodeVersion: String,
    /** proot argv template; placeholders are expanded by [LaunchSpec]. */
    val launchArgv: List<String>,
    val launchEnv: Map<String, String>,
    val raw: JSONObject,
    /** Linux base of [archives]: "ubuntu" (default) or "kali". */
    val distro: String = "ubuntu",
    /** Every base the APK ships, empty when it ships only the default one. */
    val variants: List<RuntimeVariant> = emptyList(),
) {
    fun archivesForInstall(hasRootfs: Boolean): List<RuntimeArchive> =
        if (hasRootfs) archives.takeLast(1) else archives

    companion object {
        const val ASSET_DIR = "runtime"

        /** `filesDir/runtime/distro` written by the install page before a first install. */
        fun selectedDistro(context: Context): String {
            return runCatching {
                File(context.filesDir, "runtime/distro").readText().trim().ifEmpty { "ubuntu" }
            }.getOrDefault("ubuntu")
        }

        fun load(context: Context): RuntimeManifest {
            val text = context.assets.open("$ASSET_DIR/manifest.json").bufferedReader().use { it.readText() }
            val base = fromJson(JSONObject(text))
            if (base.variants.isEmpty()) return base
            val wanted = selectedDistro(context)
            val chosen = base.variants.firstOrNull { it.name == wanted } ?: base.variants.first()
            // Schema 1: one archive per variant, so selecting a base is choosing that archive.
            return base.copy(archives = listOf(chosen.archive), distro = chosen.name)
        }

        internal fun fromJson(json: JSONObject): RuntimeManifest {
            val schema = try { if (json.has("schema")) json.getInt("schema") else 1 }
                catch (_: Exception) { throw RuntimeUpgradeBlocked("manifest") }
            if (schema == 1 && json.has("layers")) throw RuntimeUpgradeBlocked("manifest")
            val archives = when (schema) {
                1 -> listOf(RuntimeArchive(json.getString("rootfs"), json.optLong("rootfsBytes", -1L),
                    json.optString("rootfsSha256").ifEmpty { null }, json.optLong("uncompressedBytes", -1L)))
                2 -> try {
                    require(!json.has("rootfs") && !json.has("rootfsSha256") && !json.has("rootfsFormat"))
                    val abi = json.getString("abi")
                    require(abi in listOf("arm64-v8a", "x86_64"))
                    val layers = json.getJSONObject("layers")
                    listOf("base", "engine").map { name ->
                        val layer = layers.getJSONObject(name)
                        val digest = layer.getString("sha256")
                        val tarDigest = layer.getString("tarSha256")
                        RuntimeArchive(layer.getString("asset"), layer.getLong("bytes"),
                            digest, layer.getLong("uncompressedBytes")).also {
                            require(it.bytes > 0 && it.uncompressedBytes >= 0 &&
                                layer.getLong("tarBytes") >= 0 &&
                                it.asset in listOf("$name-$abi.tar.xz", "$name-$abi.tar.gz") &&
                                listOf(digest, tarDigest).all { hash -> hash.matches(Regex("[0-9a-f]{64}")) })
                        }
                    }
                } catch (_: Exception) {
                    throw RuntimeUpgradeBlocked("manifest")
                }
                else -> throw RuntimeUpgradeBlocked("manifest")
            }
            val launch = json.optJSONObject("launch") ?: JSONObject()
            val argvJson = launch.optJSONArray("argv")
            val argv = if (argvJson != null) List(argvJson.length()) { argvJson.getString(it) } else emptyList()
            val envJson = launch.optJSONObject("env") ?: JSONObject()
            val env = envJson.keys().asSequence().associateWith { envJson.getString(it) }
            val variantList = if (schema == 1) parseVariants(json) else emptyList()
            return RuntimeManifest(
                runtimeVersion = json.getString("runtimeVersion"),
                abi = json.optString("abi"),
                archives = archives,
                dshVersion = json.optString("dshVersion"),
                nodeVersion = json.optString("nodeVersion"),
                launchArgv = argv,
                launchEnv = env,
                raw = json,
                distro = json.optString("distro").ifEmpty { "ubuntu" },
                variants = variantList,
            )
        }

        private fun parseVariants(json: JSONObject): List<RuntimeVariant> {
            val variants = json.optJSONObject("variants") ?: return emptyList()
            val out = ArrayList<RuntimeVariant>()
            for (name in variants.keys()) {
                val item = variants.optJSONObject(name) ?: continue
                val asset = item.optString("rootfs")
                if (asset.isEmpty() || asset.contains('/')) continue
                val bytes = item.optLong("rootfsBytes", -1L)
                val size = item.optLong("uncompressedBytes", -1L)
                if (bytes <= 0 || size < 0) continue
                out.add(RuntimeVariant(name, item.optString("label").ifEmpty { name },
                    RuntimeArchive(asset, bytes, item.optString("rootfsSha256").ifEmpty { null }, size)))
            }
            return out
        }
    }
}
