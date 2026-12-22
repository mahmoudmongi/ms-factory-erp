#!/usr/bin/env python3
"""Install the project's Claude Code and GPT-compatible skills at user level.

Copies the 27 Claude Code skills, the GPT-compatible
``machine-learning-engineer`` skill, and the five project-specific ERP skills
from ``.agents/skills/`` into ``~/.agents/skills/`` so they are available to
every project in this OpenHands environment. The project copies remain
authoritative for this repository.

After running, enable user skills in OpenHands settings:
  PATCH /api/settings
  {"agent_settings_diff":{"agent_context":{"load_user_skills":true}}}
"""

import argparse
import os
import shutil

SKILLS = [
    "react-patterns",
    "react-performance",
    "typescript-patterns",
    "vite-patterns",
    "webapp-testing",
    "supabase",
    "supabase-postgres-best-practices",
    "database-migrations",
    "inventory-demand-planning",
    "production-scheduling",
    "returns-reverse-logistics",
    "quality-nonconformance",
    "metric-reconciliation",
    "mle-workflow",
    "pytorch-patterns",
    "ml-adoption-playbook",
    "differential-review",
    "semgrep",
    "supply-chain-risk-auditor",
    "sharp-edges",
    "fp-check",
    "agentic-actions-auditor",
    "ui-ux-pro-max",
    "design-system",
    "make-interfaces-feel-better",
    "frontend-a11y",
    "i18n-sync",
    "machine-learning-engineer",
    "ms-factory-erp-architect",
    "ms-factory-supabase-expert",
    "ms-factory-accounting-expert",
    "ms-factory-inventory-expert",
    "ms-factory-ml-expert",
]

SOURCE = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "skills"))
TARGET = os.path.expanduser("~/.agents/skills")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--force", action="store_true", help="replace existing skill directories")
    args = parser.parse_args()

    os.makedirs(TARGET, exist_ok=True)
    installed = skipped = missing = 0
    ignore = shutil.ignore_patterns("__pycache__", "*.pyc", ".git")

    for name in SKILLS:
        source = os.path.join(SOURCE, name)
        target = os.path.join(TARGET, name)
        if not os.path.isdir(source):
            print(f"missing source: {name}")
            missing += 1
            continue
        if os.path.isdir(target):
            if not args.force:
                print(f"already installed: {name}")
                skipped += 1
                continue
            shutil.rmtree(target)
        shutil.copytree(source, target, symlinks=False, ignore=ignore)
        print(f"installed: {name}")
        installed += 1

    print(f"\ninstalled={installed} skipped={skipped} missing={missing} target={TARGET}")
    print(
        'Enable user skills: PATCH /api/settings '
        '{"agent_settings_diff":{"agent_context":{"load_user_skills":true}}}'
    )
    return 0 if missing == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
