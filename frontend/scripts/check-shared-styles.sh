#!/usr/bin/env bash
# Guardrails for the shared style layer — run from frontend/ (npm run check:styles).
#
# A page must not borrow another page's stylesheet: anything used by two areas
# belongs in src/styles/ under a neutral name. The allowlists below are known
# debt, not permission — shrink them, do not grow them.
set -euo pipefail

cd "$(dirname "$0")/.."

# Several checks below grep with ripgrep. Without it they abort mid-run with "rg: command not
# found" (exit 127) and the gates after them never run — so fail with the reason instead.
command -v rg >/dev/null || {
  echo "check-shared-styles: ripgrep (rg) is required (brew install ripgrep / apt-get install ripgrep)" >&2
  exit 1
}

status=0

report() {
  echo "check-shared-styles: $1" >&2
  status=1
}

# --- 0. Undefined custom properties -------------------------------------------
# `var(--x)` with no definition does not fall back to a theme colour: fill goes black, stroke disappears.
python3 scripts/check-undefined-tokens.py || status=1
# 一个产品面 import 另一个产品面的模块：没有任何门禁拦过这一半（样式表那一半在下面第 1 条），
# 所以 catalog ⇄ insights、ontology ⇄ ontology-manager、knowledge-bases ⇄ workforce 这三对
# 一直躺在那儿没人发现。基线只减不增。
python3 scripts/check-surface-imports.py || status=1
# 页头那一行是一个整体：控件自带 `btn-sm` 就会比邻居矮一截，而调用方只写 `<ExplorerMenu />`，从外面改不了。
python3 scripts/check-header-action-size.py || status=1
# 表格卡片只装表格：工具条（筛选、计数、保存）在卡片外面。历史上的做法是把工具条塞进卡片，再用负 margin 把
# 表格"出血"回去 —— 两个 hack 换来一个别处本来就有的形状。见脚本头部。
python3 scripts/check-table-cards.py || status=1
# 加载状态说没说谎：空状态必须先有"确实读过"的证据，spinner 只能有设计系统那一种。
# 这条规则来自一周内三个同型 bug（频道树、列表 hook、自绘 spinner），见脚本头部。
python3 scripts/check-loading-states.py || status=1
# 一个页面"是否按设计系统"是组成问题，不是观感问题：颜色字面量（token 说得清）、原语导入、重造皮肤，逐页可数。
python3 scripts/check-ds-adoption.py || status=1
# 值对了但类名不同 —— 皮肤被抄了一份（`objects-card` 就是 `.ds-resource-list-card`）。按声明比对，逐页冻结。
python3 scripts/check-ds-duplicates.py || status=1

# --- 1. Cross-page stylesheet imports -----------------------------------------
# Anything used by two areas belongs in src/styles/ under a neutral name.
# Keep this allowlist empty; do not re-introduce page→page SCSS imports.
CROSS_PAGE_ALLOW=''

# The file name needs `-` in both halves: `[A-Za-z]+\.scss` never matched a hyphenated sheet
# (`external-services.scss`), so a page→page import of one was invisible to this check for as long
# as it existed — that is how Domain Services came to import Catalog's sheet.
while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  file="${hit%%:*}"
  short="${file#src/}"
  if ! grep -qxF "$short" <<<"$CROSS_PAGE_ALLOW"; then
    report "$hit imports another page's stylesheet; move shared rules to src/styles/"
  fi
done < <(rg -n --no-heading "import ['\"]\.\./[a-z-]+/[A-Za-z-]+\.scss['\"]" src/pages --glob '*.tsx' || true)

# --- 2. Viewport checks in JS -------------------------------------------------
# `src/theme.ts` asks about the *colour scheme* (`prefers-color-scheme`), not a viewport width — the
# mobile hook is the answer to the latter only, so that file is excluded on purpose.
while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  report "$hit calls matchMedia directly; use useIsMobile() from src/hooks/useIsMobile.ts"
done < <(rg -n --no-heading 'matchMedia' src --glob '*.ts' --glob '*.tsx' -g '!src/hooks/useIsMobile.ts' -g '!src/test/setup.ts' -g '!src/theme.ts' -g '!**/*.test.ts' -g '!**/*.test.tsx' -g '!**/*.spec.ts' -g '!**/*.spec.tsx' || true)

# --- 3. Magic-pixel breakpoints in SCSS ---------------------------------------
# Prefer tokens via @include max-width(ds.$bp-*). Keep this allowlist empty.
PX_MEDIA_ALLOW=''

while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  file="${hit%%:*}"
  if ! grep -qxF "$file" <<<"$PX_MEDIA_ALLOW"; then
    report "$hit uses a raw px breakpoint; use @include max-width(ds.\$bp-*) from _mixins.scss"
  fi
