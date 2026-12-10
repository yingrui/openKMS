import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import {
  createEvaluationItem,
  deleteEvaluationItem,
  fetchEvaluationItems,
  importEvaluationItems,
  updateEvaluationItem,
  type EvaluationItemLastRun,
  type EvaluationItemResponse,
} from '../../data/evaluationsApi';
import {
  Dialog,
  FormField,
  Pagination,
  TableRowActionButton,
  TableRowActionCell,
  TableRowActions,
} from '../../styles/design-system';
import { EntityViewHeader, EntityViewPanel } from '../shared/EntityViewShell';
import { useEvaluationDetail } from './EvaluationDetailContext';
import { isFunctionKind, isQueryKind } from './EvaluationDetailContext';
import { expectedQueryLines } from './expectedQueryText';
import { Spinner } from "../../styles/design-system";

const PAGE_SIZE_DEFAULT = 25;

/** The questions themselves. This tab is a table and its editor — nothing about running it. */
/**
 * A JSON payload in a table cell, read as a sentence rather than as syntax.
 *
 * A test item is "a case in, a conclusion out": the case has one value that says what it is about (`note`) and the
 * conclusion has one that says what kind of answer it is (`kind`). Those two carry the row; the rest is detail, so it
 * becomes a `+n` chip and the whole payload waits in `title` and in the editor that opens on click.
 *
 * Raw JSON in a 32% column was 140 characters of punctuation, truncated mid-key.
 */
function PayloadSummary({ value, primaryKey }: { value: unknown; primaryKey?: string }) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return <code className="eval-item-json">{JSON.stringify(value)}</code>;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  const primary =
    (primaryKey ? (value as Record<string, unknown>)[primaryKey] : undefined) ??
    entries.find(([, v]) => typeof v === 'string' && v.trim() !== '')?.[1];
  const rest = entries.filter(([key]) => key !== primaryKey).length;
  const full = JSON.stringify(value);

  return (
    <span className="eval-payload" title={full}>
      <span className="eval-payload__primary">
        {typeof primary === 'string' && primary.trim() !== '' ? primary : rest > 0 ? `${entries.length} fields` : '—'}
      </span>
      {rest > 0 ? <span className="eval-payload__more">+{rest}</span> : null}
    </span>
  );
}

/**
 * What the last run said: pass or fail, and how close it was.
 *
 * The column exists because the list is read to answer "what still fails" — without it the page is a list of questions
 * nobody answered. An item added after the last run has no verdict, and says so rather than showing a stale one.
 */
function LastRunVerdict({ verdict }: { verdict?: EvaluationItemLastRun | null }) {
  const { t } = useTranslation('workspace');
  if (!verdict) return <span className="eval-last-run__none">{t('evaluationDetail.lastRunNever')}</span>;
  const percent = Math.round(verdict.score * 100);
  return (
    <span
      className={`eval-last-run eval-last-run--${verdict.passed ? 'passed' : 'failed'}`}
      title={verdict.at ? new Date(verdict.at).toLocaleString() : undefined}
    >
      {verdict.passed ? t('evaluationDetail.lastRunPassed') : t('evaluationDetail.lastRunFailed')}
      <span className="eval-last-run__score">{percent}%</span>
    </span>
  );
}

