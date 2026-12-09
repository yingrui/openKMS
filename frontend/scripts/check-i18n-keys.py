#!/usr/bin/env python3
"""Guardrail: every `t('key')` must exist in the locale files, and its placeholders must interpolate.

A missing key does not crash — i18next renders the key itself, so the UI quietly shows
`dataModel.removeDimension` instead of a label (that is exactly how two bugs shipped).
A **built** key — ``t(`dataInsights.age_${bucket}`)`` — cannot be checked like a literal, so it is
checked by its **static prefix**: the locale must have at least one key starting with it. That is the
cheap half of the problem, and the half that bit: the code asked for `age_minutes` while the locale had
`ageMinutes`, so the reader was shown the key itself.

A **single**-brace placeholder is the quieter twin: `{max}` is not i18next syntax (it wants
`{{max}}`), so the reader sees the literal `{max}` — which is how "Showing the top {max} only."
shipped. Both are checked here.

This checks the files where the namespace is knowable:

- the namespace(s) come from `useTranslation('ns')` / `useTranslation(['a','b'])` in the
  same file; with no call, `defaultNS` (`common`) applies;
- a `t('ns:key')` prefix wins;
- a file whose `t` arrives from a hook/props cannot have its namespace resolved, so its literal keys are
  checked against **every** namespace: a key that exists in none of them is a key nobody added, and the
  reader sees it raw (that is how `dataModel.sortDesc` reached the playground);
- plural keys pass when the base key, `<key>_one/_other/_plural/_zero` or the base key
  object exists.

Usage: check-i18n-keys.py [--list]     (--list prints every key that fails)
Exits 1 when a key is missing.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
LOCALES = SRC / "i18n" / "locales"
DEFAULT_NS = "common"

USE_NS = re.compile(r"useTranslation\(\s*(?:\[\s*)?['\"]([\w-]+)['\"]")
USE_CALL = re.compile(r"useTranslation\(([^)]*)\)")
NS_LIST = re.compile(r"['\"]([\w-]+)['\"]")
T_CALL = re.compile(r"\bt\(\s*['\"]([^'\"]+)['\"]")
PLURAL_SUFFIXES = ("_zero", "_one", "_two", "_few", "_many", "_other", "_plural")
#: A single-brace placeholder i18next will not touch (double braces are interpolation).
NOT_INTERPOLATED = re.compile(r"(?<!\{)\{([a-zA-Z_][a-zA-Z0-9_]*)\}(?!\})")


def load_locales() -> dict[str, dict]:
    out: dict[str, dict] = {}
    for path in (LOCALES / "en").glob("*.json"):
        out[path.stem] = json.loads(path.read_text())
    return out


def key_matches(ns_data: dict | None, key: str) -> bool | None:
    """True/False, or None when the namespace itself is unknown (cannot judge)."""
    if ns_data is None:
        return None
    node = ns_data
    for part in key.split("."):
        if isinstance(node, dict) and part in node:
            node = node[part]
        else:
            parent = node if isinstance(node, dict) else {}
            if any(f"{part}{s}" in parent for s in PLURAL_SUFFIXES):
                return True
            return False
    return True


def resolves_to_section(ns_data: dict | None, key: str) -> bool:
    """True when the key exists but points at a **group**, not a string.

    `t('skills')` where `skills` is a whole section returned i18next's own sentence —
    ``key 'skills (en)' returned an object instead of string`` — and it shipped in a table header. The key
    existed, so the existence check passed.
    """
    if ns_data is None:
        return False
    node = ns_data
    for part in key.split("."):
        if isinstance(node, dict) and part in node:
            node = node[part]
        else:
            return False
    return isinstance(node, dict)


def key_exists(ns_data: dict | None, key: str) -> bool | None:
    """True/False, or None when the namespace itself is unknown (cannot judge)."""
    if ns_data is None:
        return None
    node = ns_data
    for part in key.split("."):
        if isinstance(node, dict) and part in node:
            node = node[part]
        else:
            parent = node if isinstance(node, dict) else {}
            if any(f"{part}{s}" in parent for s in PLURAL_SUFFIXES):
                return True
            return False
    return True


def namespaces_in(source: str) -> list[str] | str | None:
    """The namespaces this file can resolve against.

    A list when the hook is called with literals, `'any'` when the namespace comes in as a
    prop/variable (unknowable — then a key only fails when it exists in *no* namespace), and
    None when `t` is not from a hook in this file (cannot judge).
    """
    if "useTranslation" not in source:
        return None
    calls = USE_CALL.findall(source)
    literals = USE_NS.findall(source)
    if literals:
        # `useTranslation(['a','b'])` — collect the whole list
        listed = [m for arg in calls for m in NS_LIST.findall(arg)]
        return listed or literals
    if any(call.strip() for call in calls):
        return "any"
    return [DEFAULT_NS]


def offenders() -> list[str]:
    locales = load_locales()
    out: list[str] = []
    for path in sorted(SRC.rglob("*.tsx")):
        source = path.read_text(errors="ignore")
        nss = namespaces_in(source)
        if nss is None:
            # `t` came from a hook or a prop: the namespace is unknowable, but "this key exists nowhere"
            # is still a fact worth failing on.
            nss = "any"
        for match in T_CALL.finditer(source):
            raw = match.group(1)
            ns, key = (raw.split(":", 1) + [None])[:2] if ":" in raw else (None, raw)
            if ns:
                candidates = [ns]
            elif nss == "any":
                candidates = list(locales)
            else:
                candidates = nss
            verdicts = [key_exists(locales.get(c or DEFAULT_NS), key) for c in candidates]
            # A key that resolves to a section is not a label: i18next returns its "object instead of
            # string" sentence and the UI prints that. Plural keys are the one legitimate object: the call
            # passes `count` and i18next picks the form.
            call = source[match.start(): source.find(")", match.start()) + 1]
            if "count" not in call:
                sections = [
                    c
                    for c in candidates
                    if resolves_to_section(locales.get(c or DEFAULT_NS), key)
                ]
                # Only when **every** candidate namespace agrees it is a section: with `t` from a prop the
                # namespace is unknowable, and one namespace happening to have a `channel` section says
                # nothing about the one this call uses.
                if sections and len(sections) == len(candidates):
                    rel = path.relative_to(ROOT)
                    line = source.count("\n", 0, match.start()) + 1
                    out.append(
                        f"{rel}:{line}: {key} resolves to a section, not a string "
                        f"(ns: {', '.join(sections)})"
                    )
                    continue
            if any(v is True for v in verdicts) or all(v is None for v in verdicts):
                continue
            rel = path.relative_to(ROOT)
            line = source.count("\n", 0, match.start()) + 1
            out.append(f"{rel}:{line}: {key}  (ns: {', '.join(candidates)})")
    return out


def placeholder_offenders() -> list[str]:
    """Locale strings that use `{name}` where i18next needs `{{name}}`.

    Reported per file so the fix is obvious; the key path is what matters, not the source line.
    """
    out: list[str] = []
    for path in sorted(LOCALES.glob("*/*.json")):
        data = json.loads(path.read_text())

        def walk(node, prefix: str = "") -> None:
            if isinstance(node, dict):
                for key, value in node.items():
                    walk(value, f"{prefix}.{key}" if prefix else key)
            elif isinstance(node, str):
                for name in NOT_INTERPOLATED.findall(node):
                    out.append(
                        f"{path.relative_to(ROOT)}: {prefix} uses {{{name}}} — "
                        f"i18next needs {{{{{name}}}}}"
                    )

        walk(data)
    return out


#: `t(`a.b_${x}`)` — a key whose tail comes from data. Matches only backtick literals after `t(`.
BUILT_CALL = re.compile(r"\bt\(\s*`([^`]*\$\{[^`]*)`")


def built_key_offenders() -> list[str]:
    """Built keys whose static prefix matches no key in the locale (English is the source)."""
    locales = load_locales()
    everything: set[str] = set()
    for namespace in locales.values():
        everything |= set(key_paths(namespace))
    out: list[str] = []
    for path in SRC.rglob("*.tsx"):
        if ".test." in path.name:
            continue
        for match in BUILT_CALL.finditer(path.read_text(errors="ignore")):
            literal = match.group(1)
            prefix = literal.split("${", 1)[0]
            if not prefix or " " in prefix or not re.search(r"[a-zA-Z]", prefix):
                continue
            # A prefix with no separator yet (`` `${kind}Title` ``) belongs to a namespace we cannot name.
            if "." not in prefix:
                continue
            if not any(key.startswith(prefix) for key in everything):
                out.append(f"{path.relative_to(ROOT)}: t(`{literal}`) — no key starts with '{prefix}'")
    return out


def key_paths(node, prefix: str = "") -> list[str]:
    """Every key in a namespace, as a flat path."""
    if not isinstance(node, dict):
        return [prefix]
    out: list[str] = []
    for key, value in node.items():
        out.extend(key_paths(value, f"{prefix}.{key}" if prefix else key))
    return out


#: `appModules.ts` holds the rail's labels as **data**, then renders them with `t(mod.labelKey)`. The
#: literal-key scan above cannot see that: the argument is a variable, so renaming an app id (and the
#: key with it) leaves the rail printing `appTaglineCatalog` with every gate green. That is the whole
#: reason this check exists — it was added in the same change that renamed four of those keys.
APP_MODULES = SRC / "config" / "appModules.ts"
APP_KEY_FIELD = re.compile(r"\b(labelKey|taglineKey):\s*'([^']+)'")


def app_module_key_offenders() -> list[str]:
    """Every `labelKey` / `taglineKey` in appModules.ts must be a key in the `layout` namespace."""
    if not APP_MODULES.is_file():
        return []
    layout = load_locales().get("layout")
    if layout is None:
        return [f"{APP_MODULES.relative_to(ROOT)}: no `layout` locale namespace to check against"]
    out: list[str] = []
    seen: set[tuple[str, str]] = set()
    for match in APP_KEY_FIELD.finditer(APP_MODULES.read_text()):
        field, key = match.group(1), match.group(2)
        if (field, key) in seen:
            continue
        seen.add((field, key))
        if key_exists(layout, key) is not True:
            out.append(
                f"{APP_MODULES.relative_to(ROOT)}: {field} '{key}' is not a key in locales/*/layout.json "
                "— the rail would render the key itself"
            )
    return out


def main() -> int:
    found = offenders()
    if "--list" in sys.argv or found:
        for line in found:
            print(line)
    if found:
        print(
            f"check-shared-styles: {len(found)} i18n key(s) above are missing from the "
            "locale files — the UI would render the raw key",
            file=sys.stderr,
        )
        return 1

    built = built_key_offenders()
    if built:
        for line in built:
            print(line)
        print(
            f"check-shared-styles: {len(built)} built i18n key(s) above have no matching prefix in the "
            "locale files — the UI would render the built string itself",
            file=sys.stderr,
        )
        return 1

    app_keys = app_module_key_offenders()
    if app_keys:
        for line in app_keys:
            print(line)
        print(
            f"check-shared-styles: {len(app_keys)} app label/tagline key(s) above are missing from the "
            "layout namespace — the rail would render the key itself",
            file=sys.stderr,
        )
        return 1

    bad_placeholders = placeholder_offenders()
    if bad_placeholders:
        for line in bad_placeholders:
            print(line)
        print(
            f"check-shared-styles: {len(bad_placeholders)} i18n placeholder(s) would be shown "
            "literally — see the note at the top of this script",
            file=sys.stderr,
        )
        return 1

    print("check-shared-styles: i18n keys OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
