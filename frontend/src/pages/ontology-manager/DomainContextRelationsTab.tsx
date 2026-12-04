import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useConfirm } from "../../contexts/ConfirmContext";
import { Dialog, FormField } from "../../styles/design-system";
import {
  createDomainContextRelation,
  deleteDomainContextRelation,
  type DomainContextRelationKind,
  type DomainContextRelationResponse,
} from "../../data/externalServicesApi";
import {
  EntityViewHeader,
  EntityViewPanel,
} from "../shared/EntityViewShell";
import { useDomainContextDetail } from "./DomainContextDetailContext";
import "../catalog/external-services.scss";

const RELATION_KINDS: DomainContextRelationKind[] = [
  "partnership",
  "shared_kernel",
  "upstream_downstream",
  "customer_supplier",
];

const SYMMETRIC_KINDS = new Set<DomainContextRelationKind>([
  "partnership",
  "shared_kernel",
]);

export function DomainContextRelationsTab() {
  const { t } = useTranslation("ontology");
  const confirm = useConfirm();
  const { context, contextId, allContexts, relations, reload, services } =
    useDomainContextDetail();
  const [formOpen, setFormOpen] = useState(false);
  const [kind, setKind] =
    useState<DomainContextRelationKind>("upstream_downstream");
  const [otherId, setOtherId] = useState("");
  const [relDescription, setRelDescription] = useState("");
  const [saving, setSaving] = useState(false);

  const otherContexts = useMemo(
    () =>
      allContexts
        .filter((c) => c.id !== contextId && c.api_name !== "unassigned")
        .sort((a, b) => a.display_name.localeCompare(b.display_name, "zh")),
    [allContexts, contextId],
  );

  const hasCrossBoundaryUse = services.some((s) => s.used_by.length > 0);

  const saveRelation = async () => {
    if (!otherId) return;
    setSaving(true);
    try {
      await createDomainContextRelation({
        kind,
        from_context_id: contextId,
        to_context_id: otherId,
        description: relDescription.trim() || undefined,
      });
      toast.success(t("editor.external.relationCreated"));
      setFormOpen(false);
      setOtherId("");
      setRelDescription("");
      await reload();
    } catch (e: unknown) {
      toast.error(
        e instanceof Error ? e.message : t("editor.external.saveFailed"),
      );
    } finally {
      setSaving(false);
    }
  };

  const onDeleteRelation = async (row: DomainContextRelationResponse) => {
    if (
      !(await confirm({
        title: t("editor.external.relationDeleteTitle"),
        message: t("editor.external.relationDeleteConfirm"),
        confirmLabel: t("shared.delete"),
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await deleteDomainContextRelation(row.id);
      toast.success(t("editor.external.relationDeleted"));
      await reload();
    } catch (e: unknown) {
      toast.error(
        e instanceof Error ? e.message : t("editor.external.deleteFailed"),
      );
    }
  };

  const partnerLabel = (row: DomainContextRelationResponse) =>
    row.from_context_id === contextId
      ? row.to_context_name
      : row.from_context_name;

  const directionLabel = (row: DomainContextRelationResponse) => {
    if (SYMMETRIC_KINDS.has(row.kind)) {
      return t("editor.external.relationSymmetric");
    }
    if (row.from_context_id === contextId) {
      return t("editor.external.relationUpstreamOf");
    }
    return t("editor.external.relationDownstreamOf");
  };

  return (
    <>
      <EntityViewHeader
        title={t("editor.external.tabRelations")}
        subtitle={t("editor.external.relationsSubtitle")}
        actions={
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setFormOpen(true)}
            disabled={otherContexts.length === 0}
          >
            <Plus size={16} aria-hidden />
            {t("editor.external.addRelation")}
          </button>
        }
      />
      {hasCrossBoundaryUse ? (
        <EntityViewPanel>
          <p className="page-subtitle">{t("editor.external.relationsHint")}</p>
        </EntityViewPanel>
      ) : null}
      {relations.length === 0 ? (
        <EntityViewPanel>
          <p className="page-subtitle">{t("editor.external.relationsEmpty")}</p>
        </EntityViewPanel>
      ) : (
        <div className="ds-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>{t("editor.external.relationKindLabel")}</th>
                <th>{t("editor.external.relationPartner")}</th>
                <th>{t("editor.external.relationDirection")}</th>
                <th>{t("editor.external.description")}</th>
                <th className="ds-table-actions">{t("shared.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {relations.map((row) => (
                <tr key={row.id}>
                  <td>{t(`editor.external.relationKind.${row.kind}`)}</td>
                  <td>
                    <Link
                      className="ds-table-link"
                      to={`/domain-services/contexts/${
                        row.from_context_id === contextId
                          ? row.to_context_id
                          : row.from_context_id
                      }`}
                    >
                      {partnerLabel(row)}
                    </Link>
                  </td>
                  <td className="ds-table-muted">{directionLabel(row)}</td>
                  <td className="ds-table-muted">
                    {row.description?.trim() || "—"}
                  </td>
                  <td className="ds-table-actions">
                    <div className="ds-table-btns">
                      <button
                        type="button"
                        onClick={() => void onDeleteRelation(row)}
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
        title={t("editor.external.addRelation")}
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
              onClick={() => void saveRelation()}
              disabled={!otherId || saving}
            >
              {saving ? t("shared.saving") : t("shared.save")}
            </button>
          </>
        }
      >
        <FormField label={t("editor.external.relationKindLabel")}>
          <select
            className="ds-control"
            value={kind}
            onChange={(e) =>
              setKind(e.target.value as DomainContextRelationKind)
            }
          >
            {RELATION_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`editor.external.relationKind.${k}`)}
              </option>
            ))}
          </select>
        </FormField>
        <FormField
          label={
            SYMMETRIC_KINDS.has(kind)
              ? t("editor.external.relationPartner")
              : t("editor.external.relationDownstream")
          }
          hint={
            SYMMETRIC_KINDS.has(kind)
              ? undefined
              : t("editor.external.relationFromHint", {
                  name: context.display_name,
                })
          }
        >
          <select
            className="ds-control"
            value={otherId}
            onChange={(e) => setOtherId(e.target.value)}
          >
            <option value="">{t("editor.external.relationPickContext")}</option>
            {otherContexts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.display_name} ({c.api_name})
              </option>
            ))}
          </select>
        </FormField>
        <FormField label={t("editor.external.description")}>
          <textarea
            className="ds-control"
            value={relDescription}
            onChange={(e) => setRelDescription(e.target.value)}
            rows={3}
          />
        </FormField>
      </Dialog>
    </>
  );
}
