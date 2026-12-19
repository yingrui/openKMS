/* What a rule wrote on an object, and the evidence beside it.
 *
 * A rule stores its value as a native property and the evidence as `<property>__derived` — a JSON string
 * (`{"by": "rule:<id>@v<n>", "from": [...], "at": "<iso>"}`). In the panel those two keys used to read as a plain
 * property plus a wall of JSON; both are separated here so the panel can say who set the value and when, and link
 * to the rule that did it.
 */
import type { ObjectTypeResponse } from '../../data/ontologyApi';

const PROVENANCE_SUFFIX = '__derived';
const BY_RULE = /^rule:([^@]+)@v(\d+)$/;

export type DerivedFact = {
  property: string;
  value: unknown;
  /** The rule that wrote the value, when the evidence names a rule we can open. */
  ruleId: string | null;
  ruleVersion: number | null;
  at: string | null;
  /** Objects the condition walked through (the ids the rule recorded). */
  from: string[];
};

/** One fact per `<property>__derived` in the object's data, in the order the data carries them. */
export function derivedFacts(data: Record<string, unknown>): DerivedFact[] {
  const facts: DerivedFact[] = [];
  for (const [key, raw] of Object.entries(data)) {
    if (!key.endsWith(PROVENANCE_SUFFIX)) continue;
    const property = key.slice(0, -PROVENANCE_SUFFIX.length);
    let parsed: Record<string, unknown> | null = null;
    if (typeof raw === 'string') {
      try {
        const value: unknown = JSON.parse(raw);
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          parsed = value as Record<string, unknown>;
        }
      } catch {
        parsed = null;
      }
    }
    const by = typeof parsed?.by === 'string' ? parsed.by : '';
    const match = BY_RULE.exec(by);
    const rawFrom = parsed?.from;
    facts.push({
      property,
      value: data[property],
      ruleId: match ? match[1] : null,
      ruleVersion: match ? Number(match[2]) : null,
      at: typeof parsed?.at === 'string' ? parsed.at : null,
      from: Array.isArray(rawFrom) ? rawFrom.map((id) => String(id)) : [],
    });
  }
  return facts;
}

/**
 * The object's own properties: declared ones in the type's order, the rest after — and nothing a rule wrote.
 *
 * A derived value is already shown by the derived section with its evidence; listing it twice, or listing the raw
 * `__derived` JSON as if it were a property, reads as clutter rather than as information.
 */
export function readableProps(
  data: Record<string, unknown>,
  type: ObjectTypeResponse | null,
  facts: DerivedFact[]
): [string, unknown][] {
  const derivedKeys = new Set(facts.flatMap((fact) => [fact.property, `${fact.property}${PROVENANCE_SUFFIX}`]));
  const declared = (type?.properties ?? []).map((property) => property.name);
  const rank = (name: string) => {
    const at = declared.indexOf(name);
    return at === -1 ? declared.length : at;
  };
  return Object.entries(data)
    .filter(([name]) => !derivedKeys.has(name))
    .sort(([a], [b]) => rank(a) - rank(b));
}
