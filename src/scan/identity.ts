import type { Identity } from "./item.js";

/**
 * The identity as one string: `kind:file:key`. A `\` or `:` in the file is escaped with `\`,
 * so the string is unique whenever the three parts are.
 */
export function identityString(identity: Identity): string {
  const file = identity.file.replaceAll("\\", "\\\\").replaceAll(":", "\\:");
  return `${identity.kind}:${file}:${identity.key}`;
}

/**
 * Hands out identities unique within one scan. When an identity is already taken, the later
 * item's key is numbered: `key (2)`, `key (3)`, and so on.
 */
export class IdentityRegistry {
  readonly #taken = new Set<string>();

  claim(base: Identity): { identity: Identity; id: string } {
    for (let n = 1; ; n++) {
      const identity = n === 1 ? base : { ...base, key: `${base.key} (${n})` };
      const id = identityString(identity);
      if (!this.#taken.has(id)) {
        this.#taken.add(id);
        return { identity, id };
      }
    }
  }
}
