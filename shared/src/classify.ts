import { foldText, foldWord } from './dedupe.ts';
import type { Config, Rec } from './types.ts';

export function classify(rec: Rec, cfg: Config): string {
  if (rec.groupOverride) return rec.groupOverride;
  const group = byRules(rec, cfg);
  // money moved between own accounts is neither spending nor income
  return rec.pairedTransfer && !cfg.wallet.excludedGroups.includes(group) ? 'Transfer' : group;
}

function byRules(rec: Rec, cfg: Config): string {
  const note = rec.note.toLowerCase();
  const folded = foldText(note);
  const hits = cfg.wallet.merchantKeywords.filter(({ keyword }) => {
    const k = keyword.toLowerCase();
    // an all-Greek keyword stays Greek: ΑΤΜ must not match "treatment"
    return note.includes(k) || folded.includes(foldWord(k));
  });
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
