import type { TriggerConfig, TriggerItem, TriggerMatch } from "../types.js";

/**
 * Detect an active trigger (such as `@`, `/`, `#`) immediately preceding the cursor.
 *
 * Enforces strict word-boundary rules: the trigger character must appear at
 * index `0` or be immediately preceded by whitespace so inline strings like
 * `user@example.com` or `https://example.com/path` never trigger falsely.
 * A query that itself contains the trigger character (e.g. a typed path such as
 * `/usr/local/bin`) is treated as literal text and never opens the popover.
 */
export function detectActiveTrigger(
  textBeforeCursor: string,
  triggers: readonly TriggerConfig[],
): TriggerMatch | null {
  if (triggers.length === 0 || textBeforeCursor.length === 0) {
    return null;
  }

  let best: TriggerMatch | null = null;

  for (const trigger of triggers) {
    const { char } = trigger;
    if (!char) continue;

    let searchFrom = textBeforeCursor.length;
    // Start of the first (right-most) rejected occurrence. Any earlier occurrence
    // that ends at or before it has a whole trigger inside its query, which is
    // never a match, so scanning stops there. Using the first rejection (not the
    // latest) also bounds overlapping multi-character triggers (`::` in `:::::`),
    // keeping detection O(n).
    let rejectedIdx = -1;
    while (searchFrom > 0) {
      const idx = textBeforeCursor.lastIndexOf(char, searchFrom - 1);
      if (idx === -1) break;
      if (rejectedIdx !== -1 && idx + char.length <= rejectedIdx) break;

      const query = textBeforeCursor.slice(idx + char.length);
      if (/[\r\n]/.test(query)) {
        break;
      }

      const prevChar = idx > 0 ? textBeforeCursor[idx - 1]! : "";
      const hasValidBoundary = idx === 0 || /\s/.test(prevChar);

      if (hasValidBoundary) {
        // A query can never contain its own trigger character: `/usr/local/bin`
        // or `@@foo` are paths/literals, not an in-progress command or mention.
        if (query.includes(char)) {
          break;
        }
        const allowSpaces = trigger.allowSpaces ?? false;
        const minLen = trigger.minQueryLength ?? 0;

        if ((allowSpaces || !/\s/.test(query)) && query.length >= minLen) {
          if (!best || idx > best.startOffset) {
            best = {
              trigger,
              char,
              query,
              startOffset: idx,
              endOffset: textBeforeCursor.length,
            };
          }
        }
        break;
      }

      if (!trigger.allowSpaces && /\s/.test(query)) {
        break;
      }

      if (rejectedIdx === -1) rejectedIdx = idx;
      searchFrom = idx;
    }
  }

  return best;
}

const BOUNDARY_CHARS = new Set([" ", "_", "-", ".", "/", ":"]);

function isWordBoundary(target: string, index: number): boolean {
  if (index === 0) return true;
  const prev = target[index - 1]!;
  if (BOUNDARY_CHARS.has(prev)) return true;
  const curr = target[index]!;
  return prev >= "a" && prev <= "z" && curr >= "A" && curr <= "Z";
}

/** Score a candidate string against a query (higher is better, `-Infinity` = no match). */
function scoreCandidate(target: string, query: string, lowerQuery: string): number {
  if (!target) return -Infinity;
  const lowerTarget = target.toLowerCase();
  // Every match needs all query characters (also keeps a huge query cheap).
  if (lowerQuery.length > lowerTarget.length) return -Infinity;

  if (lowerTarget === lowerQuery) {
    return 10_000 + (target === query ? 50 : 0);
  }
  if (lowerTarget.startsWith(lowerQuery)) {
    return 7_000 - (target.length - query.length) + (target.startsWith(query) ? 30 : 0);
  }

  // Substring match (preferring word boundaries)
  const subIdx = lowerTarget.indexOf(lowerQuery);
  if (subIdx !== -1) {
    const boundaryBonus = isWordBoundary(target, subIdx) ? 1_500 : 0;
    return 4_000 + boundaryBonus - subIdx * 5 - (target.length - query.length);
  }

  // Ordered subsequence fuzzy match (preferring word boundaries & consecutive runs)
  let qi = 0;
  let score = 1_000;
  let consecutive = 0;
  let firstMatchIdx = -1;

  for (let ti = 0; ti < lowerTarget.length && qi < lowerQuery.length; ti++) {
    if (lowerTarget.charCodeAt(ti) === lowerQuery.charCodeAt(qi)) {
      if (firstMatchIdx === -1) firstMatchIdx = ti;
      consecutive++;
      score += consecutive * 40;
      if (isWordBoundary(target, ti)) {
        score += 180;
      }
      qi++;
    } else {
      consecutive = 0;
      score -= 2;
    }
  }

  if (qi < lowerQuery.length) {
    return -Infinity;
  }

  return score - firstMatchIdx * 4 - (target.length - query.length);
}

/**
 * Rank and filter `TriggerItem` candidates using a zero-dependency fuzzy matcher.
 * Ranking priority: exact > prefix > word-boundary/substring > subsequence.
 */
export function fuzzyFilterItems(
  items: readonly TriggerItem[],
  query: string,
  limit = 8,
): TriggerItem[] {
  if (limit <= 0) return [];
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return items.slice(0, limit);
  }

  const lowerQuery = trimmed.toLowerCase();
  const scored: Array<{ item: TriggerItem; score: number; index: number }> = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    let bestScore = scoreCandidate(item.label, trimmed, lowerQuery);

    const valueScore = scoreCandidate(item.value, trimmed, lowerQuery);
    if (valueScore - 10 > bestScore) {
      bestScore = valueScore - 10;
    }

    if (item.keywords) {
      for (const kw of item.keywords) {
        const kwScore = scoreCandidate(kw, trimmed, lowerQuery);
        if (kwScore - 25 > bestScore) {
          bestScore = kwScore - 25;
        }
      }
    }

    if (Number.isFinite(bestScore) && bestScore > -Infinity) {
      scored.push({ item, score: bestScore, index: i });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.item.label.length !== b.item.label.length) {
      return a.item.label.length - b.item.label.length;
    }
    return a.index - b.index;
  });

  return scored.slice(0, limit).map((entry) => entry.item);
}
