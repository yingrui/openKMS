import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchObjectAggregate } from '../../data/ontologyApi';
import { Loading } from "../../styles/design-system";

/**
 * The values a property actually holds in this set, so a condition can be chosen instead of remembered.
 *
 * The listogram endpoint already answers "which values, how many" for the current set — same search, same conditions —
 * so the picker shows what the reader can filter to, with the count that tells them whether it is worth filtering. The
 * keyword narrows the values rather than the set (`value_q`), and it is the server's filter: a value beyond the first
 * fifty is still findable.
 *
 * A numeric property answers with intervals instead, which is not a list to choose from; the caller renders an input
 * instead, and the empty `values` here means exactly that.
 */
export function FilterValueList({
  typeId,
  prop,
  selected,
  text,
  search,
  filters,
  onToggle,
  onText,
}: {
  typeId: string;
  prop: string;
  /** Values already added to the condition, in order — a multi-value condition is an `in`. */
  selected: string[];
  search: string;
  filters: string[];
  onToggle: (value: string) => void;
  /** What is typed when the property is numeric and answers with intervals: there is no list to choose from. */
  text: string;
  onText: (value: string) => void;
}) {
  const { t } = useTranslation('explore');
  const [typed, setTyped] = useState('');
  const [keyword, setKeyword] = useState('');
  /* What has arrived, and what it answers. "Loading" is the gap between the question and the answer, so it never has
     to be set: a state object that is still describing the previous property declares itself stale. */
  const [state, setState] = useState<{
    asked: string;
    values: { value: string; count: number }[];
    truncated: boolean;
    numeric: boolean;
  }>({ asked: '', values: [], truncated: false, numeric: false });
  const wanted = `${prop}\u0000${keyword}`;
  const loading = state.asked !== wanted;
  const request = useRef(0);

  /* Typing is not an instruction: one request per pause, not one per letter. */
  useEffect(() => {
    const timer = setTimeout(() => setKeyword(typed.trim()), 250);
    return () => clearTimeout(timer);
  }, [typed]);

  useEffect(() => {
    const id = ++request.current;
    const asked = `${prop}\u0000${keyword}`;
    fetchObjectAggregate(typeId, {
      props: [prop],
      limit: 50,
      search: search.trim() || undefined,
      filters,
      valueQuery: keyword || undefined,
    })
      .then((response) => {
        if (id !== request.current) return;
        const chart = response.charts[0];
        setState({
          asked,
          values: (chart?.values ?? []).map((value) => ({ value: value.value, count: value.count })),
          truncated: Boolean(chart?.truncated),
          numeric: Boolean(chart?.buckets?.length),
        });
      })
      .catch(() => {
        if (id === request.current) {
          setState({ asked, values: [], truncated: false, numeric: false });
        }
      });
  }, [typeId, prop, keyword, search, filters]);

  if (!loading && state.numeric) {
    return (
      <input
        className="ds-control ds-control--compact"
        value={text}
        placeholder={t('objectSet.filterValue')}
        aria-label={t('objectSet.filterValue')}
        onChange={(event) => onText(event.target.value)}
      />
    );
  }

  return (
    <div className="filter-values">
      <input
        className="ds-control ds-control--compact"
        value={typed}
        placeholder={t('objectSet.filterValueSearch')}
        aria-label={t('objectSet.filterValueSearch')}
        onChange={(event) => setTyped(event.target.value)}
      />
      {loading && state.values.length === 0 ? (
        <Loading label={t('objectSet.filterValuesLoading')} inline />
      ) : null}
      {!loading && state.values.length === 0 ? (
        <p className="filter-values__note">{t('objectSet.filterValuesNone')}</p>
      ) : (
        <ul className="filter-values__list" role="listbox" aria-multiselectable>
          {state.values.map((value) => {
            const chosen = selected.includes(value.value);
            return (
              <li key={value.value}>
                <button
                  type="button"
                  role="option"
                  aria-selected={chosen}
                  className={`filter-values__option${chosen ? ' is-selected' : ''}`}
                  onClick={() => onToggle(value.value)}
                >
                  <span>{value.value || '—'}</span>
                  <span className="filter-values__count">{value.count}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {state.truncated ? (
        <p className="filter-values__note">{t('objectSet.filterValuesMore')}</p>
      ) : null}
    </div>
  );
}
