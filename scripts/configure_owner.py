#!/usr/bin/env python3
"""Substitute the public-repository placeholders in one pass.

Placeholders in this repository:
  <owner>       GitHub user or organisation that will own the public repository
  <repo>        repository name (default: toilet-nav)
  <data_tag>    git tag of the published data for the jsDelivr mirror (e.g. data-2026.12.27.2)
  com.example.toiletnav   Even Hub package id placeholder (--package-id)

Examples:
  python3 scripts/configure_owner.py --owner my-github-name --dry-run
  python3 scripts/configure_owner.py --owner my-github-name --repo toilet-nav \\
      --package-id com.myname.toiletnav --data-tag data-2026.12.27.2
  python3 scripts/configure_owner.py --check          # 0 placeholders must remain

--dry-run validates the arguments, lists per-token counts per file and prints what would
change without writing anything. Exit code 0 = ok, 1 = invalid arguments or leftovers.
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

OWNER_RX = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$")
REPO_RX = re.compile(r"^[A-Za-z0-9._-]{1,100}$")
TAG_RX = re.compile(r"^[A-Za-z0-9._-]{1,100}$")
PKG_RX = re.compile(r"^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$")

SKIP_DIRS = {".git", "node_modules", "dist", "build", "__pycache__", ".venv", "venv",
             "site/odbl", "site/public-seoul", "site/roads"}
BINARY_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".gz", ".zip", ".ehpk", ".pdf",
              ".woff", ".woff2", ".ttf"}
PLACEHOLDER_RX = re.compile(r"<owner>|<repo>|<data_tag>|<package_id>|&lt;owner&gt;|&lt;repo&gt;|&lt;data_tag&gt;|com\.example\.toiletnav")


def candidate_files(root: Path) -> list[Path]:
    out = []
    for p in sorted(root.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(root)
        rel_s = rel.as_posix()
        if any(part in SKIP_DIRS for part in rel.parts):
            continue
        if rel_s.startswith("site/odbl") or rel_s.startswith("site/public-seoul") or rel_s.startswith("site/roads"):
            continue
        if p.suffix.lower() in BINARY_EXT or p.name == "package-lock.json" or p.name == "configure_owner.py":
            continue
        out.append(p)
    return out


def validate(args) -> list[str]:
    errs = []
    if not OWNER_RX.match(args.owner):
        errs.append(f"--owner is not a valid GitHub user/org name: {args.owner!r}")
    if not REPO_RX.match(args.repo):
        errs.append(f"--repo is not a valid repository name: {args.repo!r}")
    if not TAG_RX.match(args.data_tag):
        errs.append(f"--data-tag is not valid: {args.data_tag!r}")
    if not PKG_RX.match(args.package_id):
        errs.append(f"--package-id must look like com.example.app (lowercase, 2+ segments): {args.package_id!r}")
    if args.package_id.startswith("com.example.") and not args.allow_example_package_id:
        errs.append("--package-id still uses the reserved com.example.* placeholder; pick a real package id "
                    "(or pass --allow-example-package-id for a local test build)")
    if args.owner.lower() in {"example", "owner", "<owner>"}:
        errs.append("--owner must be the real GitHub owner")
    return errs


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Substitute <owner>, <repo>, <data_tag> and the package id.")
    ap.add_argument("--owner", help="GitHub user or organisation (required)")
    ap.add_argument("--repo", default="toilet-nav")
    ap.add_argument("--package-id", default="com.example.toiletnav")
    ap.add_argument("--data-tag", default="data-2026.12.27.2",
                    help="jsDelivr data tag (default: data-2026.12.27.2, the bundled data version)")
    ap.add_argument("--allow-example-package-id", action="store_true")
    ap.add_argument("--dry-run", action="store_true", help="report without writing")
    ap.add_argument("--check", action="store_true", help="only check that no placeholder remains")
    ap.add_argument("--root", default=str(ROOT))
    args = ap.parse_args(argv)
    root = Path(args.root).resolve()

    files = candidate_files(root)

    if args.check:
        left = []
        for p in files:
            try:
                text = p.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                continue
            for m in PLACEHOLDER_RX.finditer(text):
                left.append({"file": p.relative_to(root).as_posix(), "token": m.group(0)})
        total = len(left)
        print(f"[configure_owner] check: remaining placeholders = {total}")
        for item in left[:40]:
            print(f"  {item['file']}: {item['token']}")
        return 0 if total == 0 else 1

    if not args.owner:
        ap.error("--owner is required (or use --check)")

    errs = validate(args)
    if errs:
        for e in errs:
            print(f"[configure_owner] ERROR: {e}", file=sys.stderr)
        return 1

    replacements = [
        ("<owner>", args.owner),
        ("<repo>", args.repo),
        ("<data_tag>", args.data_tag),
        ("<package_id>", args.package_id),
        ("&lt;owner&gt;", args.owner),
        ("&lt;repo&gt;", args.repo),
        ("&lt;data_tag&gt;", args.data_tag),
        ("com.example.toiletnav", args.package_id),
        # DNS hostnames are lowercase: GitHub owner "Cheumbu" -> https://cheumbu.github.io
        (f"{args.owner}.github.io", f"{args.owner.lower()}.github.io"),
    ]

    counts = {k: 0 for k, _ in replacements}
    changed_files = []
    leftover = []
    errors = []
    for p in files:
        try:
            text = p.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            errors.append(f"non-utf8: {p.relative_to(root)}")
            continue
        new = text
        file_counts = {}
        for key, val in replacements:
            n = new.count(key)
            if n:
                file_counts[key] = n
                counts[key] += n
                new = new.replace(key, val)
        if new != text:
            changed_files.append({"file": p.relative_to(root).as_posix(), "counts": file_counts})
            if not args.dry_run:
                p.write_text(new, encoding="utf-8")
        final_values = {args.owner, args.repo, args.data_tag, args.package_id}
        for m in PLACEHOLDER_RX.finditer(new):
            # a token that equals its final replacement value is not a leftover
            # (e.g. --package-id com.example.toiletnav with --allow-example-package-id)
            if m.group(0) in final_values:
                continue
            leftover.append({"file": p.relative_to(root).as_posix(), "token": m.group(0)})

    print(f"[configure_owner] {'DRY-RUN (no files written)' if args.dry_run else 'APPLIED'}")
    print(f"  owner={args.owner} repo={args.repo} package_id={args.package_id} data_tag={args.data_tag}")
    print("  replacements:")
    for key, _ in replacements:
        print(f"    {key:<26} {counts[key]}")
    print(f"  files changed: {len(changed_files)}")
    for f in changed_files:
        print(f"    {f['file']}: " + ", ".join(f"{k}×{v}" for k, v in f["counts"].items()))
    for e in errors:
        print("  " + e)
    print(f"  remaining placeholders: {len(leftover)}")
    for item in leftover[:20]:
        print(f"    {item['file']}: {item['token']}")
    if args.dry_run:
        print("  (dry-run) re-run without --dry-run to write the changes")
    return 0 if (not leftover and not errors) else 1


if __name__ == "__main__":
    raise SystemExit(main())
