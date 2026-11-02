#!/usr/bin/env python3
# Vendored, pinned copy of the resync-story skill's check_tree.py (its VERSION below), so the Actions run the
# same purpose-tree check as a laptop. Refresh: copy ~/.agents/skills/resync-story/check_tree.py over the lines below these two.
"""Check that a project's tree, README story, purpose lines and paths agree.

Stdlib only, read-only. Part of the resync-story skill (Purpose Tree convention).

  check_tree.py [check] ROOT [--json] [--strict] [--limit N]
  check_tree.py outline ROOT            print the README "How it works" outline the tree implies
  check_tree.py friction ROOT --map MAP.json [--json]
                                        list every file that references a path MAP would move

Exit codes: 0 clean (warnings allowed unless --strict), 1 findings that fail, 2 usage error.
"""

from __future__ import annotations

VERSION = "2026-10-19.10"

import argparse
import difflib
import fnmatch
import glob
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass, field, asdict
from pathlib import PurePosixPath
from urllib.parse import unquote

# ---------------------------------------------------------------------------
# Vocabulary

# Universal terms that survive as whole names (Purpose Tree "lingua franca").
LINGUA_FRANCA = {
    "frontend", "backend", "api", "cli", "docs", "tests", "test", "e2e",
    "config", "deploy", "readme", "license", "changelog",
}
# Jargon nouns that say nothing about purpose: warn when a whole name is one of these.
BANNED = {
    "src", "source", "sources", "lib", "libs", "client", "clients", "server", "servers",
    "core", "common", "shared", "util", "utils", "utilities", "helper", "helpers",
    "misc", "manager", "managers", "service", "services", "handler", "handlers",
    "internal", "pkg", "impl", "base", "stuff", "other", "modules", "components",
    "models", "assets", "etc", "general", "generic",
}
# Vague but common: reported as info only.
VAGUE = {"app", "data", "scripts", "tools", "static", "templates", "infra", "dev", "debug", "bin", "out", "jobs"}
# Framework and language words: they say which tool, not which goal (Screaming Architecture).
TOOL_WORDS = {
    "react", "vue", "svelte", "angular", "next", "nuxt", "django", "flask", "fastapi", "express",
    "node", "py", "python", "ts", "js", "typescript", "javascript", "go", "rust", "swift", "kotlin",
    "docker", "k8s", "kubernetes", "redux", "leaflet", "maplibre", "vite", "webpack", "spring",
}
# Containers a story passes through on its way to the root README: runtime roots, not story steps.
RUNTIME_ROOTS = {
    "frontend", "backend", "api", "cli", "src", "app", "lib", "server", "client", "web", "mobile",
    "ios", "android", "worker", "workers", "packages", "apps", "services",
}
# Verbs that name an activity without saying what it achieves: the verb form of "utils".
VAGUE_VERBS = {"handle", "process", "manage", "do", "perform", "execute", "run", "deal", "misc", "general", "stuff"}
CODE_EXT = (".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".go", ".rs", ".swift", ".java", ".kt", ".rb", ".sh", ".vue", ".svelte")
# Directory names never looked into.
IGNORE_DIRS = {
    ".git", "node_modules", ".venv", "venv", "env", "__pycache__", "dist", "build", ".next",
    ".cache", "coverage", "target", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".idea",
    ".vscode", "DerivedData", ".turbo", ".parcel-cache", ".svelte-kit", "site-packages",
    ".tox", ".eggs", ".ipynb_checkpoints", ".build", ".swiftpm", "Pods", "xcuserdata", ".python-names",
}
ARTICLES = {"the", "a", "an"}
# v1.1: code files a person or machine runs, imports or loads carry NN-verb-object names.
FILE_CODE_EXT = CODE_EXT + (".mts", ".cts", ".css", ".scss", ".bash", ".zsh", ".html", ".htm")
# Names a tool hard-codes; they keep their names inside step folders too (v1.1 rule 4).
PINNED_FILE_RES = [re.compile(x) for x in (
    r"^package(-lock)?\.json$", r"^tsconfig(\.[\w-]+)?\.json$", r"^(vite|vitest|playwright|eslint|postcss|tailwind|jest)\.config\.[cm]?[jt]s$",
    r"^pyproject\.toml$", r"^conftest\.py$", r"^__init__\.py$", r"^__main__\.py$", r"^setup\.py$", r"^manage\.py$",
    r"^requirements.*\.(txt|in)$", r"^\.env", r"^\.gitignore$", r"^manifest\.json$", r"^Dockerfile", r"^Makefile$",
    r"\.d\.ts$", r"^Package\.swift$", r"^index\.html?$",
)]
TEST_MARKERS = ("test", "spec")
# File stems pinned by tools or language conventions; never flagged.
PINNED_STEMS = {
    "index", "main", "__init__", "__main__", "conftest", "setup", "manage", "readme",
    "license", "makefile", "dockerfile", "package", "package-lock", "pyproject",
    "requirements", "tsconfig", "vite.config", "vitest.config", "manifest",
}
# Directory names pinned when a marker file sits in their parent.
CONTEXT_PINNED = [
    ("Cargo.toml", {"src", "benches", "examples", "tests", "target", "bin"}),
    ("Package.swift", {"Sources", "Tests"}),
    ("pom.xml", {"src", "main", "java", "resources"}),
    ("build.gradle", {"src", "main", "java", "resources"}),
    ("build.gradle.kts", {"src", "main", "java", "resources"}),
    ("manage.py", {"migrations", "templates", "static"}),
    ("alembic.ini", {"alembic", "versions"}),
    ("next.config.js", {"app", "pages", "public"}),
    ("next.config.mjs", {"app", "pages", "public"}),
    ("next.config.ts", {"app", "pages", "public"}),
    ("vite.config.ts", {"public"}),
    ("vite.config.js", {"public"}),
    ("vite.config.mjs", {"public"}),
    ("angular.json", {"src", "app"}),
    ("svelte.config.js", {"src", "routes", "lib", "static"}),
    ("manifest.json", {"_locales"}),
    ("airflow.cfg", {"dags", "plugins"}),
]
# Pinned anywhere: their names are fixed by tools, frameworks or platforms.
PINNED_DIRS_ANYWHERE = {"migrations", "_locales", "Preview Content", "dags", "routes", "__tests__", "__mocks__"}
PINNED_DIR_SUFFIXES = (".xcodeproj", ".xcassets", ".xcworkspace", ".lproj", ".appiconset", ".imageset", ".framework", ".bundle", ".egg-info", ".dist-info")

STORY_RE = re.compile(r"^(\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)(\.[A-Za-z0-9.]+)?$")
BAD_NUMBER_RE = re.compile(r"^\d-[a-z]")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
NUM_HEADING_RE = re.compile(r"^\s*(\d{2})(?![\d])\s*[.\-·:)\]]*\s*(.*)$")
JS_EXT = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte")
JS_RESOLVE_EXT = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".json", ".vue", ".svelte", ".d.ts")
JS_IMPORT_RES = [
    re.compile(r"""\bfrom\s+['"]([^'"\n]+)['"]"""),
    re.compile(r"""^\s*import\s+['"]([^'"\n]+)['"]""", re.M),
    re.compile(r"""\brequire\(\s*['"]([^'"\n]+)['"]\s*\)"""),
    re.compile(r"""\bimport\(\s*['"]([^'"\n]+)['"]\s*\)"""),
    re.compile(r"""^\s*export\s+[^;\n]*?\bfrom\s+['"]([^'"\n]+)['"]""", re.M),
    re.compile(r"""\brequire\.resolve\(\s*['"]([^'"\n]+)['"]"""),
    re.compile(r"""\bnew\s+URL\(\s*['"](\.{1,2}/[^'"\n]+)['"]\s*,\s*import\.meta\.url"""),
]
HTML_REF_RE = re.compile(r"""\b(?:src|href)\s*=\s*["']([^"'#?]+)[^"']*["']""", re.I)
PY_FROM_RE = re.compile(r"^\s*from\s+(\.*)([\w.]*)\s+import\s+", re.M)
PY_IMPORT_RE = re.compile(r"^\s*import\s+([\w.]+(?:\s*,\s*[\w.]+)*)", re.M)
MD_LINK_RE = re.compile(r"!?\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)")
TEXT_EXT = {
    ".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".md", ".yml", ".yaml", ".toml",
    ".cfg", ".ini", ".sh", ".bash", ".zsh", ".txt", ".html", ".css", ".scss", ".vue", ".svelte",
    ".sql", ".swift", ".go", ".rs", ".java", ".kt", ".plist", ".xml", ".env", ".in", ".conf", ".mts", ".cts",
}
TEXT_NAMES = {"Dockerfile", "Makefile", "Procfile", "Justfile", ".gitignore", ".dockerignore", ".env.example"}
MAX_TEXT_BYTES = 600_000


@dataclass
class Finding:
    kind: str
    severity: str  # error | warn | info
    path: str
    message: str
    line: int | None = None
    fix: str | None = None


@dataclass
class Tree:
    root: str
    files: list[str]
    dirs: set[str]
    config: dict = field(default_factory=dict)

    def exists(self, rel: str) -> bool:
        rel = norm(rel)
        return rel == "" or rel in self.fileset or rel in self.dirs or os.path.exists(os.path.join(self.root, rel))

    @property
    def fileset(self) -> set[str]:
        if not hasattr(self, "_fs"):
            self._fs = set(self.files)
        return self._fs


def norm(rel: str) -> str:
    p = os.path.normpath(rel).replace(os.sep, "/")
    return "" if p == "." else p


# ---------------------------------------------------------------------------
# Loading the tree


def load_config(root: str) -> dict:
    p = os.path.join(root, ".purpose-tree.json")
    if os.path.isfile(p):
        try:
            with open(p, encoding="utf-8") as fh:
                data = json.load(fh)
            if isinstance(data, dict):
                return data
            print("warning: ignoring .purpose-tree.json: it must be a JSON object", file=sys.stderr)
        except (OSError, ValueError) as e:
            print(f"warning: ignoring unreadable .purpose-tree.json: {e}", file=sys.stderr)
    return {}