done < <(rg -n --no-heading '@media[^{]*[0-9]+px' src --glob '*.scss' || true)

# Mixin form: @include max-width(900px) — also banned outside tokens.
while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  report "$hit uses @include max/min-width with a raw px value; pass ds.\$bp-* / ds.\$km-layout-max"
done < <(rg -n --no-heading '@include (max|min)-width\(\s*[0-9]+px' src --glob '*.scss' || true)

# --- 3b. A page-local copy of the table row-actions cell -----------------------
# The design system owns that cell (TableRowActionCell: width 1%, nowrap). A page-local copy cannot know
# what it will hold: `.eval-items-actions-col` was 80px, fine for two icon buttons and too narrow for a
# labelled button plus an icon, whose actions then ran off the right edge. Ratcheted, only shrinks.
python3 scripts/check-row-actions.py || status=1

# --- 4. JS / Sass mobile breakpoint stay in sync ------------------------------
sass_bp=$(rg -oN '\$bp-md-min:\s*([0-9]+)px' src/styles/design-system/_tokens.scss --replace '$1' | head -1)
js_bp=$(rg -oN 'MOBILE_BREAKPOINT_PX\s*=\s*([0-9]+)' src/hooks/useIsMobile.ts --replace '$1' | head -1)
if [ -z "$sass_bp" ] || [ -z "$js_bp" ]; then
  report "could not parse \$bp-md-min ($sass_bp) or MOBILE_BREAKPOINT_PX ($js_bp)"
elif [ "$sass_bp" != "$js_bp" ]; then
  report "MOBILE_BREAKPOINT_PX ($js_bp) must equal \$bp-md-min ($sass_bp) in _tokens.scss"
fi

# --- 5. Row actions rendered once ---------------------------------------------
# Build <TableRowActions> once per row; place via CSS (channel-item-actions), not two JSX copies.
while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  file="${hit%%:*}"
  count="${hit##*:}"
  if [ "$count" -gt 1 ]; then
    report "$file renders <TableRowActions> $count times; build it once and place it in .channel-item-actions"
  fi
done < <(rg -c '<TableRowActions' src --glob '*.tsx' || true)

# --- 6. Table wrap classes ----------------------------------------------------
# Prefer .ds-table-wrap. Allowlist is known debt, not permission — shrink it.
TABLE_WRAP_ALLOW='src/styles/design-system/_table-wrap.scss
src/styles/_channel-table-as-cards.scss
src/components/ResourceSharePanel.scss
src/pages/evaluations/EvaluationDatasetDetail.scss'

while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  file="${hit%%:*}"
  if ! grep -qxF "$file" <<<"$TABLE_WRAP_ALLOW"; then
    report "$hit defines a *-table-wrap; use .ds-table-wrap from styles/design-system/_table-wrap.scss"
  fi
done < <(rg -n --no-heading '\.[a-z0-9-]*table-wrap(per)?\s*\{' src --glob '*.scss' || true)

# --- 7. Modal / dialog overlay classes ----------------------------------------
# Prefer <Dialog> + .ds-dialog-overlay. Allowlist is known debt — shrink it.
# `_a2ui-platform.scss` targets `.a2ui-modal-overlay` because that class is emitted by
# @a2ui/react (CSS modules) — we cannot rename a library's markup.
OVERLAY_ALLOW='src/styles/design-system/_dialog.scss
src/pages/wiki-spaces/WikiSpaceSettings.scss
src/styles/design-system/_a2ui-platform.scss'

while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  file="${hit%%:*}"
  if ! grep -qxF "$file" <<<"$OVERLAY_ALLOW"; then
    report "$hit defines a *-modal-overlay / *-dialog-overlay; use <Dialog> from styles/design-system"
  fi
done < <(rg -n --no-heading '\.[a-z0-9-]*(modal|dialog)-overlay\s*\{' src --glob '*.scss' || true)

# --- 8. window.confirm --------------------------------------------------------
while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  report "$hit uses window.confirm; use useConfirm() from contexts/ConfirmContext.tsx"
done < <(rg -n --no-heading 'window\.confirm\s*\(' src --glob '*.ts' --glob '*.tsx' || true)

# --- 9. Raw rgba overlay backdrops --------------------------------------------
# Overlay backgrounds must use var(--overlay-backdrop). Allowlist: token source only.
while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  file="${hit%%:*}"
  case "$file" in
    src/styles/design-system/_css-variables.scss) continue ;;
  esac
  report "$hit uses raw rgba backdrop; use var(--overlay-backdrop)"
done < <(rg -n --no-heading 'background:\s*rgba\(\s*0\s*,\s*0\s*,\s*0' src --glob '*.scss' || true)


