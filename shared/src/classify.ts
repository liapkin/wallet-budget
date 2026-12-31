import { foldText, foldWord } from './dedupe.ts';
import type { Config, Rec } from './types.ts';

export function classify(rec: Rec, cfg: Config): string {
  if (rec.groupOverride) return rec.groupOverride;
  const group = byRules(rec, cfg);
  // money moved between own accounts is neither spending nor income
  return rec.pairedTransfer && !cfg.wallet.excludedGroups.includes(group) ? 'Transfer' : group;
}

/** Whether a manual group or a keyword decides an expense, rather than its Wallet category. */
export const hasRule = (rec: Rec, cfg: Config): boolean =>
  !!rec.groupOverride || keywordHits(rec, cfg).some((k) => !cfg.wallet.incomeGroups.includes(k.group));

// every record is compared with every keyword, so each keyword is prepared once
const once = (fn: (s: string) => string) => {
  const seen = new Map<string, string>();
  return (s: string): string => {
    let v = seen.get(s);
    if (v === undefined) seen.set(s, (v = fn(s)));
    return v;
  };
};
const lower = once((s) => s.toLowerCase());
const foldedKeyword = once((s) => foldWord(s.toLowerCase()));

function keywordHits(rec: Rec, cfg: Config) {
  const note = rec.note.toLowerCase();
  const folded = foldText(note);
  // an all-Greek keyword stays Greek: ΑΤΜ must not match "treatment"
  return cfg.wallet.merchantKeywords.filter(({ keyword }) => note.includes(lower(keyword)) || folded.includes(foldedKeyword(keyword)));
}

function byRules(rec: Rec, cfg: Config): string {
  const hits = keywordHits(rec, cfg);
  // non-spending keywords win over Income so own-account transfers are not counted as income
  const skip = hits.find((k) => cfg.wallet.excludedGroups.includes(k.group));
  if (skip) return skip.group;
  const map = cfg.wallet.categoryMap;
  const byCat = (name?: string | null) => map.find((c) => c.walletCategory === name)?.group ??
    cfg.wallet.groups?.find((g) => g === name && !cfg.wallet.incomeGroups.includes(g));
  if (rec.type === 'Income') {
    if (hits[0]) return hits[0].group;
    // only excluded groups (e.g. Transfer) may come from the category map; other income stays Income
    const g = byCat(rec.category) ?? byCat(rec.parentCategory);
    return g && cfg.wallet.excludedGroups.includes(g) ? g : 'Income';
  }
  const spend = hits.find((k) => !cfg.wallet.incomeGroups.includes(k.group));
  if (spend) return spend.group;
  return byCat(rec.category) ?? byCat(rec.parentCategory) ?? 'Other';
}
