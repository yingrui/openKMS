import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Loader2, Pencil, Plug, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "../../styles/design-system";
import { useConfirm } from "../../contexts/ConfirmContext";
import {
  deleteDomainService,
  fetchClusterOptions,
  fetchDomainContexts,
  fetchDomainServices,
  type DomainContextResponse,
  type DomainServiceResponse,
  type K8sClusterOption,
} from "../../data/externalServicesApi";
import { ExternalServiceFormDialog } from "./ExternalServiceFormDialog";
import { DomainContextFormDialog } from "./DomainContextFormDialog";
import { ListPage } from "../../styles/design-system";
import "../ontology/ontology-admin.scss";
import "../catalog/external-services.scss";

/**
 * The Domain Services the ontology may call — registered and governed with the rest of the ontology.
 *
 * Two consumers: a Function's `client.external("name")` and an **Action's webhook**. That makes it
 * integration configuration, not Function tooling, so it sits under Ontology Manager; the Function
 * Editor links here for the author who needs one while writing code.
 */
export function ExternalServicesPage() {
  const { t } = useTranslation("ontology");
  const confirm = useConfirm();
  const [services, setServices] = useState<DomainServiceResponse[]>([]);
  const [contexts, setContexts] = useState<DomainContextResponse[]>([]);
  const [clusters, setClusters] = useState<K8sClusterOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<DomainServiceResponse | null>(null);
  const [createContextId, setCreateContextId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [contextFormOpen, setContextFormOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rows, contextRows, clusterRows] = await Promise.all([
        fetchDomainServices(),
        fetchDomainContexts(),
        fetchClusterOptions(),
      ]);
      setServices(rows);
      setContexts(contextRows);
      setClusters(clusterRows);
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

  const openCreate = (contextId?: string) => {
    setEditing(null);
    setCreateContextId(contextId ?? null);
    setFormOpen(true);
  };

  const groups = useMemo(() => {
    const byContext = new Map<string, DomainServiceResponse[]>();
    for (const service of services) {
      const list = byContext.get(service.context_id) ?? [];
      list.push(service);
      byContext.set(service.context_id, list);
    }
    const known = new Set(contexts.map((context) => context.id));
    const rows = [...contexts];
    for (const [id, list] of byContext) {
      if (known.has(id)) continue;
      rows.push({
        id,
        api_name: id,
        display_name: list[0]?.context_name || id,
        service_count: list.length,
      });
    }
    return rows
      .filter(
        (context) =>
          context.api_name !== "unassigned" ||
          (byContext.get(context.id)?.length ?? 0) > 0,
      )
      .sort((a, b) => {
        if (a.api_name === "unassigned") return 1;
        if (b.api_name === "unassigned") return -1;
        return a.display_name.localeCompare(b.display_name, "zh");
      })
      .map((context) => ({
        context,
        services: byContext.get(context.id) ?? [],
      }));
  }, [contexts, services]);

  const openEdit = (service: DomainServiceResponse) => {
    setEditing(service);
    setFormOpen(true);
  };

  const onDelete = async (service: DomainServiceResponse) => {
    // Deleting a service that a Function's source mentions breaks that call, so say so first.
    const users = service.used_by.map((f) => f.api_name).join(", ");
    const message = users
      ? t("editor.external.deleteInUse", { functions: users })
      : t("editor.external.deleteConfirm", { name: service.api_name });
    if (
      !(await confirm({
        title: t("editor.external.deleteTitle", { name: service.api_name }),
        message,
        confirmLabel: t("shared.delete"),
        danger: service.used_by.length > 0,
      }))
    ) {
      return;
    }
    try {
      await deleteDomainService(service.id);
      toast.success(t("editor.external.deleted"));
      await load();
    } catch (e: unknown) {
      toast.error(
        e instanceof Error ? e.message : t("editor.external.deleteFailed"),
      );
    }
  };

  const clusterName = (id?: string | null) =>
    clusters.find((c) => c.id === id)?.name || (id ? id.slice(0, 8) : "—");

  return (
    <>
      <ListPage
        title={t("editor.external.title")}
        subtitle={t("editor.external.pageSubtitle")}
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setContextFormOpen(true)}
            >
              <Plus size={16} aria-hidden />
              {t("editor.external.addContext")}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => openCreate()}
            >
              <Plus size={16} aria-hidden />
              {t("editor.external.add")}
            </button>
          </>
        }
      >
        {loading ? (
          <div className="ds-loading">
            <Loader2 size={32} className="ds-loading__spinner" aria-hidden />
            <p>{t("shared.loading")}</p>
          </div>
        ) : groups.length === 0 ? (
          <EmptyState
            icon={<Plug size={32} aria-hidden />}
            title={t("editor.external.empty")}
            description={t("editor.external.emptyHint")}
          />
        ) : (
          <div className="domain-services-contexts">
            {groups.map(({ context, services: rows }) => (
              <section key={context.id}>
                <div className="domain-services-context__heading">
                  <h2 className="domain-services-context__title">
                    {context.display_name}
                    <span className="domain-services-context__api">
                      {context.api_name}
                    </span>
                  </h2>
                  {context.description ? (
                    <p className="domain-services-context__description">
                      {context.description}
                    </p>
                  ) : null}
                </div>
                {rows.length === 0 ? (
                  <p className="domain-services-context__empty">
                    {t("editor.external.contextEmpty")}
                  </p>
                ) : (
                  <div className="ds-table-wrap">
                    <table className="ds-table">
                      <thead>
                        <tr>
                          <th>{t("editor.external.apiName")}</th>
                          <th>{t("editor.external.displayName")}</th>
                          <th>{t("editor.external.target")}</th>
                          <th>{t("editor.external.usedBy")}</th>
                          <th className="ds-table-actions">{t("shared.actions")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((service) => (
                          <tr key={service.id}>
                            <td>
                              <span className="ontology-manager-list__api-link">
                                {service.api_name}
                              </span>
                            </td>
                            <td>{service.display_name}</td>
                            <td className="ds-table-muted">
                              {service.kind === "k8s_service"
                                ? `${clusterName(service.cluster_id)}:${service.namespace}/${service.service}:${service.port}${service.base_path || ""}`
                                : (service.base_url || "—") + (service.base_path || "")}
                            </td>
                            <td>
                              {service.used_by.length === 0 ? (
                                <span className="ds-table-muted">
                                  {t("editor.external.usedByNone")}
                                </span>
                              ) : (
                                service.used_by.map((fn, i) => (
                                  <span key={fn.id}>
                                    {i > 0 ? ", " : ""}
                                    <Link
                                      className="ds-table-link"
                                      to={
                                        fn.kind === "action"
                                          ? `/ontology-manager/action-types/${fn.id}`
                                          : `/function-editor/${fn.id}`
                                      }
                                    >
                                      {fn.api_name}
                                    </Link>
                                  </span>
                                ))
                              )}
                            </td>
                            <td className="ds-table-actions">
                              <div className="ds-table-btns">
                                <button
                                  type="button"
                                  onClick={() => openEdit(service)}
                                  aria-label={t("shared.edit")}
                                  title={t("shared.edit")}
                                >
                                  <Pencil size={16} aria-hidden />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void onDelete(service)}
                                  aria-label={t("shared.delete")}
                                  title={t("shared.delete")}
                                >
                                  <Trash2 size={16} aria-hidden />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ))}
          </div>
        )}
      </ListPage>

      <ExternalServiceFormDialog
        open={formOpen}
        service={editing}
        contextId={createContextId}
        onClose={() => setFormOpen(false)}
        onSaved={load}
      />
      <DomainContextFormDialog
        open={contextFormOpen}
        onClose={() => setContextFormOpen(false)}
        onSaved={async () => {
          await load();
        }}
      />
    </>
  );
}