# --- 10. Large TS/TSX files ---------------------------------------------------
# Soft limit 700 lines across the whole frontend source, including hooks, API clients
# and graph models. Allowlist is known debt — shrink it, do not grow it.
PAGE_LINE_LIMIT=700
PAGE_SIZE_ALLOW='src/pages/knowledge-map/KnowledgeMap.tsx
src/pages/documents/DocumentDetail.infoPanel.tsx
src/pages/documents/useDocumentDetail.tsx
src/data/knowledgeBasesApi.ts
src/pages/object-explorer/ObjectExplorer.tsx
src/pages/console/permissions/ConsoleAccessGroups.tsx
src/pages/ontology-manager/LinkTypesPage.tsx
src/graph/ontologySchemaGraphModel.ts'

while IFS= read -r file; do
  [ -z "$file" ] && continue
  lines=$(wc -l < "$file" | tr -d ' ')
  if [ "$lines" -gt "$PAGE_LINE_LIMIT" ]; then
    if ! grep -qxF "$file" <<<"$PAGE_SIZE_ALLOW"; then
      report "$file has $lines lines (limit $PAGE_LINE_LIMIT); split like DocumentDetail (useX / .modals / .splitPanel) — see docs/design-system.md"
    fi
  fi
done < <(find src -type f \( -name '*.tsx' -o -name '*.ts' \) 2>/dev/null | grep -v '\.test\.' | grep -v '\.spec\.' || true)

# --- 11. Unskinned form controls (ratchet) ------------------------------------
# `.ds-field` styles only the controls *inside* a <FormField>; anything else must carry
# .ds-control or it renders as the raw browser widget. Pre-existing hits are frozen in
# scripts/ds-controls-baseline.txt (a ratchet: fix them, never add more).
if ! python3 scripts/check-ds-controls.py; then
  status=1
fi

# --- 12. Missing i18n keys ----------------------------------------------------
# A missing key does not crash: i18next prints the key, so the UI silently shows
# `dataModel.removeDimension`. Files whose `t` comes from a hook/props are skipped.
if ! python3 scripts/check-i18n-keys.py; then
  status=1
fi

# --- 13. Icon-only buttons without an accessible name -------------------------
if ! python3 scripts/check-a11y-buttons.py; then
  status=1
fi

# --- 14. Debug leftovers ------------------------------------------------------
while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  report "$hit is a debug leftover; remove it before shipping"
done < <(rg -n --no-heading 'console\.(log|debug)\s*\(|^[[:space:]]*debugger\b' src --glob '*.ts' --glob '*.tsx' || true)

# --- 15. Ad-hoc font sizes ----------------------------------------------------
# Type comes from the --text-* scale. `html { font-size }` is the root size, not a token.
while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  file="${hit%%:*}"
  case "$file" in
    src/styles/design-system/_global.scss) continue ;;
  esac
  report "$hit sets a px font size; use var(--text-*) from the type scale"
done < <(rg -n --no-heading 'font-size:[[:space:]]*[0-9]+px' src --glob '*.scss' || true)

# --- 15b. Ad-hoc font sizes in rem (ratchet) ---------------------------------
# Same rule, the other unit: `0.78rem` is as far off the `--text-*` scale as `13px` is. The files listed in
# `font-size-rem-baseline.txt` predate the check; the list may only shrink.
BASELINE_REM="scripts/font-size-rem-baseline.txt"
while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  file="${hit%%:*}"
  grep -qxF "$file" "$BASELINE_REM" && continue
  report "$hit sets a rem font size off the type scale; use var(--text-*)"
done < <(rg -n --no-heading 'font-size:[[:space:]]*[0-9.]+rem' src --glob '*.scss' || true)

# --- 16. Shared-but-local classes (ratchet) -----------------------------------
# A class used from 2+ routes must not live in one route's SCSS: Vite ships that sheet with
# the route's lazy chunk, so the class silently loses its styles elsewhere.
# Frozen list: scripts/global-classes-baseline.txt.
if ! python3 scripts/check-global-classes.py; then
  status=1
fi

# --- 24. Hardcoded user-visible copy (ratchet) --------------------------------
# English (or Chinese) in JSX renders one language inside another. `check-hardcoded-text.py`, baseline 0.
if ! python3 scripts/check-hardcoded-text.py; then
  status=1
fi

# --- 26. Retired Chinese terms (ratchet) --------------------------------------
# One word per thing: 演练场 / 查询台 named the same page, 质量问题 was a dataset-checks list beside 指标勾稽.
# `check-terminology.py` reads the glossary of retired words; baseline 0.
if ! python3 scripts/check-terminology.py; then
  status=1
fi

# --- 27. Operand-to-words calls need both name lookups (ratchet) ---------------
# `conditionLabel(…)` without `datasetName` prints `b77c2c08…` where a name belongs — a structural object
# with an optional field, so no type-checker sees it. `check-label-lookups.py`, baseline 0.
if ! python3 scripts/check-label-lookups.py; then
  status=1
