/**
 * The words of a query, for matching things the server cannot match: the type cards and the saved-exploration cards.
 *
 * The full grammar (`AND` / `OR` / `NOT` / parentheses / quotes) is evaluated by the backend over objects. Cards are
 * filtered in the browser as the reader types, so they use the plain version: **any word may match**, and the operator
 * words themselves are not searched for. Without this, `突破 OR 规划` looked for the literal string "突破 or 规划" in a
 * type name and found nothing, while the object section below it answered properly — two answers in one page.
 */
const OPERATORS = new Set(['and', 'or', 'not']);

export function queryTerms(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[()（）"]/g, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0 && !OPERATORS.has(word));
}
