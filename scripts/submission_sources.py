"""Source files shared by the submission packer and the --current verifier."""
from pathlib import Path


SOURCE_DIRS = ("src", "public", "docs", "scripts", "tests", ".github")
# Only include the named tools and infrastructure files. Their neighbours can
# contain participant exports or local AWS configuration.
REQUIRED_FILES = (
    "tools/g11-order-timing.html", "infra/aws/telegram-webhook.py",
    "scripts/build-aws-release.py", "Dockerfile",
)
OTHER_FILES = (
    "README.md", "NOTICE.md", "AGENTS.md", "CLAUDE.md", "package.json", "package-lock.json",
    "next.config.ts", "tsconfig.json", "eslint.config.mjs", "postcss.config.mjs",
    ".gitignore", ".env.example", ".dockerignore", "CONTRIBUTING.md",
    ".agents/skills/kfc-team-development/SKILL.md",
    ".agents/skills/kfc-team-development/agents/openai.yaml",
    "infra/aws/bootstrap.sh", "infra/aws/build-template.py", "infra/aws/release.sh",
    "infra/aws/runtime-config.py", "infra/aws/stack.json", "infra/aws/target.example.json",
)


def source_files(root: Path) -> dict[str, Path]:
    """Map ZIP names to local source files, independently of the ZIP manifest."""
    root = root.resolve()
    entries = {}
    for name in REQUIRED_FILES + OTHER_FILES:
        path = root / name
        if path.is_file() and path.resolve() == path:
            entries[name] = path
        elif name in REQUIRED_FILES or path.is_symlink():
            raise ValueError(f"Missing or linked submission file: {name}")

    for directory in SOURCE_DIRS:
        for path in (root / directory).rglob("*"):
            if not path.is_file() or path.is_symlink():
                continue
            relative = path.relative_to(root)
            if "__pycache__" in relative.parts or any(part.startswith(".kfc-restore-") for part in relative.parts):
                continue
            if path.suffix == ".kfcbackup" or path.name in {
                "store.json", "session-secret", "admin-credentials.json", "admin-bootstrap.txt",
            }:
                continue
            if path.name.lower().startswith("g11-") and path.suffix.lower() in {".json", ".csv"}:
                continue
            if path.resolve() != path:
                raise ValueError(f"Linked submission path: {relative.as_posix()}")
            entries[relative.as_posix()] = path
    return entries