export function EvaluationItemsTab() {
  const { t } = useTranslation('workspace');
  const { evaluationId, dataset, itemTotal, reload } = useEvaluationDetail();
  const isQuery = isQueryKind(dataset.kind);
  // A function case is JSON in and out: prose columns would be the wrong editor for it.
  const isFunction = isFunctionKind(dataset.kind);

  const [items, setItems] = useState<EvaluationItemResponse[]>([]);
  const [total, setTotal] = useState(itemTotal);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE_DEFAULT);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);

  const [editing, setEditing] = useState<EvaluationItemResponse | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [topic, setTopic] = useState('');
  const [query, setQuery] = useState('');
  const [expected, setExpected] = useState('');
  const [inputJson, setInputJson] = useState('');
  const [outputJson, setOutputJson] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchEvaluationItems(evaluationId, { offset: page * pageSize, limit: pageSize });
      setItems(res.items);
      setTotal(res.total);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t('evaluationDetail.toastLoadDatasetFailed'));
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [evaluationId, page, pageSize, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const resetForm = () => {
    setFormOpen(false);
    setEditing(null);
    setTopic('');
    setQuery('');
    setExpected('');
    setInputJson('');
    setOutputJson('');
    setJsonError(null);
  };

  const openAdd = () => {
    resetForm();
    setFormOpen(true);
  };

  const openEdit = (item: EvaluationItemResponse) => {
    setEditing(item);
    setTopic(item.topic ?? '');
    setQuery(item.query);
    setExpected(item.expected_answer ?? '');
    setInputJson(item.input_payload ? JSON.stringify(item.input_payload, null, 2) : '');
    setOutputJson(item.expected_output ? JSON.stringify(item.expected_output, null, 2) : '');
    setJsonError(null);
    setFormOpen(true);
  };

  /** Function cases arrive as JSON; parsing here keeps the error next to the field instead of in a 400. */
  const parseJson = (text: string, label: string): Record<string, unknown> | null => {
    const trimmed = text.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setJsonError(`${label}: must be a JSON object`);
        return null;
      }
      return parsed as Record<string, unknown>;
    } catch {
      setJsonError(`${label}: not valid JSON`);
      return null;
    }
  };

  const save = async () => {
    if (isFunction) {
      setJsonError(null);
      const input = parseJson(inputJson, t('evaluationDetail.functionInput'));
      if (!input) return;
      const expectedOutput = parseJson(outputJson, t('evaluationDetail.functionExpected'));
      if (!expectedOutput) return;
      setSaving(true);
      try {
        const body = { input_payload: input, expected_output: expectedOutput };
        if (editing) await updateEvaluationItem(evaluationId, editing.id, body);
        else await createEvaluationItem(evaluationId, { query: '', ...body });
        toast.success(
          editing ? t('evaluationDetail.toastUpdateSuccess') : t('evaluationDetail.toastAddSuccess'),
        );
        resetForm();
        await load();
        reload();
      } catch (e: unknown) {
        toast.error(e instanceof Error ? e.message : t('evaluationDetail.toastAddFailed'));
      } finally {
        setSaving(false);
      }
      return;
    }
    if (!query.trim()) return;
    if (!isQuery && !expected.trim()) return;
    setSaving(true);
    try {
      if (editing) {
        await updateEvaluationItem(evaluationId, editing.id, {
          query: query.trim(),
          ...(isQuery ? {} : { expected_answer: expected.trim() }),
          topic: topic.trim() || undefined,
        });
        toast.success(t('evaluationDetail.toastUpdateSuccess'));
      } else {
        await createEvaluationItem(evaluationId, {
          query: query.trim(),
          expected_answer: isQuery ? null : expected.trim(),
          topic: topic.trim() || undefined,
        });
        toast.success(t('evaluationDetail.toastAddSuccess'));
      }
      resetForm();
      await load();
      reload();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t('evaluationDetail.toastAddFailed'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (item: EvaluationItemResponse) => {
    try {
      await deleteEvaluationItem(evaluationId, item.id);
      toast.success(t('evaluationDetail.toastItemDeleted'));
      await load();
      reload();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t('evaluationDetail.toastDeleteItemFailed'));
    }
  };

  const importCsv = async (file: File) => {
    setImporting(true);
    try {
      const res = await importEvaluationItems(evaluationId, file);
      toast.success(t('evaluationDetail.toastImported', { count: res.imported }));
      await load();
      reload();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t('evaluationDetail.toastImportFailed'));
    } finally {
      setImporting(false);
    }
  };

  return (
    <>
      <EntityViewHeader
        title={t('evaluationDetail.tabItems')}
        subtitle={isQuery ? t('evaluationDetail.itemsLeadQuery') : t('evaluationDetail.itemsLeadAnswer')}
        actions={
          <>
            {isQuery ? null : (
              <label className="btn btn-secondary eval-import-btn">
                {importing ? <Spinner size={16} /> : <Upload size={16} aria-hidden />}
                <span>{importing ? t('evaluationDetail.importing') : t('evaluationDetail.importData')}</span>
                <input
                  type="file"
                  accept=".csv"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void importCsv(file);
                  }}
                />
              </label>
            )}
            {isQuery ? null : (
              <button type="button" className="btn btn-primary" onClick={openAdd}>
                <Plus size={16} aria-hidden />
                <span>{t('evaluationDetail.addItem')}</span>
              </button>
            )}
          </>
        }
      />

      <EntityViewPanel>
        <div className={`ds-table-wrap ds-table-wrap--flush${loading ? ' ds-table-wrap--loading' : ''}`}>
          <table className="ds-table eval-items-table">
            <thead>
              <tr>
                <th>{t('evaluationDetail.colTopic')}</th>
                <th>{t('evaluationDetail.colQuery')}</th>
                <th>{isQuery ? t('evaluationDetail.colExpectedQuery') : t('evaluationDetail.colExpected')}</th>
                <th>{t('evaluationDetail.colLastRun')}</th>
                <TableRowActionCell as="th">{null}</TableRowActionCell>
              </tr>
            </thead>
            <tbody>
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="ds-table-empty">
                    <Spinner size={18} /> {t('evaluationDetail.loadingItems')}
                  </td>
                </tr>
              ) : total === 0 ? (
                <tr>
                  <td colSpan={5} className="ds-table-empty">
                    {t('evaluationDetail.emptyItems')}
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.id}>
                    <td className="eval-item-topic">{item.topic ?? t('shared.dash')}</td>
                    <td className="eval-item-query">
                      {isFunction && item.input_payload ? (
                        <PayloadSummary value={item.input_payload} primaryKey="note" />
                      ) : (
                        item.query
                      )}
                    </td>
                    <td className="eval-item-expected">
                      {isQuery ? (
                        (() => {
                          const lines = expectedQueryLines(item.expected_query);
                          return lines.length === 0 ? (
                            <span className="eval-item-expected-missing">{t('evaluationDetail.expectedQueryMissing')}</span>
                          ) : (
                            <ul className="eval-item-expected-list">
                              {lines.map((line, i) => (
                                <li key={`${item.id}-${i}`} title={line}>
                                  {line}
                                </li>
                              ))}
                            </ul>
                          );
                        })()
                      ) : isFunction ? (
                        item.expected_output ? (
                          <PayloadSummary value={item.expected_output} primaryKey="kind" />
                        ) : (
                          <span className="eval-item-expected-missing">{t('shared.dash')}</span>
                        )
                      ) : (
                        item.expected_answer
                      )}
                    </td>
                    <td className="eval-item-last-run">
                      <LastRunVerdict verdict={item.last_run} />
                    </td>
                    <TableRowActionCell>
                      <TableRowActions>
                        <TableRowActionButton
                          title={t('shared.edit')}
                          aria-label={t('shared.edit')}
                          icon={<Pencil size={16} aria-hidden />}
                          onClick={() => openEdit(item)}
                        />
                        <TableRowActionButton
                          title={t('shared.delete')}
                          aria-label={t('shared.delete')}
                          icon={<Trash2 size={16} aria-hidden />}
                          variant="danger"
                          onClick={() => void remove(item)}
                        />
                      </TableRowActions>
                    </TableRowActionCell>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          {/* The pager belongs to the table it pages, as it does on every Catalog tab. */}
          <Pagination
            total={total}
            page={page}
            pageSize={pageSize}
            loading={loading}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(0);
            }}
          />
        </div>
      </EntityViewPanel>

      <Dialog
        open={formOpen}
        onClose={resetForm}
        title={editing ? t('evaluationDetail.dialogEditItem') : t('evaluationDetail.dialogAddItem')}
        closeAriaLabel={t('shared.close')}
        size="md"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={resetForm}>
              {t('evaluationDetail.cancel')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={
                isFunction
                  ? !inputJson.trim() || !outputJson.trim() || saving
                  : !query.trim() || (!isQuery && !expected.trim()) || saving
              }
              onClick={() => void save()}
            >
              {saving ? t('evaluationDetail.saving') : editing ? t('evaluationDetail.save') : t('evaluationDetail.add')}
            </button>
          </>
        }
      >
        <FormField label={t('evaluationDetail.topicOptional')}>
          <input type="text" className="ds-control" value={topic} onChange={(e) => setTopic(e.target.value)} />
        </FormField>
        {isFunction ? (
          <>
            <FormField label={t('evaluationDetail.functionInput')} hint={t('evaluationDetail.functionInputHint')}>
              <textarea
                rows={4}
                className="ds-control eval-json-field"
                spellCheck={false}
                value={inputJson}
                onChange={(e) => setInputJson(e.target.value)}
              />
            </FormField>
            <FormField
              label={t('evaluationDetail.functionExpected')}
              hint={t('evaluationDetail.functionExpectedHint')}
            >
              <textarea
                rows={4}
                className="ds-control eval-json-field"
                spellCheck={false}
                value={outputJson}
                onChange={(e) => setOutputJson(e.target.value)}
              />
            </FormField>
            {jsonError ? <p className="eval-json-error" role="alert">{jsonError}</p> : null}
          </>
        ) : (
        <FormField label={t('evaluationDetail.queryLabelForm')}>
          <textarea rows={3} className="ds-control" value={query} onChange={(e) => setQuery(e.target.value)} />
        </FormField>
        )}
        {isFunction ? null : isQuery ? (
          <div className="eval-expected-readonly">
            <span>{t('evaluationDetail.colExpectedQuery')}</span>
            <ul>
              {expectedQueryLines(editing?.expected_query).map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
            <small>{t('evaluationDetail.expectedQueryEditHint')}</small>
          </div>
        ) : (
          <FormField label={t('evaluationDetail.expectedLabelForm')}>
            <textarea rows={4} className="ds-control" value={expected} onChange={(e) => setExpected(e.target.value)} />
          </FormField>
        )}
      </Dialog>
    </>
  );
}