def list_files(root: str) -> list[str]:
    """Tracked plus untracked-but-not-ignored files when ROOT is in git; otherwise a filtered walk."""
    try:
        out = subprocess.run(
            ["git", "-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "."],
            capture_output=True, check=True,
        )
        files = [f for f in out.stdout.decode("utf-8", "replace").split("\0") if f]
        # git paths are relative to cwd = root because of -C root and pathspec "."
        files = [f for f in files if not any(part in IGNORE_DIRS for part in f.split("/")[:-1])]
        files = [f for f in files if os.path.lexists(os.path.join(root, f))]
        if files or os.path.isdir(os.path.join(root, ".git")):
            return sorted(set(files))
    except (subprocess.CalledProcessError, FileNotFoundError):
        pass
    found = []
    for dp, dns, fns in os.walk(root):
        dns[:] = [d for d in dns if d not in IGNORE_DIRS]
        rel = norm(os.path.relpath(dp, root))
        for fn in fns:
            found.append(f"{rel}/{fn}" if rel else fn)
    return sorted(found)


def load_tree(root: str) -> Tree:
    root = os.path.abspath(root)
    files = list_files(root)
    cfg = load_config(root)
    ignore = cfg.get("ignore", [])
    if ignore:
        files = [f for f in files if not any(fnmatch.fnmatch(f, g) or f.startswith(g.rstrip("/") + "/") for g in ignore)]
    dirs: set[str] = set()
    for f in files:
        parts = f.split("/")[:-1]
        for i in range(1, len(parts) + 1):
            dirs.add("/".join(parts[:i]))
    return Tree(root=root, files=files, dirs=dirs, config=cfg)


def read_text(tree: Tree, rel: str) -> str | None:
    p = os.path.join(tree.root, rel)
    try:
        if not os.path.isfile(p) or os.path.getsize(p) > MAX_TEXT_BYTES:  # FIFOs, sockets, dangling links
            return None
        with open(p, encoding="utf-8", errors="replace") as fh:
            return fh.read()
    except OSError:
        return None


def is_text(rel: str) -> bool:
    name = rel.rsplit("/", 1)[-1]
    if name in TEXT_NAMES or name.startswith("Dockerfile") or name.startswith("docker-compose"):
        return True
    return os.path.splitext(name)[1].lower() in TEXT_EXT


# ---------------------------------------------------------------------------
# Naming


def children(tree: Tree, d: str) -> tuple[list[str], list[str]]:
    """Immediate child dirs and files of d (repo-relative, '' is root)."""
    prefix = f"{d}/" if d else ""
    cdirs = sorted(x for x in tree.dirs if x.startswith(prefix) and "/" not in x[len(prefix):])
    cfiles = sorted(x for x in tree.files if x.startswith(prefix) and "/" not in x[len(prefix):])
    return cdirs, cfiles


def is_hidden(rel: str) -> bool:
    return any(p.startswith(".") for p in rel.split("/") if p)


def pinned(tree: Tree, rel: str) -> bool:
    name = rel.rsplit("/", 1)[-1]
    parent = rel.rsplit("/", 1)[0] if "/" in rel else ""
    if name in PINNED_DIRS_ANYWHERE or name.endswith(PINNED_DIR_SUFFIXES):
        return True
    if any(p.endswith(PINNED_DIR_SUFFIXES) for p in rel.split("/")[:-1]):
        return True  # inside an Xcode bundle or similar
    for marker, names in CONTEXT_PINNED:
        if name in names and tree.exists(f"{parent}/{marker}" if parent else marker):
            return True
    # Multi-page Vite app: src/ keeps code apart from the folders that are URLs (lobby/index.html).
    if name == "src" and any(tree.exists(f"{parent}/vite.config.{e}" if parent else f"vite.config.{e}") for e in ("ts", "js", "mjs")):
        pre = f"{parent}/" if parent else ""
        if any(f.startswith(pre) and f.endswith(".html") and "/" in f[len(pre):] and not f.startswith(pre + "src/")
               for f in tree.files):
            return True
    # Python src-layout configured in pyproject: pinned by config, renaming needs a config edit.
    if name == "src" and tree.exists(f"{parent}/pyproject.toml" if parent else "pyproject.toml"):
        txt = read_text(tree, f"{parent}/pyproject.toml" if parent else "pyproject.toml") or ""
        if re.search(r"""["']src/|where\s*=\s*\[\s*["']src""", txt):
            return True
    return False


def exempt(tree: Tree, rel: str) -> bool:
    return any(fnmatch.fnmatch(rel, g) or rel.startswith(g.rstrip("/") + "/") for g in tree.config.get("exempt", []))


def name_stem(name: str) -> str:
    base = name.lower()
    if base.startswith("."):
        return base
    stem = base.split(".", 1)[0] if not base.startswith("vite.config") else base.rsplit(".", 1)[0]
    return stem


def check_names(tree: Tree) -> list[Finding]:
    out: list[Finding] = []
    lingua = LINGUA_FRANCA | {x.lower() for x in tree.config.get("lingua_franca", [])}
    banned = (BANNED | {x.lower() for x in tree.config.get("banned", [])}) - lingua
    vague = VAGUE - lingua
    for rel in sorted(tree.dirs) + tree.files:
        if is_hidden(rel) or exempt(tree, rel) or pinned(tree, rel):
            continue
        name = rel.rsplit("/", 1)[-1]
        is_dir = rel in tree.dirs
        stem = name.lower() if is_dir else name_stem(name)
        if not is_dir and stem in PINNED_STEMS:
            continue
        if not is_dir and not name.lower().endswith(CODE_EXT):
            continue  # data files are nouns by design (IDEF0 arrows); only code files must say what they do
        m = STORY_RE.match(name)
        bare = m.group(2) if m else stem
        key = bare.replace("_", "-")
        tokens = [t for t in re.split(r"[-_. ]+|(?<=[a-z])(?=[A-Z])", m.group(2) if m else (name if is_dir else name.split(".", 1)[0])) if t]
        tokens = [t.lower() for t in tokens]
        if key in banned:
            out.append(Finding("jargon-name", "warn", rel, f"'{name}' is a jargon noun; name it for the goal it serves"))
        elif len(tokens) > 1 and any(t in banned for t in tokens) and all(t in banned | lingua | vague | TOOL_WORDS for t in tokens):
            out.append(Finding("jargon-name", "warn", rel, f"'{name}' is made only of jargon and tool words; name the goal"))
        elif key in vague:
            out.append(Finding("vague-name", "info", rel, f"'{name}' is vague; fine if the parent makes it clear"))
        if m and tokens and tokens[0] in VAGUE_VERBS:
            out.append(Finding("vague-verb", "warn", rel, f"'{name}' starts with a vague verb; say what the step achieves"))
        if BAD_NUMBER_RE.match(name):
            out.append(Finding("number-format", "warn", rel, f"'{name}': use two-digit prefixes (10-, 20-) so siblings sort"))
    return out


# ---------------------------------------------------------------------------
# Story: numbered steps vs README headings


@dataclass
class Step:
    number: int
    name: str     # name without number or extension
    path: str


def step_of(rel: str) -> Step | None:
    name = rel.rsplit("/", 1)[-1]
    m = STORY_RE.match(name)
    if not m:
        return None
    return Step(int(m.group(1)), m.group(2), rel)


def all_entries(tree: Tree) -> list[str]:
    # "exempt" only switches off naming and purpose checks; the story and the paths are still checked.
    return [p for p in sorted(tree.dirs) + tree.files if not is_hidden(p)]


def passes_through(tree: Tree, parent: str) -> bool:
    """True when PARENT is the root or made only of runtime containers, so its steps join the root story."""
    roots = RUNTIME_ROOTS | {x.lower() for x in tree.config.get("story_roots", [])}
    if parent in {norm(x) for x in tree.config.get("story_roots", [])}:
        return True
    return all(p.lower() in roots or pinned(tree, "/".join(parent.split("/")[: i + 1]))
               for i, p in enumerate(parent.split("/")) if p) if parent else True


def parent_of(rel: str) -> str:
    return rel.rsplit("/", 1)[0] if "/" in rel else ""


def folders_win(steps: list[Step], tree: Tree) -> list[Step]:
    """At one level, the story is the numbered folders if there are any, else the numbered files (a flat project)."""
    by_parent: dict[str, list[Step]] = {}
    for st in steps:
        by_parent.setdefault(parent_of(st.path), []).append(st)
    out = []
    for group in by_parent.values():
        dirs = [st for st in group if st.path in tree.dirs]
        out += dirs if dirs else group
    return out


def top_steps(tree: Tree) -> list[Step]:
    """Numbered entries that belong to the root README's story."""
    steps = []
    for rel in all_entries(tree):
        st = step_of(rel)
        if st and passes_through(tree, parent_of(rel)):
            steps.append(st)
    return folders_win(steps, tree)


def child_steps(tree: Tree, d: str) -> list[Step]:
    """A folder's own story. Inside a step folder only sub-folders count: its numbered files are a file list."""
    cdirs, cfiles = children(tree, d)
    steps = [st for st in (step_of(x) for x in cdirs + cfiles) if st and not is_hidden(st.path)]
    dirs = [st for st in steps if st.path in tree.dirs]
    if dirs or step_of(d.rsplit("/", 1)[-1]) or d.rsplit("/", 1)[-1] == "check-it-works":
        return dirs
    return steps


def slug(text: str) -> str:
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"\([^)]*\)", " ", text)  # drop parentheticals like (`backend/x`)
    text = text.replace("`", " ").lower()
    text = re.sub(r"[^a-z0-9]+", "-", text)
    return text.strip("-")


def find_readme(tree: Tree, d: str) -> str | None:
    _, cfiles = children(tree, d)
    for f in cfiles:
        if f.rsplit("/", 1)[-1].lower() == "readme.md":
            return f
    return None


@dataclass
class Heading:
    level: int
    text: str
    line: int


def parse_headings(text: str) -> list[Heading]:
    hs, fence = [], False
    for i, line in enumerate(text.splitlines(), 1):
        if line.lstrip().startswith(("```", "~~~")):
            fence = not fence
            continue
        if fence:
            continue
        m = HEADING_RE.match(line)
        if m:
            hs.append(Heading(len(m.group(1)), m.group(2), i))
    return hs


def story_headings(text: str, title: str) -> list[Heading] | None:
    """Numbered headings inside the story section, or None if there is no story section."""
    hs = parse_headings(text)
    want = slug(title)
    for i, h in enumerate(hs):
        if slug(h.text) == want:
            inner = []
            for h2 in hs[i + 1:]:
                if h2.level <= h.level:
                    break
                inner.append(h2)
            if not inner:
                return []
            top = min(x.level for x in inner)
            return [x for x in inner if x.level == top and NUM_HEADING_RE.match(re.sub(r"[`\[\]*_]", "", x.text))]
    return None


def heading_paths(h: Heading, tree: Tree | None = None, base: str = "") -> list[str]:
    """Paths a heading names explicitly: link targets, and backticked tokens that look like or are paths."""
    paths = re.findall(r"\]\(([^)\s]+)\)", h.text)
    for t in re.findall(r"`([^`]+)`", h.text):
        if "/" in t or "." in t or "_" in t or (tree is not None and tree.exists(norm(os.path.join(base, t)))):
            paths.append(t)
    return [p.split("#")[0].rstrip("/") for p in paths if not re.match(r"^[a-z]+://", p)]


def name_key(name: str) -> str:
    """Compare step names without articles: '60-show-dashboard' matches 'Show the dashboard'."""
    return "-".join(w for w in name.split("-") if w and w not in ARTICLES)


