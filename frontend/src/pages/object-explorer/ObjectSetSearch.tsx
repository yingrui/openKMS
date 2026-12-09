import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { SearchField } from '../../styles/design-system/ListToolbar';

/**
 * Text search over the current set — applied on Enter, not on every keystroke.
 *
 * It used to fire per letter, which re-queried the set and redrew every chart for "a", "ab", "abc". Typing is not an
 * instruction; pressing Enter is. The field therefore keeps its own draft and hands the applied value up, which is
 * also what makes Escape able to put it back.
 *
 * The field is the app's search field (`ds-search`), not a bordered input with an icon beside it: one control, one
 * look, and the icon participates in the layout instead of being positioned over the text.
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

  /* The applied value can change from outside (following a link, a shared link): follow it, without fighting it. */
  if (search !== lastApplied) {
    setLastApplied(search);
    setDraft(search);
  }

  const clear = () => {
    setDraft('');
    onSearch('');
  };

  return (
    <SearchField
      compact
      fill
      label={t('objectSet.searchPlaceholder')}
      value={draft}
      onChange={setDraft}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onSearch(draft.trim());
        if (event.key === 'Escape') clear();
      }}
      trailing={
        <>
          {search !== '' || draft !== '' ? (
            <button
              type="button"
              className="ds-icon-button"
              aria-label={t('objectSet.clearSearch')}
              onClick={clear}
            >
              <X size={12} aria-hidden />
            </button>
          ) : null}
          {/* Typing is not an instruction, but a reader who typed and then reached for the mouse needs one. */}
          {draft.trim() !== search ? (
            <button
              type="button"
              className="ds-search__apply"
              onClick={() => onSearch(draft.trim())}
            >
              {t('objectSet.searchApply')}
            </button>
          ) : null}
        </>
      }
    />
  );
}
