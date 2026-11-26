import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, X } from 'lucide-react';

/**
 * Text search over the current set — applied on Enter, not on every keystroke.
 *
 * It used to fire per letter, which re-queried the set and redrew every chart for "a", "ab", "abc". Typing is not an
 * instruction; pressing Enter is. The field therefore keeps its own draft and hands the applied value up, which is
 * also what makes Escape able to put it back.
 */
export function ObjectSetSearch({
  search,
  onSearch,
}: {
  search: string;
  onSearch: (next: string) => void;
}) {
  const { t } = useTranslation('explore');
  const [draft, setDraft] = useState(search);
  const [lastApplied, setLastApplied] = useState(search);

  /* The applied value can change from outside (a pivot, a shared link): follow it, without fighting the draft. */
  if (search !== lastApplied) {
    setLastApplied(search);
    setDraft(search);
  }

  return (
    <div className="object-set-search">
      <Search size={14} aria-hidden className="object-set-search__icon" />
      <input
        className="ds-control object-set-search__input"
        value={draft}
        placeholder={t('objectSet.searchPlaceholder')}
        aria-label={t('objectSet.searchPlaceholder')}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onSearch(draft.trim());
          if (event.key === 'Escape') {
            setDraft('');
            onSearch('');
          }
        }}
      />
      {search !== '' || draft !== '' ? (
        <button
          type="button"
          className="btn-link object-set-search__clear"
          aria-label={t('objectSet.clearSearch')}
          onClick={() => {
            setDraft('');
            onSearch('');
          }}
        >
          <X size={12} aria-hidden />
        </button>
      ) : null}
      {draft.trim() !== search ? (
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => onSearch(draft.trim())}
        >
          {t('objectSet.searchApply')}
        </button>
      ) : null}
    </div>
  );
}