def check_story_level(tree: Tree, base: str, steps: list[Step], readme: str | None, title: str, top: bool) -> list[Finding]:
    out: list[Finding] = []
    where = readme or (f"{base}/README.md" if base else "README.md")
    # Duplicate numbers among siblings, and packed numbers.
    by_parent: dict[str, list[Step]] = {}
    for s in steps:
        by_parent.setdefault(s.path.rsplit("/", 1)[0] if "/" in s.path else "", []).append(s)
    for parent, sibs in by_parent.items():
        nums: dict[int, list[Step]] = {}
        for s in sibs:
            nums.setdefault(s.number, []).append(s)
        for n, group in nums.items():
            names = {g.name for g in group}
            if len(names) > 1:
                out.append(Finding("number-duplicate", "error", parent or ".",
                                   f"number {n:02d} is used by {', '.join(sorted(g.path for g in group))}"))
        ordered = sorted(nums)
        for a, b in zip(ordered, ordered[1:]):
            if b - a == 1:
                out.append(Finding("number-packed", "info", parent or ".",
                                   f"{a:02d} and {b:02d} leave no room to insert a step between them"))
    if not steps and not (readme and story_headings(read_text(tree, readme) or "", title)):
        return out
    # Same number, different names across runtime roots.
    if top:
        nums: dict[int, set[str]] = {}
        for s in steps:
            nums.setdefault(s.number, set()).add(s.name)
        for n, names in nums.items():
            if len(names) > 1 and not any(f.kind == "number-duplicate" and f"{n:02d}" in f.message for f in out):
                out.append(Finding("step-name-differs", "warn", ".",
                                   f"step {n:02d} has different names in different places: {', '.join(sorted(names))}"))
    if not readme and steps:
        out.append(Finding("story-no-section", "error", where,
                           f"no README.md here, but {len(steps)} numbered steps need a '{title}' story"))
        return out
    text = read_text(tree, readme) or ""
    heads = story_headings(text, title)
    if heads is None and not steps:
        return out
    if heads is None:
        out.append(Finding("story-no-section", "error", readme,
                           f"no '## {title}' section, but {len(steps)} numbered steps need one",
                           fix=f"run: check_tree.py outline {tree.root}"))
        return out
    covered: set[str] = set()
    last = -1
    readme_dir = readme.rsplit("/", 1)[0] if "/" in readme else ""
    # A file named by several headings spans several steps (rule 9); its name can't match them all.
    path_uses: dict[str, int] = {}
    for h in heads:
        for p in heading_paths(h, tree, readme_dir):
            k = norm(os.path.join(readme_dir, p))
            path_uses[k] = path_uses.get(k, 0) + 1
    for h in heads:
        clean = re.sub(r"[*_]", "", h.text)
        m = NUM_HEADING_RE.match(re.sub(r"[`\[\]]", "", clean))
        num = int(m.group(1))
        # Name part: strip the number from the raw text, then slug it.
        rest = re.sub(r"^\W*\d{2}\W*", "", clean)
        name = slug(rest)
        if num <= last:
            out.append(Finding("story-order", "error", readme, f"heading '{h.text}' is out of number order", line=h.line))
        last = max(last, num)
        explicit = heading_paths(h, tree, readme_dir)
        if explicit:
            for p in explicit:
                rel = norm(os.path.join(readme_dir, p))
                if not tree.exists(rel):
                    out.append(Finding("story-heading-no-folder", "error", readme,
                                       f"heading '{h.text}' points at {p}, which does not exist", line=h.line))
                else:
                    covered.update(s.path for s in steps if s.path == rel or s.path.startswith(rel + "/"))
                    named = step_of(rel)
                    if named and named.number != num and path_uses.get(rel, 0) == 1:
                        out.append(Finding("story-number-mismatch", "error", readme,
                                           f"heading '{h.text}' is numbered {num:02d} but points at {rel}", line=h.line))
                    leaf = rel.rsplit("/", 1)[-1]
                    stem = (STORY_RE.match(leaf).group(2) if STORY_RE.match(leaf) else leaf.rsplit(".", 1)[0] if rel in tree.fileset else leaf)
                    if len(explicit) == 1 and path_uses.get(rel, 0) == 1 and name_key(slug(stem)) != name_key(name):
                        out.append(Finding("story-wording", "warn", readme,
                                           f"heading '{h.text}' points at {rel}, whose name says '{stem}'", line=h.line))
                    if rel in tree.dirs and not purpose_line(tree, rel):
                        out.append(Finding("purpose-missing", "error", rel,
                                           f"story step (named by {readme}) has no purpose line (README.md first paragraph or __init__ docstring)"))
            covered.update(s.path for s in steps if s.number == num and name_key(s.name) == name_key(name))
            continue
        same = [s for s in steps if s.number == num and name_key(s.name) == name_key(name)]
        if same:
            covered.update(s.path for s in same)
            continue
        if top and any(st and st.number == num and name_key(st.name) == name_key(name)
                       for st in (step_of(e) for e in all_entries(tree) if e in tree.fileset and passes_through(tree, parent_of(e)))):
            continue  # a numbered root file (the entry, 00-start-the-app.ts) may have a heading; it doesn't need one
        same_num = [s for s in steps if s.number == num]
        if same_num:
            folder = same_num[0].path.rsplit("/", 1)[-1]
            out.append(Finding("story-wording", "error", readme,
                               f"heading '{h.text}' does not match folder {same_num[0].path}",
                               line=h.line, fix=f"rename the heading to '{num:02d} {same_num[0].name.replace('-', ' ').capitalize()}' or `git mv` the folder to {num:02d}-{name}"))
            covered.update(s.path for s in same_num)
            continue
        same_name = [s for s in steps if name_key(s.name) == name_key(name)]
        if same_name:
            out.append(Finding("story-number-mismatch", "error", readme,
                               f"heading '{h.text}' is numbered {num:02d} but the folder is {same_name[0].path}", line=h.line))
            covered.update(s.path for s in same_name)
            continue
        # Unnumbered alias, e.g. a Python package that cannot carry a number.
        alias = [e for e in all_entries(tree)
                 if e.startswith(base + "/" if base else "")
                 and name_key(slug(e.rsplit("/", 1)[-1].rsplit(".", 1)[0] if e in tree.fileset else e.rsplit("/", 1)[-1])) == name_key(name)]
        if alias:
            continue
        candidates = [s.path.rsplit("/", 1)[-1] for s in steps]
        close = difflib.get_close_matches(f"{num:02d}-{name}", candidates, n=1, cutoff=0.5)
        out.append(Finding("story-heading-no-folder", "error", readme,
                           f"heading '{h.text}' has no folder {num:02d}-{name}" + (f" (closest: {close[0]})" if close else ""),
                           line=h.line))
    for s in steps:
        if s.path not in covered:
            out.append(Finding("story-missing-heading", "error", s.path,
                               f"{s.path} is not in the '{title}' story of {readme}",
                               fix=f"add '### {s.number:02d} {s.name.replace('-', ' ').capitalize()}' to {readme}"))
    return out


def check_story(tree: Tree) -> list[Finding]:
    title = tree.config.get("story_heading", "How it works")
    out = check_story_level(tree, "", top_steps(tree), find_readme(tree, ""), title, top=True)
    parents = sorted({parent_of(e) for e in all_entries(tree) if step_of(e)})
    for d in parents:
        if passes_through(tree, d):
            continue  # already part of the root story
        kids = child_steps(tree, d)
        if not kids:
            continue
        sub = check_story_level(tree, d, kids, find_readme(tree, d), title, top=False)
        if not step_of(d.rsplit("/", 1)[-1]):
            # An ordinary folder with a numbered sequence (doc chapters, numbered images): its own
            # README may tell that story, but a missing one is only a note.
            sub = [f for f in sub if f.kind != "number-packed"]
            for f in sub:
                if f.kind == "story-no-section" or (f.kind == "story-missing-heading" and not find_readme(tree, d)):
                    f.severity = "info"
        out.extend(sub)
    return out


# ---------------------------------------------------------------------------
# Purpose lines


def purpose_line(tree: Tree, d: str) -> str | None:
    readme = find_readme(tree, d)
    if readme:
        text = read_text(tree, readme) or ""
        in_comment = False
        for line in text.splitlines():
            s = line.strip()
            if in_comment:
                in_comment = "-->" not in s
                continue
            if s.startswith("<!--"):
                in_comment = "-->" not in s
                continue
            if not s or s.startswith(("#", "![", "[![", "---", "|", "```")):
                continue
            return s
    init = f"{d}/__init__.py" if d else "__init__.py"
    if init in tree.fileset:
        text = read_text(tree, init) or ""
        m = re.match(r'\s*(?:#[^\n]*\n\s*)*[rRuU]?("""|\'\'\')\s*(.+?)(?:\n|\1)', text, re.S)
        if m and m.group(2).strip():
            return m.group(2).strip()
    return None


def check_purpose(tree: Tree) -> list[Finding]:
    out: list[Finding] = []
    lingua = LINGUA_FRANCA | {x.lower() for x in tree.config.get("lingua_franca", [])}
    for d in sorted(tree.dirs):
        if is_hidden(d) or exempt(tree, d) or pinned(tree, d):
            continue
        name = d.rsplit("/", 1)[-1]
        numbered = bool(STORY_RE.match(name))
        top = "/" not in d
        if not numbered and not top:
            continue
        line = purpose_line(tree, d)
        if line:
            if len(line) < 12:
                out.append(Finding("purpose-thin", "info", d, f"purpose line '{line}' is too short to explain why"))
            continue
        if numbered:
            out.append(Finding("purpose-missing", "error", d, "numbered step has no purpose line (README.md first paragraph or __init__ docstring)"))
        elif name.lower() in lingua:
            out.append(Finding("purpose-missing", "info", d, "no purpose line"))
        else:
            out.append(Finding("purpose-missing", "warn", d, "top-level folder has no purpose line"))
    return out


# ---------------------------------------------------------------------------
# Imports and paths


def strip_json_comments(text: str) -> str:
    """JSON with comments and trailing commas (tsconfig) -> JSON. "@/*" and "src/**/*" are strings, not comments."""
    return re.sub(r",(\s*[}\]])", r"\1", blank_comments(text, quotes='"'))


def ts_aliases(tree: Tree) -> list[tuple[str, str, list[str]]]:
    """(config_dir, pattern, targets) from every tsconfig/jsconfig paths block."""
    out = []
    for f in tree.files:
        name = f.rsplit("/", 1)[-1]
        if not re.match(r"^(ts|js)config(\.[\w.-]+)?\.json$", name):
            continue
        try:
            data = json.loads(strip_json_comments(read_text(tree, f) or "{}"))
        except json.JSONDecodeError:
            continue
        co = data.get("compilerOptions", {}) or {}
        base = co.get("baseUrl", ".")
        cdir = f.rsplit("/", 1)[0] if "/" in f else ""
        for pat, targets in (co.get("paths") or {}).items():
            out.append((norm(os.path.join(cdir, base)), pat, list(targets)))
    return out


def vite_aliases(tree: Tree) -> list[tuple[str, str, list[str]]]:
    out = []
    for f in tree.files:
        if not re.search(r"(^|/)(vite|vitest)\.config\.[mc]?[jt]s$", f):
            continue
        cdir = f.rsplit("/", 1)[0] if "/" in f else ""
        text = read_text(tree, f) or ""
        for key, target in re.findall(r"""['"]([@~#][\w./-]*)['"]\s*:\s*[^,\n]*?['"]\.?/?([\w./-]+)['"]""", text):
            out.append((cdir, key.rstrip("/") + "/*", [target.rstrip("/") + "/*"]))
            out.append((cdir, key.rstrip("/"), [target.rstrip("/")]))
    return out


def blank_comments(text: str, quotes: str = "'\"`") -> str:
    """Blank out // and /* */ comments with spaces, keeping every offset and line break.
    String literals are skipped, so '/api/*' or "src/**/*" never start a comment."""
    out = list(text)
    i, n, q = 0, len(text), None
    while i < n:
        c = text[i]
        if q:
            if c == "\\":
                i += 2
                continue
            if c == q or (c == "\n" and q != "`"):
                q = None
            i += 1
            continue
        if c in quotes:
            q = c
        elif c == "/" and i + 1 < n and text[i + 1] == "/" and (i == 0 or text[i - 1] in " \t\n;,{}()[]="):
            j = text.find("\n", i)
            j = n if j < 0 else j
            out[i:j] = " " * (j - i)
            i = j
            continue
        elif c == "/" and i + 1 < n and text[i + 1] == "*":
            j = text.find("*/", i + 2)
            j = n if j < 0 else j + 2
            out[i:j] = [ch if ch == "\n" else " " for ch in text[i:j]]
            i = j
            continue
        i += 1
    return "".join(out)


def strip_js_comments(text: str) -> str:
    """Blank out comments in JS/TS, keeping offsets (so line numbers and spans stay valid)."""
    return blank_comments(text)


def resolve_js(tree: Tree, base_dir: str, spec: str) -> bool:
    spec = spec.split("?", 1)[0].split("#", 1)[0]
    cand = norm(os.path.join(base_dir, spec))
    if cand.startswith(".."):
        return True  # outside the project; not ours to judge
    if spec.endswith("/") and (cand in tree.dirs or os.path.isdir(os.path.join(tree.root, cand))):
        return True
    tries = [cand]
    stem, ext = os.path.splitext(cand)
    if ext in (".js", ".jsx", ".mjs", ".cjs"):
        tries += [stem + e for e in (".ts", ".tsx", ".mts", ".cts")]
    tries += [cand + e for e in JS_RESOLVE_EXT]
    tries += [f"{cand}/index{e}" for e in JS_RESOLVE_EXT]
    return any(t in tree.fileset or os.path.isfile(os.path.join(tree.root, t)) for t in tries) or cand in tree.dirs and f"{cand}/package.json" in tree.fileset


