import { classify, hasRule } from './classify.ts';
import { merchantOf } from './insights.ts';
import type { Config, Rec } from './types.ts';

type Vote = { group: string; manual: boolean };

/** The group at least `min` votes and 80% of them agree on. */
function majority(votes: Vote[], min: number): string | null {
  const counts = new Map<string, number>();
  for (const v of votes) counts.set(v.group, (counts.get(v.group) ?? 0) + 1);
  const [group, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
  return n >= min && n * 5 >= votes.length * 4 ? group : null;
}

// corrections made by hand outvote what Wallet guessed
const agreed = (votes: Vote[]): string | null => majority(votes.filter((v) => v.manual), 2) ?? majority(votes, 3);

/** Visits expenses oldest first with the votes of the same merchant's earlier records; `visit` returns the record's group. */
function walk<T extends Rec>(recs: T[], cfg: Config, visit: (r: T, votes: Vote[]) => string): void {
  const history = new Map<string, Vote[]>();
  const skip = new Set([...cfg.wallet.excludedGroups, 'Other']);
  for (const r of recs.filter((x) => x.type === 'Expenses').sort((a, b) => a.dateUtc.localeCompare(b.dateUtc) || a.id - b.id)) {
    const merchant = merchantOf(r.note);
    if (!merchant) continue;
    const votes = history.get(merchant) ?? [];
    const group = visit(r, votes);
    if (!skip.has(group)) history.set(merchant, [...votes, { group, manual: !!r.groupOverride }]);
  }
}

/** Groups taught by a merchant's earlier records, by record id, for expenses no override or keyword decides. */
export function learnGroups(recs: Rec[], cfg: Config): Map<number, string> {
  const out = new Map<number, string>();
  walk(recs, cfg, (r, votes) => {
    const own = classify(r, cfg);
    if (cfg.wallet.excludedGroups.includes(own) || hasRule(r, cfg)) return own;
    const group = agreed(votes);
    if (!group || group === own) return own;
    out.set(r.id, group);
    return group;
  });
  return out;
}

/** Records since `since` whose merchant has a mixed history, so their group is only Wallet's guess. */
export function unsure(rows: (Rec & { grp: string })[], cfg: Config, since: string): number[] {
  const out: number[] = [];
  walk(rows, cfg, (r, votes) => {
    const mixed = votes.length >= 2 && votes.some((v) => v.group !== r.grp) && !agreed(votes);
    if (mixed && r.dateUtc >= since && r.grp !== 'Other' && !cfg.wallet.excludedGroups.includes(r.grp) && !hasRule(r, cfg)) out.push(r.id);
    return r.grp;
  });
  return out;
}
