"""Inspect or hand off a checkout using only the invoking session's identity."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import command as cli
from domain.context import session


def main(argv: list[str]) -> int:
    parser = cli.ArgParser(description=__doc__)
    parser.add_argument("action", choices=("status", "claim", "release"))
    parser.add_argument("--repo", required=True, type=Path, help="exact checkout root")
    args = parser.parse_args(argv)
    root = args.repo.resolve()
    if not (root / ".git").exists():
        parser.error(f"expected a checkout root: {root}")
    identity = session.current_identity()
    try:
        if args.action != "status":
            if not identity.session_id:
                parser.error("the invoking harness must provide its session identity")
            if args.action == "claim":
                ok = session.acquire(root, identity.session_id, "", harness=identity.harness)
            else:
                ok = session.release(root, identity.session_id, harness=identity.harness)
            if not ok:
                print(f"cannot {args.action} checkout {root} for this session", file=sys.stderr)
                return 1
        print(json.dumps({"checkout": str(root), "owner": session.active_owner(root)}))
        return 0
    except (ValueError, OSError) as error:
        print(f"checkout ownership unavailable for {root}: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