def check_js_imports(tree: Tree) -> list[Finding]:
    out = []
    aliases = ts_aliases(tree) + vite_aliases(tree)
    for f in tree.files:
        if not f.endswith(JS_EXT) or f.endswith(".d.ts"):
            continue
        text = read_text(tree, f)
        if not text:
            continue
        text = strip_js_comments(text)
        fdir = f.rsplit("/", 1)[0] if "/" in f else ""
        seen = set()
        for rx in JS_IMPORT_RES:
            runtime_url = "URL" in rx.pattern
            for m in rx.finditer(text):
                spec = m.group(1)
                if spec in seen:
                    continue
                seen.add(spec)
                line = text.count("\n", 0, m.start()) + 1
                if spec.startswith("."):
                    if not resolve_js(tree, fdir, spec):
                        if runtime_url:
                            out.append(Finding("broken-import", "warn", f, f"new URL('{spec}') does not exist yet (made at run time?)", line=line))
                        elif spec.startswith("./") and resolve_js(tree, "", spec):
                            out.append(Finding("broken-import", "warn", f, f"'{spec}' resolves only from the project root (inside a string or a tool's resolveDir?)", line=line))
                        else:
                            out.append(Finding("broken-import", "error", f, f"import '{spec}' does not resolve", line=line))
                    continue
                for cdir, pat, targets in aliases:
                    if pat.endswith("/*") and spec.startswith(pat[:-1]):
                        rest = spec[len(pat) - 1:]
                    elif pat == spec:
                        rest = ""
                    else:
                        continue
                    ok = any(resolve_js(tree, cdir, t.replace("*", rest) if "*" in t else t) for t in targets)
                    if not ok:
                        out.append(Finding("broken-import", "error", f, f"import '{spec}' does not resolve via alias {pat}", line=line))
                    break
    return out


def py_roots(tree: Tree) -> dict[str, list[str]]:
    """Top-level local package or module name -> directories that hold it (source roots)."""
    roots: dict[str, list[str]] = {}
    for f in tree.files:
        if not f.endswith("/__init__.py"):
            continue
        pkg = f.rsplit("/", 1)[0]
        parent = pkg.rsplit("/", 1)[0] if "/" in pkg else ""
        if (f"{parent}/__init__.py" if parent else "__init__.py") in tree.fileset:
            continue
        roots.setdefault(pkg.rsplit("/", 1)[-1], []).append(parent)
    # Namespace packages (PEP 420): a folder of .py files with no __init__.py, whose parent also holds Python
    # or is the root, imported as 'folder.module'.
    py_dirs = {parent_of(f) for f in tree.files if f.endswith(".py")}
    for d in py_dirs:
        if not d or f"{d}/__init__.py" in tree.fileset:
            continue
        parent = parent_of(d)
        if parent and f"{parent}/__init__.py" in tree.fileset:
            continue
        name = d.rsplit("/", 1)[-1]
        if re.match(r"^[A-Za-z_]\w*$", name) and parent not in roots.get(name, []):
            roots.setdefault(name, []).append(parent)
    return roots


def py_module_exists(tree: Tree, base: str, dotted: str) -> bool:
    parts = [p for p in dotted.split(".") if p]
    rel = "/".join([base] + parts if base else parts)
    return f"{rel}.py" in tree.fileset or rel in tree.dirs or f"{rel}.pyi" in tree.fileset or os.path.exists(os.path.join(tree.root, rel + ".so"))


IMPORT_ALIASES = {
    "cv2": "opencv-python", "PIL": "pillow", "yaml": "pyyaml", "sklearn": "scikit-learn", "bs4": "beautifulsoup4",
    "dotenv": "python-dotenv", "jwt": "pyjwt", "dateutil": "python-dateutil", "attr": "attrs", "OpenSSL": "pyopenssl",
    "Crypto": "pycryptodome", "skimage": "scikit-image", "fitz": "pymupdf", "docx": "python-docx",
    "pptx": "python-pptx", "magic": "python-magic", "serial": "pyserial", "zmq": "pyzmq", "git": "gitpython",
    "websocket": "websocket-client", "telegram": "python-telegram-bot", "google": "google", "pkg_resources": "setuptools",
}


def declared_python_deps(tree: Tree) -> set[str]:
    """Normalized names from requirements files and pyproject dependencies, plus names installed in a project venv."""
    names: set[str] = set()
    def add(spec: str) -> None:
        m = re.match(r"^\s*([A-Za-z0-9][A-Za-z0-9._-]*)", spec)
        if m:
            names.add(m.group(1).lower().replace("_", "-"))
    for f in tree.files:
        base = f.rsplit("/", 1)[-1]
        if re.match(r"^requirements.*\.(txt|in)$", base) or base in ("Pipfile",):
            for line in (read_text(tree, f) or "").splitlines():
                if not line.strip().startswith(("#", "-")):
                    add(line)
        elif base == "pyproject.toml":
            text = read_text(tree, f) or ""
            for m in re.finditer(r"""["']([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*(?:[<>=!~;].*?)?["']""", text):
                add(m.group(1))
        elif base == "setup.py":
            for m in re.finditer(r"""["']([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:[<>=!~].*?)?["']""", read_text(tree, f) or ""):
                add(m.group(1))
    # Virtual environments are untracked, so look for them beside tracked folders (3 levels deep at most)
    # instead of crawling the disk (node_modules makes a recursive glob take seconds).
    venvs = []
    for d in [""] + sorted(x for x in tree.dirs if x.count("/") < 3):
        try:
            entries = os.listdir(os.path.join(tree.root, d))
        except OSError:
            continue
        venvs += [os.path.join(tree.root, d, n) for n in entries if "venv" in n or n in ("env", ".env")]
    for sp in [x for v in venvs for x in glob.glob(os.path.join(v, "lib", "python*", "site-packages"))][:20]:
        try:
            for e in os.listdir(sp):
                names.add(re.sub(r"(\.py|-[\d.]+.*\.dist-info|\.dist-info|\..*\.so)$", "", e).lower().replace("_", "-"))
        except OSError:
            pass
    return names


def local_python_names(tree: Tree) -> set[str]:
    out = set()
    if numbered_module_hook(tree):
        out |= {m for m in (module_name(f.rsplit("/", 1)[-1]) for f in tree.files) if m}
    for f in tree.files:
        if f.endswith((".py", ".pyi", ".so")):
            out.add(f.rsplit("/", 1)[-1].split(".", 1)[0])
            parts = f.split("/")[:-1]
            out.update(parts)
    return out


def import_names(text: str, start: int) -> list[str]:
    """Names after 'import' in a from-import starting at START, including parenthesized lists."""
    rest = text[start:]
    if rest.lstrip().startswith("("):
        body = rest[rest.index("(") + 1: rest.index(")")] if ")" in rest else ""
    else:
        body = rest.split("\n", 1)[0].split("#", 1)[0].rstrip("\\")
    return [n.strip().split(" as ")[0].strip() for n in body.split(",") if n.strip() and n.strip() != "*"]


def check_py_imports(tree: Tree) -> list[Finding]:
    out = []
    roots = py_roots(tree)
    local = local_python_names(tree)
    deps = None
    import keyword
    stdlib = set(getattr(sys, "stdlib_module_names", ())) | {"__future__"} | set(keyword.kwlist)

    def known_elsewhere(top: str) -> bool:
        nonlocal deps
        if top in local or top in stdlib:
            return True
        if deps is None:
            deps = declared_python_deps(tree)
        k = top.lower().replace("_", "-")
        alias = IMPORT_ALIASES.get(top, "~").lower()
        return k in deps or any(d == alias or d.startswith(alias + "-") or d.startswith(k + "-") or d.endswith("-" + k) for d in deps)

    def check_names(f, line, pkg_dir, names, label):
        init = read_text(tree, f"{pkg_dir}/__init__.py" if pkg_dir else "__init__.py") or ""
        for n in names:
            if not re.match(r"^\w+$", n):
                continue
            if py_module_exists(tree, pkg_dir, n) or re.search(rf"\b{re.escape(n)}\b", init):
                continue
            out.append(Finding("broken-import", "error", f, f"'{label} import {n}': no module or name {n} there", line=line))

    for f in tree.files:
        if not f.endswith(".py"):
            continue
        text = read_text(tree, f)
        if not text:
            continue
        # Blank out triple-quoted strings (docstrings, embedded JS/SQL) so prose like "import writes" is not an import.
        text = re.sub(r'("""|\'\'\')(.*?)\1', lambda m: "\n" * m.group(0).count("\n"), text, flags=re.S)
        fdir = f.rsplit("/", 1)[0] if "/" in f else ""
        for m in PY_FROM_RE.finditer(text):
            dots, mod = m.group(1), m.group(2)
            line = text.count("\n", 0, m.start()) + 1
            if dots:
                base = fdir
                for _ in range(len(dots) - 1):
                    base = base.rsplit("/", 1)[0] if "/" in base else ""
                if mod and not py_module_exists(tree, base, mod):
                    out.append(Finding("broken-import", "error", f, f"'from {dots}{mod} import' does not resolve", line=line))
                    continue
                pkg = "/".join(x for x in [base, mod.replace(".", "/")] if x)
                if pkg in tree.dirs:
                    check_names(f, line, pkg, import_names(text, m.end()), f"from {dots}{mod}")
            elif mod:
                top = mod.split(".")[0]
                if (f"{fdir}/{top}.py" if fdir else f"{top}.py") in tree.fileset:
                    continue  # a sibling script module wins: python puts the script's folder first on sys.path
                if top in roots:
                    hit = [r for r in roots[top] if py_module_exists(tree, r, mod)]
                    if not hit:
                        out.append(Finding("broken-import", "error", f, f"'from {mod} import' does not resolve", line=line))
                        continue
                    pkg = "/".join(x for x in [hit[0], mod.replace(".", "/")] if x)
                    if pkg in tree.dirs:
                        check_names(f, line, pkg, import_names(text, m.end()), f"from {mod}")
                elif not known_elsewhere(top):
                    out.append(Finding("unresolved-import", "warn", f,
                                       f"'from {mod} import': {top} is not a local module, the standard library, or a declared dependency", line=line))
        for m in PY_IMPORT_RE.finditer(text):
            line = text.count("\n", 0, m.start()) + 1
            for mod in re.split(r"\s*,\s*", m.group(1)):
                mod = mod.split(" as ")[0].strip()
                top = mod.split(".")[0]
                if top in roots:
                    if "." in mod and not any(py_module_exists(tree, r, mod) for r in roots[top]):
                        out.append(Finding("broken-import", "error", f, f"'import {mod}' does not resolve", line=line))
                elif not known_elsewhere(top):
                    out.append(Finding("unresolved-import", "warn", f,
                                       f"'import {mod}': {top} is not a local module, the standard library, or a declared dependency", line=line))
    return out


def check_md_code_paths(tree: Tree) -> list[Finding]:
    """Backticked paths in Markdown prose (`src/content.js`) whose first segment exists but whose whole path does not."""
    out = []
    tops = {d for d in tree.dirs if "/" not in d}
    for f in tree.files:
        if not f.lower().endswith(".md"):
            continue
        text = read_text(tree, f)
        if not text:
            continue
        prose = re.sub(r"```.*?```", lambda m: "\n" * m.group(0).count("\n"), text, flags=re.S)
        fdir = parent_of(f)
        for m in re.finditer(r"`([\w.@-]+(?:/[\w.@*-]+)+/?)`", prose):
            ref = m.group(1).rstrip("/")
            if "*" in ref or ref.startswith(("@", "http")):
                continue
            first = ref.split("/", 1)[0]
            for base in (fdir, ""):
                if tree.exists(norm(os.path.join(base, ref))):
                    break
            else:
                if first in tops or norm(os.path.join(fdir, first)) in tree.dirs:
                    out.append(Finding("broken-link", "warn", f, f"backticked path `{m.group(1)}` does not exist",
                                       line=prose.count("\n", 0, m.start()) + 1))
    return out


