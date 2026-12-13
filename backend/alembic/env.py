import sys
from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

# Add backend to path for app imports
sys.path.insert(0, ".")

from app.config import settings
from app.database import Base

# Registers every model with `Base.metadata`; autogenerate sees what this import pulls in.
import app.models  # noqa: F401

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata

# Use database URL from app config
config.set_main_option("sqlalchemy.url", settings.database_url_sync)

# Tables this schema does not own: created at runtime by the job queue and the LangGraph checkpointer, then left in
# the database. Autogenerate would otherwise propose dropping them — a migration that deletes the agent's session
# state is not a schema change, it is data loss with a version number.
EXCLUDE_TABLES = {
    "procrastinate_jobs",
    "procrastinate_events",
    "procrastinate_periodic_defers",
    "procrastinate_workers",
    "checkpoints",
    "checkpoint_blobs",
    "checkpoint_writes",
    "checkpoint_migrations",
}

# Indexes that a migration created with raw SQL or with a shape metadata cannot express (GIN, partial unique). They
# are not missing from the models by accident — autogenerate cannot see them there, so every probe proposes dropping
# them. Silence them here rather than losing them to a "cleanup" migration.
EXCLUDE_INDEXES = {
    "ix_agent_prompts_kb",
    "uq_agent_prompts_version",
    "uq_agent_prompts_one_published",
    "ix_chunks_doc_metadata",
    "ix_faqs_doc_metadata",
    "ix_content_comments_resource_lookup",
    "uq_datasets_table_identity",
    "uq_document_versions_document_version",
    "ix_evaluation_run_items_evaluation_dataset_item_id",
    "ix_evaluation_runs_evaluation_created",
}


def include_name(name, type_, parent_names):
    if type_ == "table" and name in EXCLUDE_TABLES:
        return False
    if type_ == "index" and name in EXCLUDE_INDEXES:
        return False
    return True


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode."""
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        include_name=include_name,
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode."""
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    with connectable.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            include_name=include_name,
        )

        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
