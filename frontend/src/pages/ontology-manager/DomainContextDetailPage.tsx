import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, Outlet, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Pencil, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useConfirm } from "../../contexts/ConfirmContext";
import { Dialog, FormField } from "../../styles/design-system";
import {
  createDomainContextObject,
  deleteDomainContextObject,
  deleteDomainService,
  fetchContextRelations,
  fetchDomainContext,
  fetchDomainContexts,
  fetchDomainServices,
  updateDomainContext,
  updateDomainContextObject,
  type DomainContextObjectRef,
  type DomainContextRelationResponse,
  type DomainContextResponse,
  type DomainServiceResponse,
} from "../../data/externalServicesApi";
import {
  EntityViewField,
  EntityViewHeader,
  EntityViewLoading,
  EntityViewPanel,
  EntityViewShell,
} from "../shared/EntityViewShell";
import {
  DomainContextDetailCtx,
  useDomainContextDetail,
} from "./DomainContextDetailContext";
import { ExternalServiceFormDialog } from "./ExternalServiceFormDialog";
import "../ontology/ontology-admin.scss";
import "../catalog/external-services.scss";

export { DomainContextRelationsTab } from "./DomainContextRelationsTab";

export function DomainContextDetailPage() {
  const { t } = useTranslation("ontology");
  const { contextId = "" } = useParams();
  const confirm = useConfirm();
  const [context, setContext] = useState<DomainContextResponse | null>(null);
  const [services, setServices] = useState<DomainServiceResponse[]>([]);
  const [allContexts, setAllContexts] = useState<DomainContextResponse[]>([]);
  const [relations, setRelations] = useState<DomainContextRelationResponse[]>(
    [],
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [description, setDescription] = useState("");
  const [editing, setEditing] = useState<DomainServiceResponse | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  const load = useCallback(async () => {
    if (!contextId) return;
    setLoading(true);
    try {
      const [ctx, allServices, contexts, contextRelations] = await Promise.all([
        fetchDomainContext(contextId),
        fetchDomainServices(),
        fetchDomainContexts(),
        fetchContextRelations(contextId),
      ]);
      setContext(ctx);
      setServices(allServices.filter((row) => row.context_id === contextId));
      setAllContexts(contexts);
      setRelations(contextRelations);
      setDisplayName(ctx.display_name);
      setDescription(ctx.description ?? "");
    } catch (e: unknown) {
      toast.error(
        e instanceof Error ? e.message : t("editor.external.loadFailed"),
      );
    } finally {
      setLoading(false);
    }
  }, [contextId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const onSave = useCallback(async () => {
    if (!contextId) return;
    setSaving(true);
    try {
      const updated = await updateDomainContext(contextId, {
        display_name: displayName.trim(),
        description: description.trim() || undefined,
      });
      setContext(updated);
      toast.success(t("editor.external.contextSaved"));
    } catch (e: unknown) {
      toast.error(
        e instanceof Error ? e.message : t("editor.external.saveFailed"),
      );
    } finally {
      setSaving(false);
    }
  }, [contextId, description, displayName, t]);

  const openCreateService = useCallback(() => {
    setEditing(null);
    setFormOpen(true);
  }, []);

  const openEditService = useCallback((service: DomainServiceResponse) => {
    setEditing(service);
    setFormOpen(true);
  }, []);

  const onDeleteService = useCallback(
    async (service: DomainServiceResponse) => {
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
    },
    [confirm, load, t],
  );

  const value = useMemo(
    () =>
      context
        ? {
            context,
            contextId,
            services,
            allContexts,
            relations,
            domainObjects: context.domain_objects,
            displayName,
            setDisplayName,
            description,
            setDescription,
            saving,
            onSave,
            reload: load,
            openCreateService,
            openEditService,
            onDeleteService,
          }
        : null,
    [
      allContexts,
      context,
      contextId,
      description,
      displayName,
      load,
      onDeleteService,
      onSave,
      openCreateService,
      openEditService,
      relations,
      saving,
      services,
    ],
  );

  if (loading || !context || !value) {
    return <EntityViewLoading label={t("shared.loading")} />;
  }

  const base = `/domain-services/contexts/${contextId}`;

  return (
    <DomainContextDetailCtx.Provider value={value}>
      <EntityViewShell
        backTo="/domain-services"
        backLabel={t("editor.external.backToList")}
        title={context.display_name}
        meta={
          <>
            <code>{context.api_name}</code>
            {" · "}
            {t("editor.external.metaServices", {
              count: services.length,
            })}
            {" · "}
            {t("editor.external.metaDomainObjects", {
              count: context.domain_objects.length,
            })}
          </>
        }
        navItems={[
          { to: base, label: t("editor.external.tabOverview"), end: true },
          { to: `${base}/objects`, label: t("editor.external.tabDomainObjects") },
          { to: `${base}/services`, label: t("editor.external.tabServices") },
          {
            to: `${base}/relations`,
            label: t("editor.external.tabRelations"),
          },
          {
            to: `${base}/consumers`,
            label: t("editor.external.tabConsumers"),
          },
        ]}
      >
        <Outlet />
      </EntityViewShell>

      <ExternalServiceFormDialog
        open={formOpen}
        service={editing}
        contextId={contextId}
        onClose={() => setFormOpen(false)}
        onSaved={load}
      />
    </DomainContextDetailCtx.Provider>
  );
}

export function DomainContextOverviewTab() {
  const { t } = useTranslation("ontology");
  const {
    context,
    displayName,
    setDisplayName,
    description,
    setDescription,
    saving,
    onSave,
  } = useDomainContextDetail();

  return (
    <>
      <EntityViewHeader
        title={t("editor.external.tabOverview")}
        subtitle={t("editor.external.overviewSubtitle")}
        actions={
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void onSave()}
            disabled={saving || !displayName.trim()}
          >
            <Save size={16} aria-hidden />
            {saving ? t("shared.saving") : t("shared.save")}
          </button>
        }
      />
      <EntityViewPanel>
        <div className="entity-view__form">
          <EntityViewField label={t("editor.external.contextApiName")}>
            <input className="ds-control" value={context.api_name} disabled />
          </EntityViewField>
          <EntityViewField label={t("editor.external.contextDisplayName")}>
            <input
              className="ds-control"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </EntityViewField>
          <EntityViewField label={t("editor.external.contextVision")}>
            <textarea
              className="ds-control"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={4}
              placeholder={t("editor.external.contextVisionHint")}
            />
          </EntityViewField>
        </div>
      </EntityViewPanel>
    </>
  );
}

export function DomainContextObjectsTab() {
  const { t } = useTranslation("ontology");
  const confirm = useConfirm();
  const { contextId, domainObjects, reload } = useDomainContextDetail();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<DomainContextObjectRef | null>(null);
  const [name, setName] = useState("");
  const [objectDescription, setObjectDescription] = useState("");
  const [saving, setSaving] = useState(false);

  const openCreate = () => {
    setEditing(null);
    setName("");
    setObjectDescription("");
    setFormOpen(true);
  };

  const openEdit = (row: DomainContextObjectRef) => {
    setEditing(row);
    setName(row.name);
    setObjectDescription(row.description ?? "");
    setFormOpen(true);
  };

  const saveObject = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      if (editing) {
        await updateDomainContextObject(contextId, editing.id, {
          name: name.trim(),
          description: objectDescription.trim() || undefined,
        });
        toast.success(t("editor.external.domainObjectSaved"));
      } else {
        await createDomainContextObject(contextId, {
          name: name.trim(),
          description: objectDescription.trim() || undefined,
        });
        toast.success(t("editor.external.domainObjectCreated"));
      }
      setFormOpen(false);
      await reload();
    } catch (e: unknown) {
      toast.error(
        e instanceof Error ? e.message : t("editor.external.saveFailed"),
      );
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (row: DomainContextObjectRef) => {
    if (
      !(await confirm({
        title: t("editor.external.domainObjectDeleteTitle", { name: row.name }),
        message: t("editor.external.domainObjectDeleteConfirm"),
        confirmLabel: t("shared.delete"),
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await deleteDomainContextObject(contextId, row.id);
      toast.success(t("editor.external.domainObjectDeleted"));
      await reload();
    } catch (e: unknown) {
      toast.error(
        e instanceof Error ? e.message : t("editor.external.deleteFailed"),
      );
    }
  };

  return (
    <>
      <EntityViewHeader
        title={t("editor.external.tabDomainObjects")}
        subtitle={t("editor.external.domainObjectsSubtitle")}
        actions={
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus size={16} aria-hidden />
            {t("editor.external.addDomainObject")}
          </button>
        }
      />
      {domainObjects.length === 0 ? (
        <EntityViewPanel>
          <p className="page-subtitle">{t("editor.external.domainObjectsEmpty")}</p>
        </EntityViewPanel>
      ) : (
        <div className="ds-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>{t("editor.external.domainObjectName")}</th>
                <th>{t("editor.external.description")}</th>
                <th className="ds-table-actions">{t("shared.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {domainObjects.map((row) => (
                <tr key={row.id}>
                  <td>{row.name}</td>
                  <td className="ds-table-muted">
                    {row.description?.trim() || "—"}
                  </td>
                  <td className="ds-table-actions">
                    <div className="ds-table-btns">
                      <button
                        type="button"
                        onClick={() => openEdit(row)}
                        aria-label={t("shared.edit")}
                        title={t("shared.edit")}
                      >
                        <Pencil size={16} aria-hidden />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDelete(row)}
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

      <Dialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={
          editing
            ? t("editor.external.editDomainObject")
            : t("editor.external.addDomainObject")
        }
        size="md"
        closeDisabled={saving}
        closeAriaLabel={t("shared.close")}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setFormOpen(false)}
              disabled={saving}
            >
              {t("shared.cancel")}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void saveObject()}
              disabled={!name.trim() || saving}
            >
              {saving ? t("shared.saving") : t("shared.save")}
            </button>
          </>
        }
      >
        <FormField
          label={t("editor.external.domainObjectName")}
          hint={t("editor.external.domainObjectNameHint")}
        >
          <input
            className="ds-control"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("editor.external.domainObjectNamePlaceholder")}
          />
        </FormField>
        <FormField label={t("editor.external.description")}>
          <textarea
            className="ds-control"
            value={objectDescription}
            onChange={(e) => setObjectDescription(e.target.value)}
            rows={3}
          />
        </FormField>
      </Dialog>
    </>
  );
}

export function DomainContextServicesTab() {
  const { t } = useTranslation("ontology");
  const {
    services,
    openCreateService,
    openEditService,
    onDeleteService,
  } = useDomainContextDetail();

  return (
    <>
      <EntityViewHeader
        title={t("editor.external.tabServices")}
        subtitle={t("editor.external.servicesSubtitle")}
        actions={
          <button
            type="button"
            className="btn btn-primary"
            onClick={openCreateService}
          >
            <Plus size={16} aria-hidden />
            {t("editor.external.add")}
          </button>
        }
      />
      {services.length === 0 ? (
        <EntityViewPanel>
          <p className="page-subtitle">{t("editor.external.contextEmpty")}</p>
        </EntityViewPanel>
      ) : (
        <div className="ds-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>{t("editor.external.apiName")}</th>
                <th>{t("editor.external.displayName")}</th>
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
                        onClick={() => openEditService(service)}
                        aria-label={t("shared.edit")}
                        title={t("shared.edit")}
                      >
                        <Pencil size={16} aria-hidden />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteService(service)}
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
    </>
  );
}

export function DomainContextConsumersTab() {
  const { t } = useTranslation("ontology");
  const { services } = useDomainContextDetail();

  const consumers = useMemo(() => {
    const rows: {
      id: string;
      api_name: string;
      kind: "function" | "action";
      service_api_name: string;
    }[] = [];
    for (const service of services) {
      for (const user of service.used_by) {
        rows.push({
          id: user.id,
          api_name: user.api_name,
          kind: user.kind,
          service_api_name: service.api_name,
        });
      }
    }
    return rows.sort((a, b) => a.api_name.localeCompare(b.api_name));
  }, [services]);

  return (
    <>
      <EntityViewHeader
        title={t("editor.external.tabConsumers")}
        subtitle={t("editor.external.consumersSubtitle")}
      />
      {consumers.length === 0 ? (
        <EntityViewPanel>
          <p className="page-subtitle">{t("editor.external.consumersEmpty")}</p>
        </EntityViewPanel>
      ) : (
        <div className="ds-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>{t("editor.external.consumer")}</th>
                <th>{t("editor.external.consumerKind")}</th>
                <th>{t("editor.external.apiName")}</th>
              </tr>
            </thead>
            <tbody>
              {consumers.map((row) => (
                <tr key={`${row.kind}-${row.id}-${row.service_api_name}`}>
                  <td>
                    <Link
                      className="ds-table-link"
                      to={
                        row.kind === "action"
                          ? `/ontology-manager/action-types/${row.id}`
                          : `/function-editor/${row.id}`
                      }
                    >
                      {row.api_name}
                    </Link>
                  </td>
                  <td className="ds-table-muted">
                    {row.kind === "action"
                      ? t("editor.external.consumerAction")
                      : t("editor.external.consumerFunction")}
                  </td>
                  <td>
                    <span className="ontology-manager-list__api-link">
                      {row.service_api_name}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
