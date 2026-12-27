#!/usr/bin/env python3
"""Public-repo audit — fails if secret, personal, or internal material is present.

Scans every tracked text file (and every text/JSON pack under site/ after gunzip) for:
  * secrets:  GitHub tokens, API keys, private-key blocks, Bearer tokens, serviceKey=
  * personal: local absolute paths (work-space roots, home folders), e-mail addresses, phone numbers
  * optional extra patterns from a local (never committed) file, e.g. private names/handles

Also checks the file list: raw/normalized/merged working data and real .env files must
never be committed; no single file may exceed GitHub's 100 MB hard limit.

Usage:
  python3 scripts/audit_public_repo.py [--root .] [--extra-patterns /path/to/private-patterns.txt]
Exit code 0 = clean, 1 = at least one hit.
"""
from __future__ import annotations

import argparse
import gzip
import json
import re
import subprocess
from pathlib import Path

# Patterns are written so the scanner's own source does not match them.
SECRET_PATTERNS = [
    ("github_token", re.compile(r"\b" + "gh" + r"[pousr]_[A-Za-z0-9]{20,}")),
    ("github_pat", re.compile(r"\b" + "github" + r"_pat_[A-Za-z0-9_]{20,}")),
    ("api_key_sk", re.compile(r"\b" + "s" + r"k-[A-Za-z0-9]{20,}")),
    ("aws_key", re.compile(r"\b" + "AK" + r"IA[0-9A-Z]{16}\b")),
    ("private_key", re.compile("-----BEGIN " + r"[A-Z ]*PRIVATE KEY-----")),
    ("bearer", re.compile(r"Authorization\s*:\s*" + "Bea" + r"rer\s+[A-Za-z0-9._-]{12,}")),
    ("service_key", re.compile(r"service" + r"Key=[A-Za-z0-9%+/=]{10,}")),
]

PERSONAL_PATTERNS = [
    ("local_path_workspace", re.compile(r"/work" + r"space\b")),
    ("local_path_home", re.compile(r"/Us" + r"ers/[A-Za-z0-9._-]+/")),
    ("email", re.compile(r"[A-Za-z0-9._%+-]" + r"+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")),
    ("phone_kr", re.compile(r"\b0[0-9]{1,2}-[0-9]{3,4}-[0-9]{4}\b")),
]

BINARY_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".woff", ".woff2", ".ttf",
              ".zip", ".xlsx", ".shp", ".dbf", ".ehpk", ".pdf"}
SKIP_DIRS = {".git", "node_modules", "dist", "build", "__pycache__", ".venv", "venv"}
BANNED_PREFIXES = ("data/raw/", "data/normalized/", "data/merged/", "data/layers/", ".work/")
MAX_BYTES = 100 * 1024 * 1024


def iter_files(root: Path) -> list[str]:
    """Tracked files inside a git work tree; otherwise every non-skipped file on disk."""
    try:
        out = subprocess.run(["git", "-C", str(root), "ls-files", "-z"], check=True,
                             capture_output=True).stdout.decode("utf-8")
        files = [f for f in out.split("\0") if f]
        if files:
            return sorted(files)
    except Exception:  # noqa: BLE001
        pass
    found = []
    for p in sorted(root.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(root)
        if any(part in SKIP_DIRS for part in rel.parts):
            continue
        found.append(str(rel))
    return found


def load_extra(path: str | None) -> list[tuple[str, re.Pattern]]:
    """Optional private patterns: one per line, either `name=regex` or a literal string."""
    out = []
    if not path:
        return out
    for i, line in enumerate(Path(path).read_text(encoding="utf-8").splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" in line and not line.startswith("="):
            name, rx = line.split("=", 1)
            out.append((f"extra:{name}", re.compile(rx)))
        else:
            out.append((f"extra_literal_{i}", re.compile(re.escape(line))))
    return out


def scan_text(text: str, where: str, hits: list[dict], extra: list[tuple[str, re.Pattern]]) -> None:
    for name, rx in SECRET_PATTERNS + PERSONAL_PATTERNS + extra:
        m = rx.search(text)
        if m:
            hits.append({"file": where, "rule": name, "match": m.group(0)[:80]})


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=str(Path(__file__).resolve().parents[1]))
    ap.add_argument("--extra-patterns", default=None)
    args = ap.parse_args(argv)
    root = Path(args.root).resolve()
    extra = load_extra(args.extra_patterns)

    files = iter_files(root)
    hits: list[dict] = []
    text_files = 0
    gz_files = 0
    total_bytes = 0
    for rel in files:
        p = root / rel
        if not p.is_file():
            continue
        size = p.stat().st_size
        total_bytes += size
        if size > MAX_BYTES:
            hits.append({"file": rel, "rule": "file_too_large", "match": str(size)})
        if rel.startswith(BANNED_PREFIXES) or (p.name == ".env" and "/" not in rel):
            hits.append({"file": rel, "rule": "banned_path", "match": rel})
        if p.suffix == ".gz":
            gz_files += 1
            try:
                blob = gzip.decompress(p.read_bytes()).decode("utf-8", errors="replace")
            except Exception as exc:  # noqa: BLE001
                hits.append({"file": rel, "rule": "bad_gzip", "match": str(exc)[:80]})
                continue
            if rel.startswith("site/"):
                scan_text(blob, rel, hits, extra)
            continue
        if p.suffix.lower() in BINARY_EXT:
            continue
        try:
            text = p.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        text_files += 1
        scan_text(text, rel, hits, extra)

    uniq, seen = [], set()
    for h in hits:
        k = (h["file"], h["rule"], h["match"])
        if k not in seen:
            seen.add(k)
            uniq.append(h)
    result = {"ok": not uniq, "files": len(files), "text_files": text_files, "gz_files_scanned": gz_files,
              "total_bytes": total_bytes, "hits": len(uniq), "details": uniq[:60]}
    print(json.dumps(result, ensure_ascii=False, indent=1))
    return 0 if not uniq else 1


if __name__ == "__main__":
    raise SystemExit(main())
