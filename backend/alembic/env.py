import sys
from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

# Add backend to path for app imports
sys.path.insert(0, ".")

from app.config import settings
from app.database import Base
import app.models.agent_prompt  # noqa: F401 - register models with Base.metadata
import app.models.metric_rule  # noqa: F401 - register models with Base.metadata
import app.models.document  # noqa: F401 - register models with Base.metadata
import app.models.document_relationship  # noqa: F401 - register models with Base.metadata
import app.models.document_version  # noqa: F401 - register models with Base.metadata
import app.models.document_channel  # noqa: F401 - register models with Base.metadata
import app.models.article_channel  # noqa: F401 - register models with Base.metadata
import app.models.article  # noqa: F401 - register models with Base.metadata
import app.models.article_version  # noqa: F401 - register models with Base.metadata
import app.models.article_attachment  # noqa: F401 - register models with Base.metadata
import app.models.article_relationship  # noqa: F401 - register models with Base.metadata
import app.models.article_review  # noqa: F401 - register models with Base.metadata
import app.models.pipeline  # noqa: F401 - register models with Base.metadata
import app.models.api_model  # noqa: F401 - register models with Base.metadata
import app.models.api_provider  # noqa: F401 - register models with Base.metadata
import app.models.media_channel  # noqa: F401 - register models with Base.metadata
import app.models.media_asset  # noqa: F401 - register models with Base.metadata
import app.models.feature_toggle  # noqa: F401 - register models with Base.metadata
import app.models.knowledge_base  # noqa: F401 - register models with Base.metadata
import app.models.kb_document  # noqa: F401 - register models with Base.metadata
import app.models.kb_wiki_space  # noqa: F401 - register models with Base.metadata
import app.models.workforce_agent  # noqa: F401 - register models with Base.metadata
import app.models.workforce_skill  # noqa: F401 - register models with Base.metadata
import app.models.workforce_issue  # noqa: F401 - register models with Base.metadata
import app.models.semantic_model_query_run  # noqa: F401 - register models with Base.metadata
import app.models.faq  # noqa: F401 - register models with Base.metadata
import app.models.chunk  # noqa: F401 - register models with Base.metadata
import app.models.glossary  # noqa: F401 - register models with Base.metadata
import app.models.glossary_term  # noqa: F401 - register models with Base.metadata
import app.models.object_type  # noqa: F401 - register models with Base.metadata
import app.models.object_instance  # noqa: F401 - register models with Base.metadata
import app.models.link_type  # noqa: F401 - register models with Base.metadata
import app.models.link_instance  # noqa: F401 - register models with Base.metadata
import app.models.data_source  # noqa: F401 - register models with Base.metadata
import app.models.dataset  # noqa: F401 - register models with Base.metadata
import app.models.dataset_join  # noqa: F401 - register models with Base.metadata
import app.models.exploration  # noqa: F401 - register models with Base.metadata
import app.models.metric_run  # noqa: F401 - register models with Base.metadata
import app.models.audit_event  # noqa: F401 - register models with Base.metadata
import app.models.story  # noqa: F401 - register models with Base.metadata
import app.models.semantic_model  # noqa: F401 - register models with Base.metadata
import app.models.data_resource  # noqa: F401 - register models with Base.metadata
import app.models.semantic_model_dataset  # noqa: F401 - register models with Base.metadata
import app.models.semantic_model_field  # noqa: F401 - register models with Base.metadata
import app.models.dataset_column  # noqa: F401 - register models with Base.metadata
import app.models.dataset_ingest  # noqa: F401 - register models with Base.metadata
import app.models.dataset_profile  # noqa: F401 - register models with Base.metadata
import app.models.dataset_edit  # noqa: F401 - register models with Base.metadata
import app.models.quality_rule  # noqa: F401 - register models with Base.metadata
import app.models.metric_definition  # noqa: F401 - register models with Base.metadata
import app.models.connector  # noqa: F401 - register models with Base.metadata
import app.models.kubernetes_cluster  # noqa: F401 - register models with Base.metadata
import app.models.evaluation  # noqa: F401 - register models with Base.metadata
import app.models.evaluation_run  # noqa: F401 - register models with Base.metadata
import app.models.user  # noqa: F401 - register models with Base.metadata
import app.models.user_preference  # noqa: F401 - register models with Base.metadata
import app.models.user_api_key  # noqa: F401 - register models with Base.metadata
import app.models.oidc_identity  # noqa: F401 - register models with Base.metadata
import app.models.security_role  # noqa: F401 - register models with Base.metadata
import app.models.security_permission  # noqa: F401 - register models with Base.metadata
import app.models.access_group  # noqa: F401 - register models with Base.metadata
import app.models.resource_acl  # noqa: F401 - register models with Base.metadata
import app.models.wiki_models  # noqa: F401 - register models with Base.metadata
import app.models.agent_models  # noqa: F401 - register models with Base.metadata
import app.models.project  # noqa: F401 - register models with Base.metadata
import app.models.project_deploy_secret  # noqa: F401 - register models with Base.metadata
import app.models.agent_skill  # noqa: F401 - register models with Base.metadata
import app.models.user_git_credential  # noqa: F401 - register models with Base.metadata
import app.models.system_settings  # noqa: F401 - register models with Base.metadata
import app.models.knowledge_map  # noqa: F401 - register models with Base.metadata
import app.models.job_run_worker_log  # noqa: F401 - register models with Base.metadata
import app.models.scheduled_trigger  # noqa: F401 - register models with Base.metadata
import app.models.content_comment  # noqa: F401 - register models with Base.metadata
import app.models.ontology_function  # noqa: F401 - register models with Base.metadata
import app.models.external_service  # noqa: F401 - register models with Base.metadata
import app.models.domain_context  # noqa: F401 - register models with Base.metadata
import app.models.chamber  # noqa: F401 - register models with Base.metadata
import app.models.auth_session  # noqa: F401 - register models with Base.metadata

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