def check_extension_refs(tree: Tree) -> list[Finding]:
    """Files a browser extension names from code: chrome.scripting files lists and runtime.getURL."""
    out = []
    ext_roots = [parent_of(f) for f in tree.files if f.rsplit("/", 1)[-1] == "manifest.json"
                 and '"manifest_version"' in (read_text(tree, f) or "")]
    for root in ext_roots:
        for f in tree.files:
            if not f.endswith(JS_EXT) or (root and not f.startswith(root + "/")):
                continue
            text = strip_js_comments(read_text(tree, f) or "")
            refs = []
            for m in re.finditer(r"\b(?:files|js|css)\s*:\s*\[([^\]]*)\]", text):
                refs += [(r, m.start()) for r in re.findall(r"""['"]([^'"]+\.(?:js|css|html))['"]""", m.group(1))]
            refs += [(m.group(1), m.start()) for m in re.finditer(r"""\bgetURL\(\s*['"]([^'"]+)['"]""", text)]
            for r, pos in refs:
                if "/" in r and not tree.exists(norm(os.path.join(root, r.lstrip("/")))):
                    out.append(Finding("broken-config-path", "error", f, f"extension file {r} does not exist (relative to {root or '.'})",
                                       line=text.count("\n", 0, pos) + 1))
        # Bare file names in code (lists joined to a folder at run time): the name must exist somewhere.
        names = {x.rsplit("/", 1)[-1] for x in tree.files}
        for f in tree.files:
            if not f.endswith(JS_EXT + (".py",)) or (root and not f.startswith(root + "/")):
                continue
            raw = read_text(tree, f) or ""
            text = strip_js_comments(raw) if f.endswith(JS_EXT) else raw
            for m in re.finditer(r"""(?<=[`'"/])([\w.-]+\.(?:js|mjs|css|html))(?=[`'"])""", text):
                line_txt = text[text.rfind("\n", 0, m.start()) + 1: text.find("\n", m.end()) if "\n" in text[m.end():] else len(text)]
                if "://" in line_txt:
                    continue  # a remote URL (a CDN script), not a project file
                if m.group(1) not in names:
                    out.append(Finding("stale-file-name", "warn", f, f"names '{m.group(1)}', but no file has that name",
                                       line=text.count("\n", 0, m.start()) + 1))
    return out


def web_root(tree: Tree, f: str) -> str | None:
    """Nearest folder above F that a dev server serves as '/': the one holding vite.config.* or package.json."""
    d = parent_of(f)
    while True:
        pre = f"{d}/" if d else ""
        if any(f"{pre}vite.config.{e}" in tree.fileset for e in ("ts", "js", "mjs")) or f"{pre}package.json" in tree.fileset:
            return d
        if not d:
            return None
        d = parent_of(d)


CSS_REF_RES = [
    re.compile(r"""@import\s+(?:url\()?\s*['"]([^'"]+)['"]"""),
    re.compile(r"""\burl\(\s*['"]?([^'")\s]+)['"]?\s*\)"""),
]


def check_css_refs(tree: Tree) -> list[Finding]:
    out = []
    for f in tree.files:
        if not f.lower().endswith((".css", ".scss")):
            continue
        text = read_text(tree, f)
        if not text:
            continue
        text = re.sub(r"/\*.*?\*/", lambda m: "\n" * m.group(0).count("\n"), text, flags=re.S)
        fdir = parent_of(f)
        for rx in CSS_REF_RES:
            for m in rx.finditer(text):
                ref = m.group(1).split("?")[0].split("#")[0]
                if not ref or re.match(r"^([a-z][a-z0-9+.-]*:|//|/|#|~|\$|@)", ref, re.I) or "{" in ref:
                    continue
                rel = norm(os.path.join(fdir, unquote(ref)))
                if not rel.startswith("..") and not tree.exists(rel):
                    out.append(Finding("broken-link", "warn", f, f"css reference '{ref}' does not resolve",
                                       line=text.count("\n", 0, m.start()) + 1))
    return out


FILE_ANCHOR_RES = [
    # Path(__file__).parent / 'a' / 'b', Path(__file__).resolve().parents[1] / 'a'
    re.compile(r"""Path\(\s*__file__\s*\)(?:\.resolve\(\))?\.(parent(?:\.parent)*|parents\[(\d+)\])((?:\s*/\s*['"][^'"\n]+['"])+)"""),
    # os.path.join(os.path.dirname(__file__), 'a', 'b')
    re.compile(r"""os\.path\.join\(\s*os\.path\.dirname\(\s*(?:os\.path\.abspath\(\s*)?__file__\s*\)?\s*\)((?:\s*,\s*['"][^'"\n]+['"])+)"""),
]


def check_code_paths(tree: Tree) -> list[Finding]:
    """Paths a Python file builds from its own location. These resolve statically, so a move that strands them shows here."""
    out = []
    for f in tree.files:
        if not f.endswith(".py"):
            continue
        text = read_text(tree, f)
        if not text or "__file__" not in text:
            continue
        for i, rx in enumerate(FILE_ANCHOR_RES):
            for m in rx.finditer(text):
                if i == 0:
                    ups = int(m.group(2)) + 1 if m.group(2) is not None else m.group(1).count("parent")
                    parts = re.findall(r"""['"]([^'"\n]+)['"]""", m.group(3))
                else:
                    ups = 1
                    parts = re.findall(r"""['"]([^'"\n]+)['"]""", m.group(1))
                base = f
                for _ in range(ups):
                    base = parent_of(base)
                rel = norm(os.path.join(base, *parts))
                if rel.startswith("..") or any("{" in p or "*" in p for p in parts):
                    continue
                if not tree.exists(rel) and not git_ignored(tree, rel):
                    out.append(Finding("broken-code-path", "error", f, f"builds the path {rel} from its own location, and it does not exist",
                                       line=text.count("\n", 0, m.start()) + 1))
    return out


def check_numbered_modules(tree: Tree) -> list[Finding]:
    """A numbered .py file cannot be imported. Fine for a script; wrong for a module."""
    out = []
    if numbered_module_hook(tree):
        return out
    for f in tree.files:
        name = f.rsplit("/", 1)[-1]
        if f.endswith(".py") and STORY_RE.match(name):
            text = read_text(tree, f) or ""
            if "__main__" not in text and not text.startswith("#!"):
                out.append(Finding("numbered-module", "warn", f, "a numbered .py file cannot be imported; name the module "
                                   "in snake_case and place it with a README heading (convention rule 8)"))
    return out


def check_alias_drift(tree: Tree) -> list[Finding]:
    """tsconfig "paths" and the Vite alias map name the same step folders; they must list the same aliases."""
    ts: dict[str, dict[str, str]] = {}
    for cdir, pat, targets in ts_aliases(tree):
        ts.setdefault(cdir, {})[pat.removesuffix("/*")] = norm(os.path.join(cdir, targets[0].removesuffix("/*")))
    vite: dict[str, dict[str, str]] = {}
    for cdir, pat, targets in vite_aliases(tree):
        vite.setdefault(cdir, {})[pat.removesuffix("/*")] = norm(os.path.join(cdir, targets[0].removesuffix("/*")))
    out = []
    for cdir in set(ts) & set(vite):
        a, b = ts[cdir], vite[cdir]
        diff = sorted(set(a) ^ set(b)) + sorted(k for k in set(a) & set(b) if a[k] != b[k])
        if diff:
            cfg = next(f for f in tree.files if parent_of(f) == cdir and re.match(r"^(vite|vitest)\.config\.", f.rsplit("/", 1)[-1]))
            out.append(Finding("alias-drift", "warn", cfg, f"tsconfig paths and this alias map differ: {', '.join(diff)}"))
    return out


def is_code_file(name: str) -> bool:
    return name.lower().endswith(FILE_CODE_EXT) and not name.endswith(".d.ts")


def pinned_file(name: str) -> bool:
    return any(rx.search(name) for rx in PINNED_FILE_RES)


def numbering_applies(tree: Tree, f: str) -> bool:
    """v1.1 numbers code files inside step folders and check-it-works/, and beside the story at its roots."""
    parts = f.split("/")[:-1]
    if any(STORY_RE.match(p) for p in parts) or "check-it-works" in parts:
        return True
    parent = parent_of(f)
    return passes_through(tree, parent) and any(step_of(d) for d in children(tree, parent)[0])


def file_marker(name: str) -> tuple[str, str | None]:
    """('20-store-votes', 'test') for 20-store-votes.test.py; ('20-store-votes', None) for 20-store-votes.py."""
    parts = name.split(".")
    if len(parts) >= 3 and parts[-2] in TEST_MARKERS:
        return ".".join(parts[:-2]), parts[-2]
    return parts[0], None


def check_file_names(tree: Tree) -> list[Finding]:
    if tree.config.get("number_files") is False:
        return []
    out = []
    for f in tree.files:
        name = f.rsplit("/", 1)[-1]
        if is_hidden(f) or exempt(tree, f) or not is_code_file(name) or pinned_file(name):
            continue
        if any(pinned(tree, "/".join(f.split("/")[: i + 1])) for i in range(f.count("/"))):
            continue  # inside a tool-pinned folder (public/, migrations/, an Xcode bundle)
        if not numbering_applies(tree, f):
            continue
        if not STORY_RE.match(name):
            out.append(Finding("file-unnumbered", "error", f,
                               f"'{name}' is a code file in the story: name it NN-verb-object (v1.1), e.g. 20-store-votes{os.path.splitext(name)[1]}"))
            continue
        stem, marker = file_marker(name)
        if marker and "check-it-works" not in f.split("/"):
            folder = parent_of(f)
            subject = [x for x in children(tree, folder)[1] if x != f and file_marker(x.rsplit("/", 1)[-1]) == (stem, None)]
            if not subject:
                out.append(Finding("test-without-subject", "warn", f,
                                   f"no {stem}.<ext> beside it: a test shares its subject's name so they sort together"))
    return out


FILE_LIST_RE = re.compile(r"^\s*(?:[-*+]|\d+\.|\|)\s*`?(\d{2}-[\w.-]+\.\w+)`?", re.M)


def check_file_lists(tree: Tree) -> list[Finding]:
    """Each step folder's README lists its numbered code files in order (the story at the file level)."""
    out = []
    for d in sorted(tree.dirs):
        if is_hidden(d) or exempt(tree, d) or not (step_of(d.rsplit("/", 1)[-1]) or d.rsplit("/", 1)[-1] == "check-it-works"):
            continue
        files = [x.rsplit("/", 1)[-1] for x in children(tree, d)[1]]
        numbered = sorted(n for n in files if STORY_RE.match(n) and is_code_file(n) and not file_marker(n)[1])
        if not numbered:
            continue
        readme = find_readme(tree, d)
        if not readme:
            continue  # purpose-missing already reports it
        text = read_text(tree, readme) or ""
        listed = list(dict.fromkeys(m.group(1) for m in FILE_LIST_RE.finditer(text)))
        if not listed:
            out.append(Finding("file-list-missing", "error", readme,
                               f"list the folder's files in order, one line each ({len(numbered)} numbered files)",
                               fix=f"run: check_tree.py outline --files {tree.root}"))
            continue
        for n in numbered:
            if n not in listed:
                out.append(Finding("file-not-listed", "error", readme, f"{n} is not in the file list"))
        present = set(files)
        for n in listed:
            if n not in present:
                out.append(Finding("file-listed-missing", "error", readme, f"lists {n}, which is not in {d}"))
        order = [n for n in listed if n in present]
        if order != sorted(order):
            out.append(Finding("file-list-order", "error", readme, f"files are listed out of order: {', '.join(order)}"))
    return out


