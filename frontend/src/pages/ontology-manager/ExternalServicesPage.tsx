import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { Boxes, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ListPage, ResourceViewToggle } from "../../styles/design-system";
import {
  fetchDomainContextRelations,
  fetchDomainContexts,
  type DomainContextRelationResponse,
  type DomainContextResponse,
} from "../../data/externalServicesApi";
import { DomainContextFormDialog } from "./DomainContextFormDialog";
import { DomainContextMap } from "./DomainContextMap";
import "../ontology/ontology-admin.scss";
import "../catalog/external-services.scss";

type ViewMode = "card" | "graph";

/**
 * Home of Domain Services: bounded contexts as the subject.
 *
 * Cards list business boundaries; Map is a classic Context Map (regions of domain objects).
 */
export function ExternalServicesPage() {
  const { t } = useTranslation("ontology");
  const navigate = useNavigate();
  const [contexts, setContexts] = useState<DomainContextResponse[]>([]);
  const [relations, setRelations] = useState<DomainContextRelationResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [contextFormOpen, setContextFormOpen] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("card");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ctxRows, relRows] = await Promise.all([
        fetchDomainContexts(),
        fetchDomainContextRelations(),
      ]);
      setContexts(ctxRows);
      setRelations(relRows);
    } catch (e: unknown) {
      toast.error(
        e instanceof Error ? e.message : t("editor.external.loadFailed"),
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const cards = useMemo(() => {
    return [...contexts]
      .filter(
        (context) =>
          context.api_name !== "unassigned" || context.service_count > 0,
      )
      .sort((a, b) => {
        if (a.api_name === "unassigned") return 1;
        if (b.api_name === "unassigned") return -1;
        return a.display_name.localeCompare(b.display_name, "zh");
      });
  }, [contexts]);

  return (
    <>
      <ListPage
        title={t("editor.external.title")}
        subtitle={t("editor.external.pageSubtitle")}
        actions={
          <>
            {!loading ? (
              <ResourceViewToggle
                modes={["card", "graph"] as const}
                value={viewMode}
                onChange={setViewMode}
                labels={{
                  card: t("editor.external.viewCards"),
                  graph: t("editor.external.viewMap"),
                }}
              />
            ) : null}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setContextFormOpen(true)}
            >
              <Plus size={16} aria-hidden />
              {t("editor.external.addContext")}
            </button>
          </>
        }
      >
        {loading ? (
          <div className="ds-loading">
            <Loader2 size={32} className="ds-loading__spinner" aria-hidden />
            <p>{t("shared.loading")}</p>
          </div>
        ) : viewMode === "graph" ? (
          <DomainContextMap contexts={cards} relations={relations} />
        ) : cards.length === 0 ? (
          <EmptyState
            icon={<Boxes size={32} aria-hidden />}
            title={t("editor.external.emptyContexts")}
            description={t("editor.external.emptyContextsHint")}
            action={
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setContextFormOpen(true)}
              >
                <Plus size={16} aria-hidden />
                {t("editor.external.addContext")}
              </button>
            }
          />
        ) : (
          <div className="ds-resource-list-grid">
            {cards.map((context) => (
              <Link
                key={context.id}
                to={`/domain-services/contexts/${context.id}`}
                className="ds-resource-list-card"
              >
                <div className="ds-resource-list-card-top">
                  <div className="ds-resource-list-icon">
                    <Boxes size={28} strokeWidth={1.5} aria-hidden />
                  </div>
                </div>
                <h3>
                  {context.display_name}
                  <span className="domain-services-context__api">
                    {context.api_name}
                  </span>
                </h3>
                <p
                  className="ds-resource-list-desc"
                  title={context.description?.trim() || undefined}
                >
                  {context.description?.trim() ||
                    t("editor.external.contextNoVision")}
                </p>
                <div className="ds-resource-list-meta">
                  <span>
                    {t("editor.external.metaServices", {
                      count: context.service_count,
                    })}
                  </span>
                  <span>
                    {t("editor.external.metaDomainObjects", {
                      count: context.domain_object_count,
                    })}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </ListPage>

      <DomainContextFormDialog
        open={contextFormOpen}
        onClose={() => setContextFormOpen(false)}
        onSaved={async (context) => {
          await load();
          navigate(`/domain-services/contexts/${context.id}`);
        }}
      />
    </>
  );
}
