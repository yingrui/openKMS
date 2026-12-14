import { createContext, useContext } from 'react';
import type { OntologyRule } from '../../data/ontologyRulesApi';
import type { ObjectTypeResponse } from '../../data/ontologyApi';
import type { ConditionDraft } from './conditionForm';

/* The page's shared state, so the shell and its tabs read one draft instead of three copies. */

export type RuleDraft = {
  /** `derive_property` writes a property; `filter` names a condition and writes nothing. */
  product: 'derive_property' | 'filter';
  name: string;
  description: string;
  scopeTypeId: string;
  targetProperty: string;
  targetValue: string;
  condition: ConditionDraft;
};

export type DraftContextValue = {
  rule: OntologyRule | null;
  draft: RuleDraft;
  setDraft: (patch: Partial<RuleDraft>) => void;
  types: ObjectTypeResponse[];
  fieldOptions: string[];
  linkOptions: string[];
  saving: boolean;
  onSave: () => Promise<void>;
  onRetire: () => Promise<void>;
  onDelete: () => Promise<void>;
};

export const DraftContext = createContext<DraftContextValue | null>(null);

export function useRuleDraft(): DraftContextValue {
  const ctx = useContext(DraftContext);
  if (!ctx) throw new Error('useRuleDraft requires RuleDetailPage');
  return ctx;
}

