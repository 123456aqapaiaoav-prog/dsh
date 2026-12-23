package io.github.ccch1mneyyy.dsh_app.runtime

import android.content.Context
import java.io.File

/**
 * 「设置 · 安装 Linux 软件包」的五套工具包，在 App 的 proot rootfs 里用 apt 安装。
 *
 * 每套给 Ubuntu / Kali 两份包名：rootfs 的 /etc/os-release 若是 Kali 就用 kali 清单
 * （kali-tools-* 元包），否则用 Ubuntu 清单。清单里缺包的条目会被 apt-cache 过滤掉，
 * 不因为一个包名不存在就把整套安装打回。
 *
 * 复用 manifest.launch.argv 的 proot 前缀（rootfs、bind、env -i 全都在里面），
 * 只把末尾那条 `dsh web` 命令换成 apt 脚本。
 */
object LinuxPackages {
    data class PackageSet(
        val id: String,
        val label: String,
        val detail: String,
        val ubuntu: List<String>,
        val kali: List<String>,
    )

    private val SETS = listOf(
        PackageSet(
            id = "pentest",
            label = "渗透全套工具",
            detail = "信息收集、Web、密码、网络、提权：nmap/sqlmap/hydra/hashcat 等",
            ubuntu = listOf(
                "nmap", "masscan", "sqlmap", "nikto", "whatweb", "dirb", "gobuster", "ffuf", "wfuzz",
                "hydra", "john", "hashcat", "dnsutils", "whois", "dnsrecon", "enum4linux", "smbclient",
                "netcat-openbsd", "proxychains4", "tcpdump", "sslscan", "amass",
            ),
            kali = listOf(
                "kali-tools-top10", "kali-tools-information-gathering", "kali-tools-web",
                "kali-tools-post-exploitation",
            ),
        ),
        PackageSet(
            id = "testing",
            label = "测试全套工具",
            detail = "漏洞评估、Web 测试、抓包与扫描：nikto/sqlmap/sslscan/tshark 等",
            ubuntu = listOf(
                "nmap", "nikto", "sqlmap", "whatweb", "sslscan", "ldap-utils", "enum4linux",
                "smbclient", "wpscan", "dnsrecon", "dnsutils", "tcpdump", "tshark", "curl", "git",
                "python3-pip",
            ),
            kali = listOf("kali-tools-vulnerability", "kali-tools-web", "kali-tools-database"),
        ),
        PackageSet(
            id = "exploit",
            label = "漏洞与利用全套工具",
            detail = "exploitdb、调试器、逆向与利用脚本：gdb/radare2/checksec 等",
            ubuntu = listOf(
                "exploitdb", "gdb", "radare2", "python3-ropgadget", "checksec", "binutils", "ltrace",
                "strace", "patchelf", "python3-pip", "python3-venv",
            ),
            kali = listOf("kali-tools-vulnerability", "kali-tools-exploitation", "kali-tools-reverse-engineering"),
        ),
        PackageSet(
            id = "attack",
            label = "攻击全套工具",
            detail = "嗅探、中间人、无线与后利用：aircrack-ng/ettercap/bettercap 等",
            ubuntu = listOf(
                "aircrack-ng", "wireshark-common", "tshark", "ettercap-text-only", "macchanger",
                "bettercap", "mitmproxy", "proxychains4", "socat", "hping3", "netcat-openbsd", "kismet",
            ),
            kali = listOf(
                "kali-tools-sniffing-spoofing", "kali-tools-wireless", "kali-tools-post-exploitation",
                "kali-tools-social-engineering",
            ),
        ),
        PackageSet(
            id = "crack",
            label = "破解全套工具",
            detail = "口令破解、字典与逆向：hashcat/john/hydra/crunch 等",
            ubuntu = listOf(
                "hashcat", "john", "hydra", "medusa", "crunch", "cewl", "fcrackzip", "pdfcrack",
                "rarcrack", "wordlists", "seclists", "binutils", "radare2", "gdb",
            ),
            kali = listOf("kali-tools-passwords", "kali-tools-reverse-engineering", "kali-tools-forensics"),
        ),
    )

    fun sets(): List<Map<String, Any?>> = SETS.map {
        mapOf("id" to it.id, "label" to it.label, "detail" to it.detail)
    }

    private fun isKali(rootfs: File): Boolean = runCatching {
        val text = File(rootfs, "etc/os-release").readText()
        text.lineSequence().any { it.trim() == "ID=kali" }
    }.getOrDefault(false)

