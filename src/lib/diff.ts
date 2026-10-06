/**
 * Word-level diff for clause comparison.
 *
 * A reviewer approving a contract change needs to see exactly which words move.
 * A longest-common-subsequence over word tokens gives that precisely — line
 * diffs are too coarse for a clause where one number changed, and character
 * diffs are unreadable in prose.
 */

export type DiffKind = "same" | "added" | "removed";

export interface DiffSegment {
  kind: DiffKind;
  text: string;
}

/** Splits into words while keeping the whitespace attached, so output rejoins exactly. */
function tokenize(text: string): string[] {
  return text.match(/\S+\s*/g) ?? [];
}

export function diffWords(before: string, after: string): DiffSegment[] {
  const a = tokenize(before);
  const b = tokenize(after);

  // Guard against pathological input: clauses are short, whole documents are not.
  if (a.length * b.length > 1_500_000) {
    return before === after
      ? [{ kind: "same", text: after }]
      : [
          { kind: "removed", text: before },
          { kind: "added", text: after },
        ];
  }

  const table: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );

  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const row = table[i];
      const nextRow = table[i + 1];
      if (!row || !nextRow) continue;
      row[j] =
        a[i]?.trim() === b[j]?.trim()
          ? (nextRow[j + 1] ?? 0) + 1
          : Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
    }
  }

  const segments: DiffSegment[] = [];
  const push = (kind: DiffKind, text: string) => {
    const last = segments[segments.length - 1];
    if (last && last.kind === kind) last.text += text;
    else segments.push({ kind, text });
  };

  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i]?.trim() === b[j]?.trim()) {
      push("same", b[j] ?? "");
      i += 1;
      j += 1;
      continue;
    }
    const down = table[i + 1]?.[j] ?? 0;
    const right = table[i]?.[j + 1] ?? 0;
    if (down >= right) {
      push("removed", a[i] ?? "");
      i += 1;
    } else {
      push("added", b[j] ?? "");
      j += 1;
    }
  }
  while (i < a.length) {
    push("removed", a[i] ?? "");
    i += 1;
  }
  while (j < b.length) {
    push("added", b[j] ?? "");
    j += 1;
  }

  return segments;
}

export interface DiffStats {
  addedWords: number;
  removedWords: number;
  unchangedWords: number;
}

export function diffStats(segments: DiffSegment[]): DiffStats {
  const count = (text: string) => (text.trim() === "" ? 0 : text.trim().split(/\s+/).length);
  return segments.reduce<DiffStats>(
    (stats, segment) => {
      const words = count(segment.text);
      if (segment.kind === "added") stats.addedWords += words;
      else if (segment.kind === "removed") stats.removedWords += words;
      else stats.unchangedWords += words;
      return stats;
    },
    { addedWords: 0, removedWords: 0, unchangedWords: 0 },
  );
}