fi

# --- 23. Rules that style nothing (ratchet) -----------------------------------
# A sheet rots one direction only: the component changes, its rules stay. Baseline:
# scripts/dead-classes-baseline.txt, currently 0 — 272 dead blocks were removed across 128 sheets.
if ! python3 scripts/check-shared-classes.py; then
  exit 1
fi

# The selector rules are pinned by `--self-test`: a gate whose parsing rots reports OK.
if ! python3 scripts/check-dead-classes.py --self-test; then
  exit 1
fi

if ! python3 scripts/check-dead-classes.py; then
  status=1
fi

# --- 17. Hand-rolled modal chrome (ratchet) -----------------------------------
# Any `*-overlay` element that is not the DS dialog: the shape is what matters, not the name —
# the previous gate grepped `console-modal-overlay` alone, so renaming the markup hid 35 copies.
# Baseline: scripts/modal-overlays-baseline.txt (a count). Lower it as you migrate to <Dialog>.
if ! python3 scripts/check-modal-overlays.py; then
  status=1
fi

# --- 11. Classes that style nothing ------------------------------------------
# A class used in JSX must exist in some sheet — renames, moves and *deletions* all have a second
# half, and a missing one is silent. `undefined-classes-baseline.txt` is accepted debt (shrink it).
if ! python3 scripts/check-undefined-classes.py; then
  status=1
fi

# --- 12. Component sheets that nothing imports --------------------------------
# A sheet beside a component must be imported by one — writing both halves and forgetting the import
# leaves every rule in a file no bundle loads (visible only in the built CSS).
if ! python3 scripts/check-component-sheets.py; then
  status=1
fi

# --- 18. JSON bodies that do not declare themselves ---------------------------
# `fetch` does not default to JSON: without the content type the body reaches the server as a string
# and FastAPI answers "Input should be a valid dictionary or object to extract fields from".
if ! python3 scripts/check-request-bodies.py; then
  status=1
fi


# --- 19. A clipping table card must not be squeezed ---------------------------------------
# `.ds-table-wrap` clips vertically (`overflow-y: hidden`) and is often a flex item. Without
# `flex-shrink: 0` a column flex parent shrinks it to the available height and the clip eats the
# last rows — and whatever sits under them (a pager), with no scrollbar to show anything is missing.
if ! grep -q "flex-shrink: 0" src/styles/design-system/_table-wrap.scss; then
  report "_table-wrap.scss: .ds-table-wrap must declare 'flex-shrink: 0' — it clips (overflow-y: hidden) and is used as a flex item, so it gets squeezed and the clip silently eats its last rows"
fi


# --- 20. A table card nested in a panel -----------------------------------------------------
# `EntityViewPanel` is `.account-card` — rounded, bordered, padded. A `ds-table-wrap` inside it keeps its own
# border and radius, so the page shows a rounded card inside a rounded card. `--flush` exists for exactly this
# ("drop chrome when nested inside an outer card") and is what every other nested table uses.
if ! python3 scripts/check-panel-tables.py; then
  status=1
fi


# --- 23. Composed dataset labels (numbered last: 21 and 22 were taken while this was in review) -
# `d.display_name || `${d.schema_name}.${d.table_name}`` was written in thirteen places, and every one printed
# "null.null" for a file dataset. `datasetLabel()` knows the three shapes; call sites must not build their own.
if ! python3 scripts/check-dataset-labels.py; then
  status=1
fi

# --- 21. Page chrome that compiles but does not lay out ----------------------
# Two failures that typecheck, lint and build cleanly and only show up in a screenshot:
#   * a tab strip and its form rendered as siblings inside EntityViewShell's `.account-stack`
#     (the ancestor's `gap` splits one card into two), and
#   * a local margin on a `.page-subtitle` that ties with the global `margin: 0` and loses by
#     load order, leaving a hint flush against the toolbar below it.
if ! python3 scripts/check-inline-labels.py; then
  status=1
fi

if ! python3 scripts/check-page-chrome.py; then
  status=1
fi

# --- 22. Mixed button sizes in one group -----------------------------------------------------
# `.btn` and `.btn-sm` differ in padding (10px/6px) and line height, so `align-items: center`
# centres their boxes but leaves the edges at different heights — two buttons meant for one line
# read as two rows. This is what made the Playground's SQL toggle sit crooked beside Save.
# Only sizing is checked: "is the parent a flex row" cannot be judged from source (page-header and
# a dozen component wrappers are flex in sheets the check cannot associate with the JSX).
# Baseline: scripts/button-row-baseline.txt.
if ! node scripts/check-button-rows.cjs; then
  status=1
fi

if [ "$status" -eq 0 ]; then
  echo "check-shared-styles: OK"
fi
exit "$status"

