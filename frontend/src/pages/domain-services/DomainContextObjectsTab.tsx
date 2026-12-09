import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useConfirm } from "../../contexts/ConfirmContext";
import { CheckRow, Dialog, FormField } from "../../styles/design-system";
import {
  createDomainContextObject,
  createDomainObjectAssociation,
  deleteDomainContextObject,
  deleteDomainObjectAssociation,
  updateDomainContextObject,
  type DomainContextObjectAssociationRef,
  type DomainContextObjectRef,
} from "../../data/externalServicesApi";
import {
  EntityViewHeader,
  EntityViewPanel,
} from "../shared/EntityViewShell";
import { useDomainContextDetail } from "./DomainContextDetailContext";
import "./domain-services.scss";

export function DomainContextObjectsTab() {
  const { t } = useTranslation("ontology");
  const confirm = useConfirm();
  const { contextId, domainObjects, associations, reload } =
    useDomainContextDetail();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<DomainContextObjectRef | null>(null);
  const [name, setName] = useState("");
  const [objectDescription, setObjectDescription] = useState("");
  const [isRoot, setIsRoot] = useState(false);
  const [saving, setSaving] = useState(false);
  const [assocOpen, setAssocOpen] = useState(false);
  const [assocName, setAssocName] = useState("");
  const [assocFrom, setAssocFrom] = useState("");
  const [assocTo, setAssocTo] = useState("");
  const [assocDescription, setAssocDescription] = useState("");
  const [assocSaving, setAssocSaving] = useState(false);

  const openCreate = () => {
    setEditing(null);
    setName("");
    setObjectDescription("");
    setIsRoot(false);
    setFormOpen(true);
  };

  const openEdit = (row: DomainContextObjectRef) => {
    setEditing(row);
    setName(row.name);
    setObjectDescription(row.description ?? "");
    setIsRoot(Boolean(row.is_root));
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
          is_root: isRoot,
        });
        toast.success(t("editor.external.domainObjectSaved"));
      } else {
        await createDomainContextObject(contextId, {
          name: name.trim(),
          description: objectDescription.trim() || undefined,
          is_root: isRoot,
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

  const saveAssociation = async () => {
    if (!assocName.trim() || !assocFrom || !assocTo) return;
    setAssocSaving(true);
    try {
      await createDomainObjectAssociation(contextId, {
        from_object_id: assocFrom,
        to_object_id: assocTo,
        name: assocName.trim(),
        description: assocDescription.trim() || undefined,
      });
      toast.success(t("editor.external.associationCreated"));
      setAssocOpen(false);
      setAssocName("");
      setAssocFrom("");
      setAssocTo("");
      setAssocDescription("");
      await reload();
    } catch (e: unknown) {
      toast.error(
        e instanceof Error ? e.message : t("editor.external.saveFailed"),
      );
    } finally {
      setAssocSaving(false);
    }
  };

  const onDeleteAssociation = async (row: DomainContextObjectAssociationRef) => {
    if (
      !(await confirm({
        title: t("editor.external.associationDeleteTitle", { name: row.name }),
        message: t("editor.external.associationDeleteConfirm"),
        confirmLabel: t("shared.delete"),
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await deleteDomainObjectAssociation(contextId, row.id);
      toast.success(t("editor.external.associationDeleted"));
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
                <th>{t("editor.external.domainObjectRole")}</th>
                <th>{t("editor.external.description")}</th>
                <th className="ds-table-actions">{t("shared.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {domainObjects.map((row) => (
                <tr key={row.id}>
                  <td>{row.name}</td>
                  <td>
                    {row.is_root ? (
                      t("editor.external.domainObjectRoot")
                    ) : (
                      <span className="ds-table-muted">—</span>
                    )}
                  </td>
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

      <EntityViewHeader
        title={t("editor.external.associationsTitle")}
        subtitle={t("editor.external.associationsSubtitle")}
        actions={
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setAssocOpen(true)}
            disabled={domainObjects.length < 1}
          >
            <Plus size={16} aria-hidden />
            {t("editor.external.addAssociation")}
          </button>
        }
      />
      {associations.length === 0 ? (
        <EntityViewPanel>
          <p className="page-subtitle">{t("editor.external.associationsEmpty")}</p>
        </EntityViewPanel>
      ) : (
        <div className="ds-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>{t("editor.external.associationName")}</th>
                <th>{t("editor.external.associationFrom")}</th>
                <th>{t("editor.external.associationTo")}</th>
                <th>{t("editor.external.description")}</th>
                <th className="ds-table-actions">{t("shared.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {associations.map((row) => (
                <tr key={row.id}>
                  <td>{row.name}</td>
                  <td>{row.from_object_name}</td>
                  <td>{row.to_object_name}</td>
                  <td className="ds-table-muted">
                    {row.description?.trim() || "—"}
                  </td>
                  <td className="ds-table-actions">
                    <div className="ds-table-btns">
                      <button
                        type="button"
                        onClick={() => void onDeleteAssociation(row)}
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
        <CheckRow
          checked={isRoot}
          onChange={setIsRoot}
          title={t("editor.external.domainObjectRoot")}
          hint={t("editor.external.domainObjectRootHint")}
        />
      </Dialog>

      <Dialog
        open={assocOpen}
        onClose={() => setAssocOpen(false)}
        title={t("editor.external.addAssociation")}
        size="md"
        closeDisabled={assocSaving}
        closeAriaLabel={t("shared.close")}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setAssocOpen(false)}
              disabled={assocSaving}
            >
              {t("shared.cancel")}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void saveAssociation()}
              disabled={
                !assocName.trim() || !assocFrom || !assocTo || assocSaving
              }
            >
              {assocSaving ? t("shared.saving") : t("shared.save")}
            </button>
          </>
        }
      >
        <FormField
          label={t("editor.external.associationName")}
          hint={t("editor.external.associationNameHint")}
        >
          <input
            className="ds-control"
            value={assocName}
            onChange={(e) => setAssocName(e.target.value)}
            placeholder={t("editor.external.associationNamePlaceholder")}
          />
        </FormField>
        <FormField label={t("editor.external.associationFrom")}>
          <select
            className="ds-control"
            value={assocFrom}
            onChange={(e) => setAssocFrom(e.target.value)}
          >
            <option value="">{t("editor.external.associationPickObject")}</option>
            {domainObjects.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label={t("editor.external.associationTo")}>
          <select
            className="ds-control"
            value={assocTo}
            onChange={(e) => setAssocTo(e.target.value)}
          >
            <option value="">{t("editor.external.associationPickObject")}</option>
            {domainObjects.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label={t("editor.external.description")}>
          <textarea
            className="ds-control"
            value={assocDescription}
            onChange={(e) => setAssocDescription(e.target.value)}
            rows={3}
          />
        </FormField>
      </Dialog>
    </>
  );
}