    private fun scriptFor(packages: List<String>): String {
        val words = packages.joinToString(" ")
        return "export DEBIAN_FRONTEND=noninteractive; " +
            "echo '[dsh-go] apt-get update'; " +
            "apt-get update -qq || echo '[dsh-go] update failed (continuing)'; " +
            "P='$words'; ok=''; miss=''; " +
            "for p in \$P; do if apt-cache show \"\$p\" >/dev/null 2>&1; then ok=\"\$ok \$p\"; else miss=\"\$miss \$p\"; fi; done; " +
            "echo \"[dsh-go] install:\$ok\"; [ -n \"\$miss\" ] && echo \"[dsh-go] not available:\$miss\"; " +
            "[ -z \"\$ok\" ] && { echo '[dsh-go] no installable packages'; exit 3; }; " +
            "apt-get install -y --no-install-recommends \$ok"
    }

    /**
     * Rebuild the proot invocation from the manifest: everything up to the trailing
     * `/bin/sh -c`, with placeholders expanded and the launches' extra env marker dropped.
     */
    private fun argvFor(context: Context, manifest: RuntimeManifest, rootfs: File, script: String): List<String> {
        val base = manifest.launchArgv
        var shellAt = -1
        for (i in 0 until base.size - 2) {
            if (base[i] == "/bin/sh" && base[i + 1] == "-c") shellAt = i
        }
        check(shellAt > 0) { "runtime manifest has no /bin/sh -c launch command" }
        val tmp = File(context.cacheDir, "proot-tmp").apply { mkdirs() }
        val vars = mapOf(
            "{NATIVE_LIB_DIR}" to context.applicationInfo.nativeLibraryDir,
            "{ROOTFS}" to rootfs.canonicalPath,
            "{TMP}" to tmp.absolutePath,
            "{PORT}" to "0",
        )
        fun expand(s: String) = vars.entries.fold(s) { acc, (k, v) -> acc.replace(k, v) }
        val head = base.subList(0, shellAt + 2)
            .filterNot { it == "{GUEST_ENV}" }
            .map { expand(it) }
        return head + script
    }

    /**
     * Run apt for [setId] inside [rootfs]. Returns `{ok, output, packages}` and never throws:
     * a failed apt is a result the page can show, not a crashed channel call.
     */
    fun install(context: Context, manifest: RuntimeManifest, rootfs: File, setId: String): Map<String, Any?> {
        val set = SETS.firstOrNull { it.id == setId }
            ?: return mapOf("ok" to false, "output" to "unknown package set $setId", "packages" to emptyList<String>())
        val packages = if (isKali(rootfs)) set.kali else set.ubuntu
        val lines = ArrayList<String>()
        var exit = -1
        return try {
            val argv = argvFor(context, manifest, rootfs, scriptFor(packages))
            val tmp = File(context.cacheDir, "proot-tmp").apply { mkdirs() }
            val builder = ProcessBuilder(argv).directory(context.filesDir).redirectErrorStream(true)
            val env = builder.environment()
            env.clear()
            env["PATH"] = "/system/bin:/system/xbin"
            env["HOME"] = context.filesDir.absolutePath
            env["TMPDIR"] = tmp.absolutePath
            env["ANDROID_ROOT"] = System.getenv("ANDROID_ROOT") ?: "/system"
            env["ANDROID_DATA"] = System.getenv("ANDROID_DATA") ?: "/data"
            val vars = mapOf(
                "{NATIVE_LIB_DIR}" to context.applicationInfo.nativeLibraryDir,
                "{ROOTFS}" to rootfs.canonicalPath,
                "{TMP}" to tmp.absolutePath,
                "{PORT}" to "0",
            )
            fun expand(s: String) = vars.entries.fold(s) { acc, (k, v) -> acc.replace(k, v) }
            manifest.launchEnv.forEach { (k, v) -> env[k] = expand(v) }
            val process = builder.start()
            process.outputStream.close()
            process.inputStream.bufferedReader().use { reader ->
                while (true) {
                    val line = reader.readLine() ?: break
                    synchronized(lines) {
                        lines.add(line)
                        if (lines.size > 400) lines.removeAt(0)
                    }
                }
            }
            exit = process.waitFor()
            mapOf(
                "ok" to (exit == 0),
                "output" to lines.takeLast(60).joinToString("\n"),
                "packages" to packages,
            )
        } catch (e: Throwable) {
            mapOf(
                "ok" to false,
                "output" to ((e.message ?: e.javaClass.simpleName) + (if (lines.isEmpty()) "" else "\n" + lines.takeLast(20).joinToString("\n"))),
                "packages" to packages,
            )
        }
    }
}
