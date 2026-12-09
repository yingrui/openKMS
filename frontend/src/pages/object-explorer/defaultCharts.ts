/**
 * The charts a type opens with: the properties worth *comparing*, not the ones that identify.
 *
 * A key property gives every object its own bar of height one — an identity, never a dimension. InsuranceProduct
 * declares `id, name, product_type, premium_range`, so the naive rule ("the first declared properties") opened the page
 * on `id` and told the reader "every object has its own value here". The key stays available in Add chart; it just does
 * not pretend to be a default.
 */
export function defaultChartProps({
  properties,
  displayProperty,
  keyProperties,
  hidden,
  limit = 6,
}: {
  properties: { name: string }[];
  displayProperty?: string | null;
  keyProperties?: string[] | null;
  hidden?: Set<string> | null;
  limit?: number;
}): string[] {
  const keys = new Set(keyProperties ?? []);
  const usable = properties.map((property) => property.name).filter((name) => !hidden?.has(name));
  const first = [displayProperty ?? '', ...usable.filter((name) => !keys.has(name))];
  const unique = first.filter((name, index) => name && first.indexOf(name) === index).slice(0, limit);
  /* A type that declares only its key still gets a card: an identifier chart says why it is useless, an empty grid
     says nothing. */
  return unique.length > 0 ? unique : usable.slice(0, limit);
}