def numbered_module_hook(tree: Tree) -> bool:
    return bool(tree.config.get("python_numbered_modules")) or \
        any(re.search(r"(^|/)\d{2}-find-numbered-modules\.py$", f) for f in tree.files)


def module_name(name: str) -> str | None:
    m = STORY_RE.match(name)
    if not m or not name.endswith(".py") or file_marker(name)[1]:
        return None
    return m.group(2).replace("-", "_")


def check_numbered_python(tree: Tree) -> list[Finding]:
    """With the import hook, NN-store-votes.py is the module store_votes: names must be unique, and
    .python-names/ (what editors and type checkers read) must match."""
    if not numbered_module_hook(tree):
        return []
    out = []
    names: dict[str, list[str]] = {}
    for f in tree.files:
        mod = module_name(f.rsplit("/", 1)[-1])
        if mod:
            names.setdefault(mod, []).append(f)
            if mod in __import__("keyword").kwlist or not mod.isidentifier():
                out.append(Finding("module-name-collision", "error", f, f"'{mod}' is not a usable module name"))
    for mod, fs in names.items():
        if len(fs) > 1:
            out.append(Finding("module-name-collision", "error", fs[0], f"module '{mod}' is {' and '.join(fs)}; the first on sys.path wins"))
    link_dir = os.path.join(tree.root, ".python-names")
    if not os.path.isdir(link_dir):
        out.append(Finding("python-names-drift", "warn", ".python-names",
                           "missing: editors and type checkers can't see numbered modules (run 05-find-numbered-modules.py FOLDER...)"))
        return out
    have = {}
    for e in os.listdir(link_dir):
        p = os.path.join(link_dir, e)
        if os.path.islink(p):
            have[e[:-3] if e.endswith(".py") else e] = norm(os.path.relpath(os.path.realpath(p), os.path.realpath(tree.root)))
    for mod, fs in names.items():
        if mod not in have:
            out.append(Finding("python-names-drift", "warn", f".python-names/{mod}.py", f"no link for {fs[0]}"))
        elif have[mod] not in fs:
            out.append(Finding("python-names-drift", "warn", f".python-names/{mod}.py", f"points at {have[mod]}, not {fs[0]}"))
    for mod, target in have.items():
        if mod not in names:
            out.append(Finding("python-names-drift", "warn", f".python-names/{mod}.py", f"stale link to {target}"))
    return out


def check_html_refs(tree: Tree) -> list[Finding]:
    out = []
    web_roots = [norm(x) for x in tree.config.get("web_roots", [])]
    for f in tree.files:
        if not f.lower().endswith((".html", ".htm")):
            continue
        text = read_text(tree, f)
        if not text:
            continue
        fdir = parent_of(f)
        found = []
        for m in HTML_REF_RE.finditer(text):
            ref = m.group(1).strip()
            if not ref or re.match(r"^([a-z][a-z0-9+.-]*:|//|#|\{|\$|<)", ref, re.I) or "{{" in ref or "${" in ref:
                continue
            if ref.startswith("/") and "." not in ref.rstrip("/").rsplit("/", 1)[-1]:
                continue  # a site route, not a file
            if ref.startswith("/"):
                wr = web_root(tree, f)
                bases = [fdir, ""] + ([wr, f"{wr}/public" if wr else "public"] if wr is not None else []) + [f"{fdir}/public" if fdir else "public"] + web_roots
                cands = [norm(os.path.join(b, ref.lstrip("/"))) for b in bases]
            else:
                cands = [norm(os.path.join(fdir, unquote(ref)))]
            if not any(c and not c.startswith("..") and tree.exists(c) for c in cands) and not all(c.startswith("..") for c in cands):
                found.append(Finding("broken-link", "warn", f, f"html reference '{ref}' does not resolve", line=text.count("\n", 0, m.start()) + 1))
        if len(found) > 10:
            out.append(Finding("broken-link", "info", f, f"{len(found)} html references do not resolve (a saved web page?)"))
        else:
            out.extend(found)
    return out


def check_md_links(tree: Tree) -> list[Finding]:
    out = []
    for f in tree.files:
        if not f.lower().endswith(".md"):
            continue
        text = read_text(tree, f)
        if not text:
            continue
        text_nocode = re.sub(r"```.*?```", lambda m: "\n" * m.group(0).count("\n"), text, flags=re.S)
        fdir = f.rsplit("/", 1)[0] if "/" in f else ""
        for m in MD_LINK_RE.finditer(text_nocode):
            target = m.group(1)
            if re.match(r"^([a-z][a-z0-9+.-]*:|#|/|~)", target, re.I) or "{{" in target:
                continue
            target = unquote(target.split("#", 1)[0].split("?", 1)[0])
            if not target:
                continue
            rel = norm(os.path.join(fdir, target))
            if rel.startswith(".."):
                continue
            if not tree.exists(rel):
                line = text_nocode.count("\n", 0, m.start()) + 1
                out.append(Finding("broken-link", "warn", f, f"link '{m.group(1)}' does not resolve", line=line))
    return out


def manifest_paths(data: dict) -> list[str]:
    paths = []
    bg = data.get("background") or {}
    if isinstance(bg, dict):
        if bg.get("service_worker"):
            paths.append(bg["service_worker"])
        paths += bg.get("scripts", []) or []
        if bg.get("page"):
            paths.append(bg["page"])
    for cs in data.get("content_scripts", []) or []:
        paths += cs.get("js", []) or []
        paths += cs.get("css", []) or []
    for key in ("action", "browser_action", "page_action"):
        a = data.get(key) or {}
        if a.get("default_popup"):
            paths.append(a["default_popup"])
        di = a.get("default_icon")
        if isinstance(di, str):
            paths.append(di)
        elif isinstance(di, dict):
            paths += list(di.values())
    icons = data.get("icons") or {}
    if isinstance(icons, dict):
        paths += list(icons.values())
    for war in data.get("web_accessible_resources", []) or []:
        if isinstance(war, dict):
            paths += war.get("resources", []) or []
        elif isinstance(war, str):
            paths.append(war)
    for key in ("options_page", "devtools_page"):
        if data.get(key):
            paths.append(data[key])
    for key in ("options_ui", "side_panel"):
        v = data.get(key) or {}
        p = v.get("page") or v.get("default_path")
        if p:
            paths.append(p)
    return [p for p in paths if isinstance(p, str) and "*" not in p]


def git_ignored(tree: Tree, rel: str) -> bool:
    try:
        r = subprocess.run(["git", "-C", tree.root, "check-ignore", "-q", "--", rel.rstrip("/")], capture_output=True)
        return r.returncode == 0
    except FileNotFoundError:
        return False


def check_config_paths(tree: Tree) -> list[Finding]:
    out = []
    for f in tree.files:
        name = f.rsplit("/", 1)[-1]
        fdir = f.rsplit("/", 1)[0] if "/" in f else ""
        if name == "manifest.json":
            try:
                data = json.loads(read_text(tree, f) or "{}")
            except json.JSONDecodeError:
                continue
            if not isinstance(data, dict) or "manifest_version" not in data:
                continue
            for p in manifest_paths(data):
                rel = norm(os.path.join(fdir, p.lstrip("/")))
                if not tree.exists(rel):
                    out.append(Finding("broken-config-path", "error", f, f"manifest points at {p}, which does not exist"))
        elif name == "package.json":
            try:
                data = json.loads(read_text(tree, f) or "{}")
            except json.JSONDecodeError:
                continue
            vals = [data.get(k) for k in ("main", "module", "types", "source")]
            b = data.get("bin")
            vals += list(b.values()) if isinstance(b, dict) else [b]
            for p in vals:
                if not isinstance(p, str) or not p:
                    continue
                rel = norm(os.path.join(fdir, p))
                if rel.split("/")[len(fdir.split("/")) if fdir else 0] in {"dist", "build", "out", "lib", "es", "cjs", "esm", "types"}:
                    continue
                if not tree.exists(rel):
                    out.append(Finding("broken-config-path", "error", f, f"package.json points at {p}, which does not exist"))
        elif name.startswith("Dockerfile") or name.endswith(".Dockerfile"):
            text = read_text(tree, f) or ""
            for i, line in enumerate(text.splitlines(), 1):
                m = re.match(r"^\s*(COPY|ADD)\s+(.*)$", line, re.I)
                if not m or "--from" in m.group(2):
                    continue
                toks = [t for t in m.group(2).split() if not t.startswith("--")]
                if toks and toks[0].startswith("["):
                    try:
                        toks = json.loads(" ".join(toks))
                    except json.JSONDecodeError:
                        continue
                for src in toks[:-1]:
                    if "$" in src or re.match(r"^[a-z]+://", src):
                        continue
                    ok = False
                    for ctx in (fdir, ""):
                        pat = os.path.join(tree.root, ctx, src)
                        if glob.glob(pat) or tree.exists(norm(os.path.join(ctx, src))):
                            ok = True
                            break
                    if not ok:
                        sev, why = ("info", " (gitignored: made at build time)") if git_ignored(tree, src) else ("warn", "")
                        out.append(Finding("broken-config-path", sev, f, f"{m.group(1)} source {src} not found (relative to {fdir or '.'} or the root){why}", line=i))
        elif re.match(r"^(docker-)?compose[\w.-]*\.ya?ml$", name):
            text = read_text(tree, f) or ""
            for i, line in enumerate(text.splitlines(), 1):
                m = re.match(r"^\s*(context|build):\s*['\"]?([.\w/-]+)['\"]?\s*$", line)
                if m and m.group(2) not in (".",) and not m.group(2).endswith(":"):
                    rel = norm(os.path.join(fdir, m.group(2)))
                    if not rel.startswith("..") and not tree.exists(rel):
                        out.append(Finding("broken-config-path", "error", f, f"{m.group(1)}: {m.group(2)} does not exist", line=i))
                v = re.match(r"^\s*-\s*['\"]?(\.{1,2}/[^:'\"]+):", line)
                if v:
                    rel = norm(os.path.join(fdir, v.group(1)))
                    if not rel.startswith("..") and not tree.exists(rel):
                        out.append(Finding("broken-config-path", "info", f, f"volume {v.group(1)} does not exist yet (may be created at run time)", line=i))
        elif name == "Package.swift":
            text = read_text(tree, f) or ""
            for m in re.finditer(r'\bpath:\s*"([^"]+)"', text):
                rel = norm(os.path.join(fdir, m.group(1)))
                if not tree.exists(rel):
                    out.append(Finding("broken-config-path", "error", f, f"Package.swift path {m.group(1)} does not exist",
                                       line=text.count("\n", 0, m.start()) + 1))
        elif name == "pyproject.toml":
            try:
                import tomllib
                data = tomllib.loads(read_text(tree, f) or "")
            except Exception:
                continue
            tool = data.get("tool", {})
            paths = []
            paths += tool.get("hatch", {}).get("build", {}).get("targets", {}).get("wheel", {}).get("packages", []) or []
            st = tool.get("setuptools", {})
            pdir = st.get("package-dir") or {}
            paths += list(pdir.values()) if isinstance(pdir, dict) else []
            find = (st.get("packages") or {}) if isinstance(st.get("packages"), dict) else {}
            paths += (find.get("find") or {}).get("where", []) or []
            paths += tool.get("pytest", {}).get("ini_options", {}).get("testpaths", []) or []
            pyp = tool.get("pytest", {}).get("ini_options", {}).get("pythonpath", []) or []
            pyp = [pyp] if isinstance(pyp, str) else pyp
            paths += pyp
            # The same import roots are often exported again in a dev script; the two lists drift.
            for g in tree.files:
                if not g.endswith((".sh", ".bash", ".zsh", ".env", "Makefile")):
                    continue
                for i, line in enumerate((read_text(tree, g) or "").splitlines(), 1):
                    m = re.search(r"""PYTHONPATH=["']?([^"'\s]+)""", line)
                    if not m:
                        continue
                    value = re.sub(r"\$\{PYTHONPATH[^}]*\}|\$PYTHONPATH", "", m.group(1))
                    exported = {norm(re.sub(r"^\$\{?\w+\}?/?", "", x)) for x in value.split(":")
                                if x and "PYTHONPATH" not in x}
                    wanted = {norm(os.path.join(fdir, x)) for x in pyp}
                    if exported and wanted and exported != wanted:
                        diff = sorted(wanted ^ exported)
                        out.append(Finding("pythonpath-drift", "warn", g, f"PYTHONPATH here and pythonpath in {f} differ: {', '.join(diff)}", line=i))
            for p in paths:
                rel = norm(os.path.join(fdir, p))
                if not tree.exists(rel):
                    out.append(Finding("broken-config-path", "error", f, f"pyproject points at {p}, which does not exist"))
    return out


