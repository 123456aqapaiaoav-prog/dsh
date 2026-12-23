#!/usr/bin/env python3
"""Merge per-distro schema-1 runtime manifests into one install-time-selectable manifest.

Each variant is built by `DISTRO=<name> RUNTIME_OUT=... build-runtime.sh <abi>` and carries its own
single rootfs archive. The default variant keeps its top-level manifest keys and archive name; other
variants are copied beside it as `rootfs-<name>-<abi>.tar.<ext>` and listed under `variants`:

    {"variants": {"ubuntu": {"label": "Ubuntu 24.04.5", "rootfs": "rootfs-arm64-v8a.tar.xz", ...},
                  "kali":   {"label": "Kali 2025.2",   "rootfs": "rootfs-kali-arm64-v8a.tar.xz", ...}}}

The APK installer (RuntimeManifest.load) reads filesDir/runtime/distro and installs that variant's
archive. Schema-2 (layered) builds cannot be merged yet; they stay single-base.
"""
import argparse
import json
import os
import shutil
import sys


def read(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", required=True, help="runtime assets dir holding the merged manifest")
    ap.add_argument("--default", required=True, help="variant name kept as the top-level manifest")
    ap.add_argument("--variant", action="append", required=True, help="name=path/to/manifest.json")
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    manifests = {}
    for spec in args.variant:
        name, sep, path = spec.partition("=")
        if not sep or not name or not path:
            raise SystemExit("--variant needs name=path: " + spec)
        manifests[name] = (path, read(path))

    if args.default not in manifests:
        raise SystemExit("--default %s is not among the variants" % args.default)

    default_path, default_manifest = manifests[args.default]
    if default_manifest.get("schema", 1) != 1:
        raise SystemExit("variant merge needs schema-1 (single rootfs) manifests; "
                         "layered builds (RUNTIME_LAYERS=1) stay single-base")
    default_dir = os.path.dirname(os.path.abspath(default_path))

    variants = {}
    for name, (path, manifest) in manifests.items():
        if manifest.get("schema", 1) != 1:
            raise SystemExit("variant %s is schema %s, expected 1" % (name, manifest.get("schema", 1)))
        if manifest.get("abi") != default_manifest.get("abi"):
            raise SystemExit("variant %s is for another ABI (%s != %s)"
                             % (name, manifest.get("abi"), default_manifest.get("abi")))
        source_dir = os.path.dirname(os.path.abspath(path))
        if name == args.default:
            archive_name = manifest["rootfs"]
            source = os.path.join(default_dir, archive_name)
            target = os.path.join(args.out, archive_name)
        else:
            suffix = manifest["rootfs"].rsplit(".", 1)[-1]
            archive_name = "rootfs-%s-%s.tar.%s" % (name, manifest["abi"], suffix)
            source = os.path.join(source_dir, manifest["rootfs"])
            target = os.path.join(args.out, archive_name)
            if os.path.abspath(source) != os.path.abspath(target):
                shutil.copyfile(source, target)
        if os.path.abspath(source) == os.path.abspath(target) and not os.path.isfile(target):
            # The default variant's tree is copied by the caller before this script runs.
            raise SystemExit("missing variant archive %s" % target)
        variants[name] = {
            "label": manifest.get("distroLabel") or ("Kali" if name == "kali" else name.capitalize()),
            "distroVersion": manifest.get("distroVersion", manifest.get("ubuntuVersion", "")),
            "rootfs": archive_name,
            "rootfsBytes": manifest["rootfsBytes"],
            "rootfsSha256": manifest["rootfsSha256"],
            "uncompressedBytes": manifest["uncompressedBytes"],
        }

    merged = dict(default_manifest)
    merged["variants"] = variants
    with open(os.path.join(args.out, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(merged, fh, indent=2)
        fh.write("\n")
    print("merged variants: %s (default %s)" % (", ".join(variants), args.default), file=sys.stderr)


if __name__ == "__main__":
    main()
