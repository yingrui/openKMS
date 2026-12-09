import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { BookOpen, Plus, Trash2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { ErrorBanner } from "../../components/ErrorBanner";
import {
  CARD_PREVIEW_LIMIT,
  LIST_PAGE_SIZE_DEFAULT,
  useStoredViewMode,
  type CardListViewMode,
} from "../../hooks/useStoredViewMode";
import {
  Dialog,
  ListPage,
  FormField,
  Pagination,
  ResourceViewToggle,
} from "../../styles/design-system";
import {
  fetchWikiSpaces,
  createWikiSpace,
  deleteWikiSpace,
  updateWikiSpace,
  type WikiSpaceResponse,
} from "../../data/wikiSpacesApi";
import { Loading } from "../../styles/design-system";

const VIEW_STORAGE_KEY = "wiki-spaces-list-view";

export function WikiSpaceList() {
  const { t } = useTranslation("explore");
  const { t: tc } = useTranslation("common");
  const [viewMode, setViewMode] = useStoredViewMode<CardListViewMode>(
    VIEW_STORAGE_KEY,
    "card",
  );
  const [spaces, setSpaces] = useState<WikiSpaceResponse[]>([]);
  const [total, setTotal] = useState(0);
  const [listPage, setListPage] = useState(0);
  const [listPageSize, setListPageSize] = useState(LIST_PAGE_SIZE_DEFAULT);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [editSp, setEditSp] = useState<WikiSpaceResponse | null>(null);
  const [formName, setFormName] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [saving, setSaving] = useState(false);

  const isCardView = viewMode === "card";
  const fetchLimit = isCardView ? CARD_PREVIEW_LIMIT : listPageSize;
  const fetchOffset = isCardView ? 0 : listPage * listPageSize;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchWikiSpaces({
        limit: fetchLimit,
        offset: fetchOffset,
      });
      setSpaces(data.items);
      setTotal(data.total);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t("wiki.toastLoadFailed"));
      setSpaces([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [fetchLimit, fetchOffset, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (isCardView) return;
    const maxPage = Math.max(0, Math.ceil(total / listPageSize) - 1);
    if (listPage > maxPage) setListPage(maxPage);
  }, [total, listPageSize, listPage, isCardView]);

  const switchView = (mode: CardListViewMode) => {
    setViewMode(mode);
    setListPage(0);
  };

  const handleCreate = async () => {
    if (!formName.trim()) return;
    setSaving(true);
    try {
      await createWikiSpace({
        name: formName.trim(),
        description: formDesc.trim() || undefined,
      });
      setShowCreate(false);
      setFormName("");
      setFormDesc("");
      toast.success(t("wiki.toastCreated"));
      setListPage(0);
      void load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t("shared.createFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = async () => {
    if (!editSp || !formName.trim()) return;
    setSaving(true);
    try {
      await updateWikiSpace(editSp.id, {
        name: formName.trim(),
        description: formDesc.trim() || undefined,
      });
      setEditSp(null);
      setFormName("");
      setFormDesc("");
      toast.success(t("wiki.toastUpdated"));
      void load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t("shared.updateFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (sp: WikiSpaceResponse, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm(t("wiki.deleteConfirm", { name: sp.name }))) return;
    try {
      await deleteWikiSpace(sp.id);
      toast.success(t("wiki.toastDeleted"));
      void load();
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : t("shared.deleteFailed"),
      );
    }
  };

  const openEdit = (sp: WikiSpaceResponse, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setEditSp(sp);
    setFormName(sp.name);
    setFormDesc(sp.description || "");
  };

  const closeDialog = () => {
    setShowCreate(false);
    setEditSp(null);
    setFormName("");
    setFormDesc("");
  };

  return (
    <ListPage
      title={t("wiki.title")}
      subtitle={t("wiki.subtitle")}
      actions={
        <>
          {!loading ? (
            <ResourceViewToggle
              modes={["card", "list"]}
              value={viewMode}
              onChange={switchView}
            />
          ) : null}
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setShowCreate(true);
              setFormName("");
              setFormDesc("");
            }}
          >
            <Plus size={18} />
            <span>{t("wiki.newSpace")}</span>
          </button>
        </>
      }
    >
      {error && (
        <ErrorBanner message={error} onDismiss={() => setError(null)} />
      )}

      {loading && (
        <Loading label={t("shared.loading")} inline />
      )}

      {!loading && total === 0 && (
        <div className="ds-resource-list-empty">
          <BookOpen size={48} strokeWidth={1} />
          <p>{t("wiki.empty")}</p>
        </div>
      )}

      {!loading && total > 0 && isCardView && total > spaces.length ? (
        <p className="ds-card-preview-hint">
          {tc("cardPreviewHint", { shown: spaces.length, total })}
          <button type="button" onClick={() => switchView("list")}>
            {tc("viewAllInList")}
          </button>
        </p>
      ) : null}

      {!loading && total > 0 && isCardView ? (
        <div className="ds-resource-list-grid">
          {spaces.map((sp) => (
            <Link
              key={sp.id}
              to={`/wikis/${sp.id}/pages/graph`}
              className="ds-resource-list-card"
            >
              <div className="ds-resource-list-card-top">
                <div className="ds-resource-list-icon">
                  <BookOpen size={28} strokeWidth={1.5} />
                </div>
                <div className="ds-resource-list-card-actions">
                  <button
                    type="button"
                    title={t("shared.edit")}
                    aria-label={t("shared.edit")}
                    onClick={(e) => openEdit(sp, e)}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    type="button"
                    title={t("shared.delete")}
                    aria-label={t("shared.delete")}
                    onClick={(e) => void handleDelete(sp, e)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
              <h3>{sp.name}</h3>
              <p
                className="ds-resource-list-desc"
                title={sp.description?.trim() || undefined}
              >
                {sp.description || t("shared.noDescription")}
              </p>
              <div className="ds-resource-list-meta">
                <span>{t("wiki.pageCount", { count: sp.page_count })}</span>
              </div>
            </Link>
          ))}
        </div>
      ) : null}

      {!loading && total > 0 && !isCardView ? (
        <>
          <div className="ds-resource-table-wrap">
            <table className="ds-resource-table">
              <thead>
                <tr>
                  <th>{t("shared.name")}</th>
                  <th>{t("shared.description")}</th>
                  <th>{t("wiki.listColPages")}</th>
                  <th aria-hidden />
                </tr>
              </thead>
              <tbody>
                {spaces.map((sp) => (
                  <tr key={sp.id}>
                    <td>
                      <Link
                        to={`/wikis/${sp.id}/pages/graph`}
                        className="ds-resource-table__link"
                      >
                        {sp.name}
                      </Link>
                    </td>
                    <td>{sp.description || t("shared.noDescription")}</td>
                    <td>{t("wiki.pageCount", { count: sp.page_count })}</td>
                    <td>
                      <div className="ds-resource-table__actions">
                        <button
                          type="button"
                          title={t("shared.edit")}
                          aria-label={t("shared.edit")}
                          onClick={(e) => openEdit(sp, e)}
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          type="button"
                          title={t("shared.delete")}
                          aria-label={t("shared.delete")}
                          onClick={(e) => void handleDelete(sp, e)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination
              total={total}
              page={listPage}
              pageSize={listPageSize}
              loading={loading}
              onPageChange={setListPage}
              onPageSizeChange={(size) => {
                setListPageSize(size);
                setListPage(0);
              }}
            />
          </div>
        </>
      ) : null}

      <Dialog
        open={showCreate || editSp != null}
        onClose={closeDialog}
        title={editSp ? t("wiki.dialogEdit") : t("wiki.dialogNew")}
        closeAriaLabel={t("shared.close")}
        size="md"
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={closeDialog}
            >
              {t("shared.cancel")}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || !formName.trim()}
              onClick={() => void (editSp ? handleEdit() : handleCreate())}
            >
              {saving
                ? t("shared.saving")
                : editSp
                  ? t("shared.save")
                  : t("shared.create")}
            </button>
          </>
        }
      >
        <FormField label={t("shared.name")}>
          <input
            type="text"
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            placeholder={t("wiki.placeholderName")}
          />
        </FormField>
        <FormField label={t("shared.description")}>
          <textarea
            value={formDesc}
            onChange={(e) => setFormDesc(e.target.value)}
            placeholder={t("shared.optional")}
            rows={3}
          />
        </FormField>
      </Dialog>
    </ListPage>
  );
}