# ---------------------------------------------------------------------------
# Commands


def run_check(tree: Tree) -> list[Finding]:
    findings = []
    findings += check_story(tree)
    findings += check_purpose(tree)
    findings += check_names(tree)
    findings += check_js_imports(tree)
    findings += check_py_imports(tree)
    findings += check_config_paths(tree)
    findings += check_md_links(tree)
    findings += check_html_refs(tree)
    findings += check_code_paths(tree)
    findings += check_file_names(tree)
    findings += check_file_lists(tree)
    findings += check_numbered_python(tree)
    findings += check_alias_drift(tree)
    findings += check_numbered_modules(tree)
    findings += check_css_refs(tree)
    findings += check_md_code_paths(tree)
    findings += check_extension_refs(tree)
    order = {"error": 0, "warn": 1, "info": 2}
    findings.sort(key=lambda f: (order[f.severity], f.kind, f.path, f.line or 0))
    return findings


def file_purpose(tree: Tree, rel: str) -> str | None:
    """First docstring or leading comment line of a code file."""
    text = read_text(tree, rel) or ""
    m = re.match(r'\s*(?:#![^\n]*\n)?\s*(?:[rRuU]?("""|\'\'\')\s*(.+?)(?:\n|\1)|(?://|#)\s*(.+)|/\*\*?\s*\n?\s*\*?\s*(.+))', text)
    if m:
        return (m.group(2) or m.group(3) or m.group(4) or "").strip().rstrip("*/").strip() or None
    return None


def file_lists(tree: Tree) -> str:
    """For each step folder: the file list its README should carry (numbered code files, in order)."""
    out = []
    for d in sorted(tree.dirs):
        if is_hidden(d) or not (step_of(d.rsplit("/", 1)[-1]) or d.rsplit("/", 1)[-1] == "check-it-works"):
            continue
        names = sorted(x.rsplit("/", 1)[-1] for x in children(tree, d)[1])
        numbered = [n for n in names if STORY_RE.match(n) and is_code_file(n) and not file_marker(n)[1]]
        if not numbered:
            continue
        out.append(f"### {d}/README.md\n\n## Files\n")
        for n in numbered:
            p = file_purpose(tree, f"{d}/{n}")
            out.append(f"- `{n}`: {p or 'TODO: one line on what it does.'}")
        out.append("")
    return "\n".join(out) + ("\n" if out else "_No step folder has numbered code files yet._\n")


def outline(tree: Tree, depth: int = 1) -> str:
    """The README story the tree implies: existing numbered headings kept as written, missing steps added."""
    title = tree.config.get("story_heading", "How it works")
    merged: dict[int, list[Step]] = {}
    for s in top_steps(tree):
        merged.setdefault(s.number, []).append(s)
    readme = find_readme(tree, "")
    existing: dict[int, tuple[str, list[str]]] = {}
    if readme:
        for h in story_headings(read_text(tree, readme) or "", title) or []:
            m = NUM_HEADING_RE.match(re.sub(r"[`\[\]*_]", "", h.text))
            existing.setdefault(int(m.group(1)), (h.text, heading_paths(h, tree, "")))
    lines = [f"## {title}", ""]
    for n in sorted(set(merged) | set(existing)):
        group = merged.get(n, [])
        if n in existing:
            head, paths = existing[n]
        else:
            head, paths = f"{n:02d} {group[0].name.replace('-', ' ').capitalize()}", []
        lines.append(f"### {head}")
        lines.append("")
        places = [s.path for s in group] + [p for p in paths if p not in {s.path for s in group}]
        if not places and n in existing:
            m2 = NUM_HEADING_RE.match(re.sub(r"[`\[\]*_]", "", existing[n][0]))
            key = name_key(slug(m2.group(2))) if m2 else ""
            places = [e for e in all_entries(tree) if e in tree.fileset and passes_through(tree, parent_of(e))
                      and step_of(e) and step_of(e).number == n and name_key(step_of(e).name) == key]
        if not places:
            lines.append("TODO: this heading names no folder or file.")
        for where in places:
            p = purpose_line(tree, where) if where in tree.dirs else file_purpose(tree, where) if where in tree.fileset else None
            if where not in tree.dirs and where not in tree.fileset:
                lines.append(f"MISSING: `{where}` does not exist.")
            else:
                lines.append(f"{p} (`{where}`)" if p else f"TODO: one sentence on why. (`{where}`)")
        lines.append("")
        if depth > 1:
            for s in group:
                for c in child_steps(tree, s.path):
                    lines.append(f"- **{c.number:02d} {c.name.replace('-', ' ')}**: {purpose_line(tree, c.path) or 'TODO'}")
            lines.append("")
    if len(lines) == 2:
        lines.append("_No numbered steps yet._")
    return "\n".join(lines).rstrip() + "\n"


def python_dotted(tree: Tree, rel: str) -> str | None:
    """Dotted import name for a package dir or module file, relative to its source root."""
    if rel.endswith(".py"):
        parts = rel[:-3].split("/")
        start = len(parts) - 1
    elif f"{rel}/__init__.py" in tree.fileset:
        parts = rel.split("/")
        start = len(parts)
    elif any(f.startswith(rel + "/") and f.endswith(".py") for f in tree.files) and re.match(r"^[A-Za-z_]\w*$", rel.rsplit("/", 1)[-1]):
        parts = rel.split("/")
        return parts[-1]  # namespace package: imported by its own name
    else:
        return None
    while start > 0 and "/".join(parts[:start]) + "/__init__.py" in tree.fileset:
        start -= 1
    return ".".join(parts[start:])


def literal_path_re(o: str) -> re.Pattern:
    """A path as it appears in config, Docker, CI, scripts or prose. A one-segment path ('static', 'bin') is
    also an English word, a class name or part of /bin/bash, so it only counts with path context."""
    lead = r"(?:(?<![\w./-])|(?<=\./))"
    if "/" in o or re.search(r"\.\w+$", o):  # a nested path or a file name with an extension
        return re.compile(rf"{lead}{re.escape(o)}(?=$|[/\s'\"`:,;)\]}}*])", re.M)
    return re.compile(rf"(?:{lead}{re.escape(o)}(?=/)|(?<=[`'\"]){re.escape(o)}(?=[`'\"/]))", re.M)


def resolve_entry(tree: Tree, p: str) -> str | None:
    """The file or folder an import or link spec names, trying the usual extensions and index files."""
    if p in tree.fileset or p in tree.dirs:
        return p
    stem, ext = os.path.splitext(p)
    if ext in (".js", ".jsx", ".mjs", ".cjs"):
        for e in (".ts", ".tsx", ".mts", ".cts"):
            if stem + e in tree.fileset:
                return stem + e
    for e in JS_RESOLVE_EXT + (".css", ".scss", ".md"):
        if p + e in tree.fileset:
            return p + e
    return None


TOKEN_RE = re.compile(r"[\w.@/-]+")


