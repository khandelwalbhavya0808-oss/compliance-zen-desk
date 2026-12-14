/**
 * Sortable, prefixed identifiers.
 *
 * A `k`-prefix plus millisecond timestamp keeps rows naturally ordered by
 * creation in indexes, while the random tail makes ids unguessable — these
 * appear in URLs that address employment documents.
 */

const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

function randomTail(length: number): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const byte of bytes) out += ALPHABET[byte % ALPHABET.length];
  return out;
}

export type IdPrefix =
  | "org"
  | "usr"
  | "ses"
  | "mlk"
  | "ent"
  | "emp"
  | "con"
  | "ver"
  | "sec"
  | "doc"
  | "src"
  | "chg"
  | "iss"
  | "drf"
  | "rev"
  | "not"
  | "eml"
  | "aud"
  | "run"
  | "sdc"
  | "chk";

export function newId(prefix: IdPrefix): string {
  return `${prefix}_${Date.now().toString(36)}${randomTail(10)}`;
}
