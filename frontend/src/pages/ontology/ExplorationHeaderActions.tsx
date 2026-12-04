import { useTranslation } from 'react-i18next';
import { StatusChip } from '../../styles/design-system/StatusChip';
import { ExplorerMenu } from '../../components/ontology/ExplorerMenu';
import type { ActionApplicability } from '../../data/ontologyActionsApi';
import type { ExplorationLayoutChoice } from '../../data/explorationsApi';
import { ExplorationLayoutMenu } from './ExplorationLayoutMenu';
import { ObjectSetActionMenu } from './ObjectSetActionMenu';

/**
 * The page's top-right corner: the explorer menu, the layout menu, the actions menu, and Save.
 *
 * Four things that belong together because they are all "about this exploration as a whole" — and apart from the page
 * because a page that owns an exploration should not also be describing its header.
 */
export function ExplorationHeaderActions({
  layoutOpen,
  layoutChoices,
  layoutSaving,
  isAdmin,
  onToggleLayout,
  onUseLayout,
  onSaveLayout,
  onResetLayout,
  actions,
  selectedCount,
  onPickAction,
  onPickActionSet,
  onCreateAction,
  onOpenSave,
  savingNew,
  dirty,
}: {
  layoutOpen: boolean;
  layoutChoices: ExplorationLayoutChoice[];
  layoutSaving: boolean;
  isAdmin: boolean;
  onToggleLayout: () => void;
  onUseLayout: (choice: ExplorationLayoutChoice) => void;
  onSaveLayout: (scope?: 'personal' | 'global') => void;
  onResetLayout: () => void;
  actions: ActionApplicability[];
  selectedCount: number;
  onPickAction: (action: ActionApplicability) => void;
  onPickActionSet: (action: ActionApplicability) => void;
  /** A create action: runs once, from its own form. */
  onCreateAction: (action: ActionApplicability) => void;
  onOpenSave: () => void;
  savingNew: boolean;
  /** The screen has changes the exploration does not hold yet. */
  dirty: boolean;
}) {
  const { t } = useTranslation('explore');
  return (
    <>
      <ExplorerMenu />
      <ExplorationLayoutMenu
        open={layoutOpen}
        choices={layoutChoices}
        saving={layoutSaving}
        isAdmin={isAdmin}
        onToggle={onToggleLayout}
        onUse={onUseLayout}
        onSave={onSaveLayout}
        onReset={onResetLayout}
      />
      <ObjectSetActionMenu
        actions={actions}
        count={selectedCount}
        onPick={onPickAction}
        onPickSet={onPickActionSet}
        onCreate={onCreateAction}
      />
      {dirty ? (
        <StatusChip tone="warn" title={t('objectSet.unsavedHint')}>
          {t('objectSet.unsaved')}
        </StatusChip>
      ) : null}
      <button type="button" className="btn btn-primary" onClick={onOpenSave}>
        {savingNew ? t('objectSet.saveUpdate') : t('objectSet.saveCreate')}
      </button>
    </>
  );
}
