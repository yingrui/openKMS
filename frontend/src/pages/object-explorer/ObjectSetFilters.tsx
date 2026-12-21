import { useState } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import type { PropertyDef } from "../../data/ontologyApi";
import { FilterPropertyPicker } from "./FilterPropertyPicker";
import { FilterValueList } from "./FilterValueList";
import '../../styles/object-set-filters.scss';
import {
  FILTER_OPS,
  TYPED_OPS,
  VALUELESS_OPS,
  conditionFor,
  parseFilterText,
  type FilterOp,
} from "./objectSetCondition";

/**
 * The object set's conditions, as chips.
 *
 * A condition is part of the URL, so this component only reports intent (`onChange`) — it does not own state.
 * Chips are the readable form of `f=…`, which keeps "what am I looking at" answerable without opening a panel.
 */
export function ObjectSetFilters({
  filters,
  properties,
  labels,
  options,
  typeId,
  search,
  emptyHint,
  onChange,
}: {
  filters: string[];
  properties: PropertyDef[];
  /** `@link/prop` → "方案 · 周期", so a chip is not a query fragment. */
  labels?: Record<string, string>;
  /** Everything a condition may name, including a neighbour's properties through a link. */
  options?: { value: string; label: string }[];
  /** The values behind the picker: a condition is chosen from the set, not remembered from it. */
  typeId?: string;
  /** The set's own keyword search, so the values offered are the values this set holds. */
  search?: string;
  /** Shown when there is no condition yet; the set's default names charts, which a dialog may not have. */
  emptyHint?: string;
  onChange: (next: string[]) => void;
}) {
  const { t } = useTranslation("explore");
  const [open, setOpen] = useState(false);
  const choices =
    options && options.length > 0
      ? options
      : properties.map((property) => ({
          value: property.name,
          label: property.name,
        }));
  const [prop, setProp] = useState(choices[0]?.value ?? "");
  const [op, setOp] = useState<FilterOp>("eq");
  /* Several values are one condition (`in`); one is `eq`. The list is the chooser, the text is the fallback for a
     property whose values are not a list (a number, an interval, a date). */
  const [picked, setPicked] = useState<string[]>([]);
  const [value, setValue] = useState("");
  /* A bare `@link` is not a property: the only questions about it are whether the object has one. */
  const linkOnly = prop.startsWith("@") && !prop.includes("/");
  const opChoices = linkOnly
    ? (["is_not_null", "is_null"] as FilterOp[])
    : FILTER_OPS.filter((entry) => entry !== "in");
  const valueless = VALUELESS_OPS.includes(op);
  const canAdd =
    prop !== "" &&
    (valueless ||
      picked.length > 0 ||
      (TYPED_OPS.includes(op) && value.trim() !== ""));
  const toggle = (candidate: string) =>
    setPicked((current) =>
      current.includes(candidate)
        ? current.filter((entry) => entry !== candidate)
        : [...current, candidate],
    );

  return (
    <div className="object-set-filters">
      {filters.map((filter) => {
        const parsed = parseFilterText(filter);
        const label = parsed
          ? parsed.prop.startsWith("@") && !parsed.prop.includes("/")
            ? `${labels?.[parsed.prop] ?? parsed.prop} · ${t(
                parsed.op === "is_not_null"
                  ? "objectSet.linkHas"
                  : "objectSet.linkHasNot",
              )}`
            : `${labels?.[parsed.prop] ?? parsed.prop} ${t(`objectSet.op.${parsed.op}`)} ${parsed.value}`
          : filter;
        return (
          <span key={filter} className="object-set-filters__chip">
            {label}
            <button
              type="button"
              className="ds-icon-button"
              aria-label={t("objectSet.removeFilter", { name: label })}
              onClick={() => onChange(filters.filter((f) => f !== filter))}
            >
              <X size={12} aria-hidden />
            </button>
          </span>
        );
      })}
      {filters.length > 0 ? (
        <button
          type="button"
          className="btn-link object-set-filters__clear"
          onClick={() => onChange([])}
        >
          {t("objectSet.clearFilters")}
        </button>
      ) : (
        <span className="object-set-filters__hint">
          {emptyHint ?? t("objectSet.noFilters")}
        </span>
      )}
      {properties.length > 0 && !open ? (
        <button
          type="button"
          className="btn-link"
          onClick={() => setOpen(true)}
        >
          {t("objectSet.addFilter")}
        </button>
      ) : null}
      {properties.length > 0 && open ? (
        <span className="object-set-filters__add">
          <FilterPropertyPicker
            value={prop}
            options={choices}
            onChange={(next) => {
              setProp(next);
              setPicked([]);
              setValue("");
              /* "Has one" is the question a link is picked for; "has none" is the same question asked backwards. */
              setOp(
                next.startsWith("@") && !next.includes("/")
                  ? "is_not_null"
                  : "eq",
              );
            }}
          />
          <select
            className="ds-control ds-control--compact"
            value={op}
            onChange={(e) => {
              setOp(e.target.value as FilterOp);
              setValue("");
            }}
            aria-label={t("objectSet.filterOp")}
          >
            {opChoices.map((candidate) => (
              <option key={candidate} value={candidate}>
                {linkOnly
                  ? t(candidate === 'is_not_null' ? 'objectSet.linkHas' : 'objectSet.linkHasNot')
                  : t(`objectSet.op.${candidate}`)}
              </option>
            ))}
          </select>
          {valueless ? null : TYPED_OPS.includes(op) || !typeId ? (
            <input
              className="ds-control ds-control--compact object-set-filters__value"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={t("objectSet.filterValue")}
              aria-label={t("objectSet.filterValue")}
            />
          ) : (
            <FilterValueList
              typeId={typeId}
              prop={prop}
              selected={picked}
              text={value}
              search={search ?? ""}
              filters={filters}
              onToggle={toggle}
              onText={setValue}
            />
          )}
          {/* Secondary: the page's one primary action is saving the exploration, and a filled button in a control
              row competes with it. */}
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!canAdd}
            onClick={() => {
              onChange([...filters, conditionFor(prop, op, picked, value)]);
              setValue("");
              setPicked([]);
              setOpen(false);
            }}
          >
            {t("objectSet.addFilter")}
          </button>
          <button
            type="button"
            className="btn-link"
            onClick={() => setOpen(false)}
          >
            {t("shared.cancel")}
          </button>
        </span>
      ) : null}
    </div>
  );
}
