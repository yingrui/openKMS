import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ListChecks, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState, ListPage, SearchField, TableSkeleton } from '../../styles/design-system';
import { fetchOntologyRules, type OntologyRule } from '../../data/ontologyRulesApi';
import '../../styles/ontology-admin.scss';
import '../../styles/ontology-rules.scss';

export function RulesListPage() {
  const { t } = useTranslation('ontologyRules');
  const [rules, setRules] = useState<OntologyRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    let cancelled = false;
    void fetchOntologyRules()
      .then((response) => {
        if (!cancelled) setRules(response.items);
      })
      .catch((error: unknown) => {
        if (!cancelled) toast.error(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const visible = useMemo(() => {
    const text = query.trim().toLowerCase();
    return rules.filter((rule) => {
      if (status && rule.status !== status) return false;
      if (!text) return true;
      return (
        rule.name.toLowerCase().includes(text) ||
        (rule.owner ?? '').toLowerCase().includes(text) ||
        (rule.scope_type_name ?? '').toLowerCase().includes(text)
      );
    });
  }, [rules, query, status]);

  const newRuleLink = (
    <Link to="/ontology-rules/new" className="btn btn-primary">
      <Plus size={16} aria-hidden />
      {t('newRule')}
    </Link>
  );

  return (
    <ListPage title={t('title')} subtitle={t('subtitle')} actions={newRuleLink}>
      {loading ? (
        <TableSkeleton rows={6} columns={[4, 3, 2, 2, 1]} />
      ) : rules.length === 0 ? (
        <EmptyState
          icon={<ListChecks size={32} aria-hidden />}
          title={t('empty.title')}
          description={t('empty.body')}
          action={newRuleLink}
        />
      ) : (
        <>
          <div className="rule-list__toolbar">
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder={t('list.searchPlaceholder')}
              label={t('list.name')}
            />
            <select
              className="ds-control rule-list__filter"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              aria-label={t('list.status')}
            >
              <option value="">{t('list.status')}</option>
              <option value="active">{t('status.active')}</option>
              <option value="retired">{t('status.retired')}</option>
            </select>
          </div>

          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t('list.name')}</th>
                  <th>{t('list.scope')}</th>
                  <th>{t('list.product')}</th>
                  <th>{t('list.target')}</th>
                  <th>{t('list.hits')}</th>
                  <th>{t('list.owner')}</th>
                  <th>{t('list.status')}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((rule) => (
                  <tr key={rule.id}>
                    <td>
                      <Link to={`/ontology-rules/${rule.id}`} className="ds-table-primary">
                        {rule.name}
                      </Link>
                      {rule.description ? (
                        <div className="ds-table-muted rule-list__description">{rule.description}</div>
                      ) : null}
                    </td>
                    <td className="ds-table-muted">
                      {rule.scope_type_name ?? rule.scope_type_id}
                    </td>
                    <td className="ds-table-muted">{t(`product.${rule.product}`)}</td>
                    <td className="ds-table-muted">{rule.target_property ?? '—'}</td>
                    <td className="ds-table-muted">
                      {rule.hit_count === null ? t('list.neverRun') : rule.hit_count}
                    </td>
                    <td className="ds-table-muted">{rule.owner ?? '—'}</td>
                    <td>
                      <span className={`ds-status${rule.status === 'active' ? '' : ' ds-status--muted'}`}>
                        {t(`status.${rule.status}`)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </ListPage>
  );
}
