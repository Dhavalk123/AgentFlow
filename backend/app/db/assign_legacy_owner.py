"""Explicit administrative CLI tool to inspect or assign unowned legacy records.

Usage:
    python -m app.db.assign_legacy_owner --email admin@example.com --dry-run
    python -m app.db.assign_legacy_owner --email admin@example.com --apply

Unowned legacy rows (`user_id IS NULL`) remain inaccessible to all ordinary users until
explicitly assigned via this CLI command. Never exposed as a public HTTP endpoint.
"""

import argparse
import sys
import psycopg
from .pool import require_database_url


def assign_legacy_records(
    *,
    target_email: str,
    apply: bool = False,
    database_url: str | None = None,
) -> dict[str, int]:
    """Counts or assigns all unowned legacy rows (`user_id IS NULL`) to target user email."""
    normalized_email = target_email.strip().lower()
    if not normalized_email:
        raise ValueError("Target user email cannot be empty.")

    dsn = database_url or require_database_url()
    with psycopg.connect(dsn, connect_timeout=10) as conn:
        with conn.transaction():
            user_row = conn.execute(
                "SELECT id, status FROM users WHERE LOWER(email) = %s LIMIT 1;",
                (normalized_email,),
            ).fetchone()
            if user_row is None:
                raise ValueError(f'No user found with email "{normalized_email}".')

            target_user_id = str(user_row[0])
            kb_count = int(
                conn.execute(
                    "SELECT COUNT(*) FROM knowledge_bases WHERE user_id IS NULL;"
                ).fetchone()[0]
            )
            run_count = int(
                conn.execute(
                    "SELECT COUNT(*) FROM workflow_runs WHERE user_id IS NULL;"
                ).fetchone()[0]
            )
            exec_count = int(
                conn.execute(
                    "SELECT COUNT(*) FROM execution_records WHERE user_id IS NULL;"
                ).fetchone()[0]
            )

            if apply:
                conn.execute(
                    "UPDATE knowledge_bases SET user_id = %s WHERE user_id IS NULL;",
                    (target_user_id,),
                )
                conn.execute(
                    "UPDATE workflow_runs SET user_id = %s WHERE user_id IS NULL;",
                    (target_user_id,),
                )
                conn.execute(
                    "UPDATE execution_records SET user_id = %s WHERE user_id IS NULL;",
                    (target_user_id,),
                )

    return {
        "knowledgeBases": kb_count,
        "workflowRuns": run_count,
        "executionRecords": exec_count,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Inspect or assign unowned legacy AgentFlow records to a user account."
    )
    parser.add_argument("--email", required=True, help="Target owner user email")
    group = parser.add_mutually_exclusive_group()
    group.add_argument(
        "--dry-run",
        action="store_true",
        help="Count unowned records without modifying the database (default).",
    )
    group.add_argument(
        "--apply",
        action="store_true",
        help="Assign all unowned (`user_id IS NULL`) legacy records to the specified user.",
    )
    args = parser.parse_args(argv)

    try:
        counts = assign_legacy_records(
            target_email=args.email,
            apply=bool(args.apply),
        )
    except Exception as exc:
        print(f"Legacy assignment failed: {exc}", file=sys.stderr)
        return 1

    action = "Assigned" if args.apply else "Found unowned legacy"
    print(
        f"{action} records -> knowledgeBases={counts['knowledgeBases']}, "
        f"workflowRuns={counts['workflowRuns']}, executionRecords={counts['executionRecords']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
