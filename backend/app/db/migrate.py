from pathlib import Path
import sys
import psycopg
from .pool import require_database_url

MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "migrations"


def apply_migrations(database_url: str | None = None) -> list[str]:
    """Applies pending SQL migrations in filename order inside transactions."""
    dsn = database_url or require_database_url()
    migration_files = sorted(MIGRATIONS_DIR.glob("*.sql"))
    applied_now: list[str] = []

    with psycopg.connect(dsn, connect_timeout=10) as conn:
        with conn.transaction():
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS schema_migrations (
                    version TEXT PRIMARY KEY,
                    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                );
                """
            )

        rows = conn.execute("SELECT version FROM schema_migrations;").fetchall()
        already_applied = {row[0] for row in rows}

        for sql_file in migration_files:
            version = sql_file.name
            if version in already_applied:
                continue

            sql_content = sql_file.read_text(encoding="utf-8")
            with conn.transaction():
                conn.execute(sql_content)  # type: ignore[arg-type]
                conn.execute(
                    "INSERT INTO schema_migrations (version) VALUES (%s);",
                    (version,),
                )
            applied_now.append(version)

    return applied_now


def main() -> int:
    try:
        applied = apply_migrations()
    except Exception as exc:
        print(f"Migration failed: {type(exc).__name__}", file=sys.stderr)
        return 1

    if applied:
        print(f"Applied migrations: {', '.join(applied)}")
    else:
        print("Database schema is already up to date.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
