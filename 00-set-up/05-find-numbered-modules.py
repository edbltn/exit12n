"""Let `import store_votes` find `NN-store-votes.py` on sys.path (Purpose Tree convention v1.1, rule 6).

Run time: a one-line .pth file in the project's venv runs this file at interpreter start, so every
python, pytest and uvicorn in that venv can import numbered files by their name without the number.
Editors and type checkers can't run it, so `python 05-find-numbered-modules.py FOLDER...` also writes
`.python-names/<module>.py` symlinks for Pyright (`extraPaths`) and mypy (`mypy_path`).
Canonical copy: ~/.agents/skills/name-by-purpose/python/05-find-numbered-modules.py"""
import importlib.abc
import importlib.util
import os
import re
import sys


class FindNumberedModules(importlib.abc.MetaPathFinder):
    def find_spec(self, name, path=None, target=None):
        wanted = re.compile(r"^\d{2}-" + re.escape(name.rsplit(".", 1)[-1].replace("_", "-")) + r"\.py$")
        for folder in path or sys.path:
            try:
                entries = sorted(os.listdir(folder or "."))
            except OSError:
                continue
            for entry in entries:
                if wanted.match(entry):
                    return importlib.util.spec_from_file_location(name, os.path.join(folder or ".", entry))
        return None


if not any(type(f).__name__ == "FindNumberedModules" for f in sys.meta_path):
    sys.meta_path.append(FindNumberedModules())


def link_names(root: str, folders: list[str]) -> list[str]:
    """Editors and type checkers can't run the hook: give them .python-names/<module>.py symlinks."""
    out_dir = os.path.join(root, ".python-names")
    os.makedirs(out_dir, exist_ok=True)
    for old in os.listdir(out_dir):
        if os.path.islink(os.path.join(out_dir, old)):
            os.unlink(os.path.join(out_dir, old))
    made = []
    for folder in folders:
        for entry in sorted(os.listdir(os.path.join(root, folder))):
            m = re.match(r"^\d{2}-([a-z0-9-]+)\.py$", entry)
            if m:
                name = m.group(1).replace("-", "_") + ".py"
                os.symlink(os.path.join("..", folder, entry), os.path.join(out_dir, name))
                made.append(name)
    return made


if __name__ == "__main__":
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    print(link_names(here, sys.argv[1:]))