def friction(tree: Tree, mapping: dict[str, str], exclude: list[str] | None = None) -> list[dict]:
    """Every place that names a path in MAPPING (old -> new) and would need an edit, grouped by file."""
    mapping = {norm(k): norm(v) for k, v in mapping.items()}
    olds = set(mapping)

    def moved(rel: str) -> str | None:
        """Deepest moved path that REL is, or is inside."""
        parts = rel.split("/")
        for k in range(len(parts), 0, -1):
            cand = "/".join(parts[:k])
            if cand in olds:
                return cand
        return None

    def final(rel: str) -> str:
        o = moved(rel)
        return rel if o is None else mapping[o] + rel[len(o):]

    def relation_changes(src: str, tgt: str) -> bool:
        before = os.path.relpath(tgt or ".", parent_of(src) or ".")
        after = os.path.relpath(final(tgt) or ".", parent_of(final(src)) or ".")
        return before != after

    # Segment prefixes of every old path, for a fast token scan.
    prefixes: set[str] = set()
    firsts: set[str] = set()
    for o in olds:
        segs = o.split("/")
        firsts.add(segs[0])
        firsts.update(segs)  # an old path can start mid-token (frontend/src/x inside a longer path)
        for k in range(1, len(segs) + 1):
            prefixes.add("/".join(segs[:k]))
    root_name = os.path.basename(tree.root)

    dotted: dict[str, str] = {}   # dotted import name -> old path
    for o in olds:
        d = python_dotted(tree, o) if (o in tree.dirs or o.endswith(".py")) else None
        if not d:
            continue
        new_d = d.rsplit(".", 1)[0] + "." + mapping[o].rsplit("/", 1)[-1].removesuffix(".py") if "." in d else mapping[o].rsplit("/", 1)[-1].removesuffix(".py")
        if new_d == d and parent_of(mapping[o]) == parent_of(o):
            continue
        dotted[d] = o
        parts = (o[:-3] if o.endswith(".py") else o).split("/")
        k = len(parts) - len(d.split("."))
        while k > 0 and re.match(r"^[A-Za-z_]\w*$", parts[k - 1]) and \
                any(f.startswith("/".join(parts[:k]) + "/") and f.endswith(".py") for f in tree.files):
            k -= 1
            dotted[".".join(parts[k:])] = o
    renamed_files = {o.rsplit("/", 1)[-1]: o for o in olds if o in tree.fileset and o.rsplit("/", 1)[-1] != mapping[o].rsplit("/", 1)[-1]}
    aliases = ts_aliases(tree) + vite_aliases(tree)
    exclude = exclude or []
    refs: list[dict] = []
    for f in tree.files:
        if any(fnmatch.fnmatch(f, g) or f.startswith(g.rstrip("/*") + "/") for g in exclude):
            continue
        if not is_text(f) and not f.endswith("project.pbxproj"):
            continue
        text = read_text(tree, f)
        if text is None:
            continue
        nl = [i for i, c in enumerate(text) if c == "\n"] if "\n" in text else []
        import bisect
        def line_of(pos: int) -> int:
            return bisect.bisect_right(nl, pos - 1) + 1
        lines = text.splitlines()
        fdir = parent_of(f)
        cat = classify(f)
        hits: dict[int, dict] = {}   # keyed by start offset: one hit per reference

        def hit(pos: int, kind: str, txt: str, old: str, length: int = 0) -> None:
            prev = hits.get(pos)
            if prev is None or len(old) > len(prev["old"]):
                ln = line_of(pos)
                hits[pos] = {"line": ln, "kind": kind, "text": (txt or lines[ln - 1].strip())[:160], "old": old}

        # 1. Imports and links: only those whose relative path actually changes.
        specs = []
        if f.endswith(JS_EXT):
            scan = strip_js_comments(text)
            for rx in JS_IMPORT_RES:
                specs += [(m.group(1), m.start(1)) for m in rx.finditer(scan)]
        if f.lower().endswith(".md"):
            specs += [(m.group(1), m.start(1)) for m in MD_LINK_RE.finditer(text)
                      if not re.match(r"^([a-z][a-z0-9+.-]*:|#|/)", m.group(1), re.I)]
        if f.lower().endswith((".html", ".htm")):
            specs += [(m.group(1), m.start(1)) for m in HTML_REF_RE.finditer(text)
                      if not re.match(r"^([a-z][a-z0-9+.-]*:|//|#)", m.group(1), re.I)]
        if f.lower().endswith((".css", ".scss")):
            for rx in CSS_REF_RES:
                specs += [(m.group(1), m.start(1)) for m in rx.finditer(text)
                          if not re.match(r"^([a-z][a-z0-9+.-]*:|//|/|#|~|\$|@)", m.group(1), re.I)]
        handled: set[int] = set()
        for spec, pos in specs:
            clean = unquote(spec.split("#")[0].split("?")[0])
            alias_base = None
            if clean.startswith("/"):
                target = norm(os.path.join(fdir, clean.lstrip("/")))
                wr = web_root(tree, f)
                if wr is not None and not resolve_entry(tree, target):
                    target = norm(os.path.join(wr, clean.lstrip("/")))
            elif clean.startswith(".") or f.lower().endswith((".md", ".html", ".htm", ".css", ".scss")):
                target = norm(os.path.join(fdir, clean))
            else:
                target = None
                for cdir, pat, targets in aliases:
                    if pat.endswith("/*") and clean.startswith(pat[:-1]):
                        alias_base = norm(os.path.join(cdir, targets[0].replace("/*", "").replace("*", "")))
                        target = norm(os.path.join(alias_base, clean[len(pat) - 1:]))
                        break
                if target is None:
                    continue
            if target.startswith(".."):
                continue
            entry = resolve_entry(tree, target) or target
            handled.update(range(pos, pos + len(spec)))
            if alias_base is not None:
                # '@x/a' keeps working if the whole aliased folder moves (the alias config changes instead).
                if final(entry) == final(alias_base) + entry[len(alias_base):]:
                    continue
                hit(pos, "import", spec, moved(entry) or alias_base)
                continue
            if clean.startswith("/") and not moved(entry):
                continue
            if relation_changes(f, entry):
                hit(pos, "docs-link" if f.lower().endswith(".md") else "import", spec, moved(entry) or moved(f) or entry)
        # 2. Python imports of moved packages and modules, in every from/import form.
        if f.endswith(".py") and dotted:
            for m in re.finditer(r"^[ \t]*(from|import)[ \t]+([\w.]+)(?:[ \t]+import[ \t]+\(?([^\n#)]*))?", text, re.M):
                mod, names = m.group(2), m.group(3)
                cands = []
                if m.group(1) == "import":
                    rest = text[m.end(2):text.find("\n", m.end(2)) if "\n" in text[m.end(2):] else len(text)]
                    cands = [mod] + [x.strip().split(" ")[0] for x in rest.split(",")[1:] if x.strip()]
                elif mod.strip("."):
                    cands = [mod] + [f"{mod}.{n.strip().split(' ')[0]}" for n in (names or "").split(",") if n.strip()]
                if mod and not mod.strip("."):
                    # from . import x: a sibling module in this folder
                    for n in (names or "").split(","):
                        n = n.strip().split(" ")[0]
                        for d, o in dotted.items():
                            if d.rsplit(".", 1)[-1] == n and parent_of(o) == fdir:
                                hit(m.start(), "import", m.group(0).strip(), o)
                seen_o: list[str] = []
                for c in cands:
                    parts = c.split(".")
                    for k in range(len(parts), 0, -1):
                        o = dotted.get(".".join(parts[:k]))
                        if o:
                            if o not in seen_o:
                                hit(m.start() + len(seen_o), "import", m.group(0).strip(), o)
                                seen_o.append(o)
                            break
        # 3. Xcode project entries name files and groups by their last path segment.
        if f.endswith("project.pbxproj"):
            for o in olds:
                seg = o.rsplit("/", 1)[-1]
                if seg == mapping[o].rsplit("/", 1)[-1]:
                    continue
                for m in re.finditer(rf'\bpath\s*=\s*"?{re.escape(seg)}"?\s*;', text):
                    hit(m.start(), "xcode", "", o)
            refs.append({"file": f, "category": cat, "hits": [hits[k] for k in sorted(hits)]}) if hits else None
            continue
        # 4. Backticked file names in docs, and URL routes in code ('/app.js' in a server whitelist).
        if renamed_files and (f.lower().endswith(".md") or cat == "code"):
            for m in re.finditer(r"""(?<=[`'"/])([\w.-]+\.\w+)(?=[`'"])""", text):
                o = renamed_files.get(m.group(1))
                if text[m.start() - 1] == "/" and (m.start() < 2 or text[m.start() - 2] not in "`'\"}"):
                    continue  # inside a longer path (static/app.js); the path scan below reports it
                if o and m.start() not in handled:
                    kind = "docs" if f.lower().endswith(".md") else "url-route" if text[m.start() - 1] == "/" else "file-name"
                    hit(m.start(), kind, "", o)
        # 5. Literal path strings anywhere (configs, CI, Docker, scripts, docs, code).
        if not any(fs in text for fs in firsts):
            pass
        else:
            for m in TOKEN_RE.finditer(text):
                if m.start() in handled:
                    continue
                tok = m.group(0)
                segs = tok.split("/")
                offs = [0]
                for sg in segs[:-1]:
                    offs.append(offs[-1] + len(sg) + 1)
                before = text[m.start() - 1] if m.start() > 0 else ""
                after = text[m.end()] if m.end() < len(text) else ""
                for i, sg in enumerate(segs):
                    if sg not in firsts:
                        continue
                    if i > 0 and segs[i - 1] not in (".", "..", root_name):
                        continue   # mid-path: /bin/bash, .venv/bin, someone else's x/src
                    cand, best = "", None
                    for j in range(i, len(segs)):
                        cand = segs[j] if j == i else f"{cand}/{segs[j]}"
                        if cand not in prefixes:
                            break
                        if cand in olds:
                            best = (cand, j)
                    if not best:
                        continue
                    o, j = best
                    single = "/" not in o and not re.search(r"\.\w+$", o)
                    if single:
                        quoted = i == 0 and before in "`'\"" and before and (j < len(segs) - 1 or after in "`'\"/")
                        if not (j < len(segs) - 1 or quoted):
                            continue  # a bare word: 'static fallback', a class named ClueRun
                    hit(m.start() + offs[i], cat, "", o)
                    break
        if hits:
            refs.append({"file": f, "category": cat, "hits": [hits[k] for k in sorted(hits)]})
    return refs


def classify(f: str) -> str:
    name = f.rsplit("/", 1)[-1]
    if name == "project.pbxproj":
        return "xcode"
    if name in ("Package.swift", "Cargo.toml", "go.mod"):
        return "config"
    if f.startswith(".github/") or name.startswith(("cloudbuild", ".gitlab-ci", "Jenkinsfile")) or "/workflows/" in f:
        return "ci"
    if name.startswith(("Dockerfile", "docker-compose", "compose")) or name.endswith(".Dockerfile") or name == ".dockerignore":
        return "docker"
    if name.endswith((".md", ".txt")):
        return "docs"
    if name.endswith((".json", ".toml", ".yml", ".yaml", ".cfg", ".ini", ".conf", ".plist")) or name in ("Makefile", "Procfile"):
        return "config"
    if name.endswith((".sh", ".bash", ".zsh")):
        return "script"
    return "code"


def print_findings(findings: list[Finding], limit: int) -> None:
    if not findings:
        print("clean: tree, README story, purpose lines and paths agree")
        return
    counts: dict[tuple[str, str], int] = {}
    for f in findings:
        counts[(f.severity, f.kind)] = counts.get((f.severity, f.kind), 0) + 1
    shown: dict[str, int] = {}
    for f in findings:
        k = f.kind
        shown[k] = shown.get(k, 0) + 1
        if shown[k] > limit:
            continue
        loc = f"{f.path}:{f.line}" if f.line else f.path
        print(f"{f.severity:5} {f.kind:24} {loc}: {f.message}")
        if f.fix:
            print(f"      fix: {f.fix}")
    for (sev, kind), n in sorted(counts.items()):
        if n > limit:
            print(f"{sev:5} {kind:24} ... {n - limit} more ({n} total)")
    e = sum(1 for f in findings if f.severity == "error")
    w = sum(1 for f in findings if f.severity == "warn")
    i = sum(1 for f in findings if f.severity == "info")
    print(f"\n{e} errors, {w} warnings, {i} notes (check_tree {VERSION})")


def main(argv: list[str]) -> int:
    cmds = {"check", "outline", "friction"}
    if not argv or argv[0] not in cmds:
        argv = ["check"] + argv
    ap = argparse.ArgumentParser(prog="check_tree.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check")
    c.add_argument("root", nargs="?", default=".")
    c.add_argument("--json", action="store_true")
    c.add_argument("--strict", action="store_true", help="warnings fail too")
    c.add_argument("--limit", type=int, default=12, help="max findings shown per kind (text mode)")
    o = sub.add_parser("outline")
    o.add_argument("root", nargs="?", default=".")
    o.add_argument("--depth", type=int, default=1)
    o.add_argument("--files", action="store_true", help="print each step folder's file list instead")
    fr = sub.add_parser("friction")
    fr.add_argument("root", nargs="?", default=".")
    fr.add_argument("--map", required=True, help="JSON object {old_path: new_path}, repo-relative")
    fr.add_argument("--json", action="store_true")
    fr.add_argument("--exclude", action="append", default=[], help="glob of files not to report (history: changelog/**)")
    args = ap.parse_args(argv)
    if not os.path.isdir(args.root):
        print(f"not a directory: {args.root}", file=sys.stderr)
        return 2
    tree = load_tree(args.root)
    if args.cmd == "outline":
        sys.stdout.write(file_lists(tree) if args.files else outline(tree, args.depth))
        return 0
    if args.cmd == "friction":
        with open(args.map) as fh:
            mapping = json.load(fh)
        if isinstance(mapping, dict) and "moves" in mapping:
            mapping = {m["old"]: m["new"] for m in mapping["moves"]}
        refs = friction(tree, mapping, args.exclude)
        if args.json:
            json.dump({"version": VERSION, "root": tree.root, "references": refs}, sys.stdout, indent=1)
            print()
        else:
            by_cat: dict[str, int] = {}
            for r in refs:
                by_cat[r["category"]] = by_cat.get(r["category"], 0) + len(r["hits"])
            for r in refs:
                print(f"{r['category']:7} {r['file']} ({len(r['hits'])})")
                for h in r["hits"][:5]:
                    print(f"          {h['line']:>5}  {h['kind']:8} {h['text'][:110]}")
                if len(r["hits"]) > 5:
                    print(f"          ... {len(r['hits']) - 5} more")
            print("\n" + ", ".join(f"{k}: {v}" for k, v in sorted(by_cat.items())) + f"; {len(refs)} files")
        return 0
    findings = run_check(tree)
    fail = any(f.severity == "error" or (args.strict and f.severity == "warn") for f in findings)
    if args.json:
        json.dump({"version": VERSION, "root": tree.root, "files": len(tree.files), "dirs": len(tree.dirs),
                   "findings": [asdict(f) for f in findings]}, sys.stdout, indent=1)
        print()
    else:
        print_findings(findings, args.limit)
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
