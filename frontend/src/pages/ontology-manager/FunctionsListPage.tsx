import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Code2, ExternalLink, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ListPage } from "../../styles/design-system";
import {
  fetchObjectTypes,
  type ObjectTypeResponse,
} from "../../data/ontologyApi";
import { useOntologyFunctionsList } from "../function-editor/useOntologyFunctionsList";
import "../../styles/ontology-admin.scss";

function statusBadgeClass(status: string): string {
  const normalized = status.toLowerCase();
  if (normalized === "active" || normalized === "published") {
    return "ontology-status-badge ontology-status-badge--active";
  }
  return "ontology-status-badge";
}

export function FunctionsListPage() {
  const { t } = useTranslation("ontology");
  const { items, loading } = useOntologyFunctionsList();
  const [objectTypes, setObjectTypes] = useState<ObjectTypeResponse[]>([]);

  useEffect(() => {
    void fetchObjectTypes({ includeHidden: true })
      .then((res) => setObjectTypes(res.items))
      .catch((e: unknown) => {
        toast.error(e instanceof Error ? e.message : t("functions.loadFailed"));
      });
  }, [t]);

  const objectTypeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const ot of objectTypes) map.set(ot.id, ot.name);
    return map;
  }, [objectTypes]);

  return (
    <>
      <ListPage
        title={t("functions.title")}
        subtitle={t("functions.subtitle")}
        actions={
          <Link to="/function-editor/new" className="btn btn-primary">
            <Plus size={16} aria-hidden />
            {t("functions.createInEditor")}
          </Link>
        }
      >
        {loading ? (
          <div className="ds-loading">
            <Loader2 size={32} className="ds-loading__spinner" aria-hidden />
            <p>{t("shared.loading")}</p>
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Code2 size={32} aria-hidden />}
            title={t("functions.emptyList")}
            action={
              <Link to="/function-editor/new" className="btn btn-primary">
                <Plus size={16} aria-hidden />
                {t("functions.createInEditor")}
              </Link>
            }
          />
        ) : (
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t("functions.apiName")}</th>
                  <th>{t("functions.displayName")}</th>
                  <th>{t("functions.objectType")}</th>
                  <th>{t("functions.publishedVersion")}</th>
                  <th>{t("functions.latestVersion")}</th>
                  <th>{t("functions.status")}</th>
                  <th className="ds-table-actions">{t("shared.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((fn) => (
                  <tr key={fn.id}>
                    <td>
                      <Link
                        to={`/ontology-manager/functions/${fn.id}`}
                        className="ontology-manager-list__api-link"
                      >
                        {fn.api_name}
                      </Link>
                    </td>
                    <td>{fn.display_name}</td>
                    <td className="ds-table-muted">
                      {fn.object_type_id
                        ? (objectTypeNameById.get(fn.object_type_id) ??
                          fn.object_type_id)
                        : "—"}
                    </td>
                    <td className="ds-table-muted">
                      {fn.published_version ?? "—"}
                    </td>
                    <td className="ds-table-muted">
                      {fn.latest_version ?? "—"}
                    </td>
                    <td>
                      <span className={statusBadgeClass(fn.status)}>
                        {fn.status}
                      </span>
                    </td>
                    <td className="ds-table-actions">
                      <div className="ds-table-btns">
                        <Link
                          to={`/function-editor/${fn.id}`}
                          className="ds-table-icon-link"
                          title={t("functions.openInEditor")}
                          aria-label={t("functions.openInEditor")}
                        >
                          <ExternalLink size={16} aria-hidden />
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ListPage>
    </>
  );
}
