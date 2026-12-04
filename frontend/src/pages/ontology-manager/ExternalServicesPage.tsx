import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Loader2, Pencil, Plug, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "../../styles/design-system";
import { useConfirm } from "../../contexts/ConfirmContext";
import {
  deleteDomainService,
  fetchClusterOptions,
  fetchDomainServices,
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
  const [clusters, setClusters] = useState<K8sClusterOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<DomainServiceResponse | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [contextFormOpen, setContextFormOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rows, clusterRows] = await Promise.all([
        fetchDomainServices(),
        fetchClusterOptions(),
      ]);
      setServices(rows);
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

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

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
              onClick={openCreate}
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
        ) : services.length === 0 ? (
          <EmptyState
            icon={<Plug size={32} aria-hidden />}
            title={t("editor.external.empty")}
            description={t("editor.external.emptyHint")}
          />
        ) : (
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t("editor.external.apiName")}</th>
                  <th>{t("editor.external.displayName")}</th>
                  <th>{t("editor.external.context")}</th>
                  <th>{t("editor.external.target")}</th>
                  <th>{t("editor.external.usedBy")}</th>
                  <th className="ds-table-actions">{t("shared.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {services.map((service) => (
                  <tr key={service.id}>
                    <td>
                      <span className="ontology-manager-list__api-link">
                        {service.api_name}
                      </span>
                    </td>
                    <td>{service.display_name}</td>
                    <td className="ds-table-muted">{service.context_name}</td>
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
      </ListPage>

      <ExternalServiceFormDialog
        open={formOpen}
        service={editing}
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
