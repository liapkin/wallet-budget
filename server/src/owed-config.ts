export function owedConfigError(owed: unknown): string | undefined {
  if (owed === undefined) return;
  if (!Array.isArray(owed)) return 'owed must be an array';
  if (owed.length > 100) return 'owed must have at most 100 entries';
  const ids = new Set<string>();
  for (const d of owed) {
    if (!d || typeof d !== 'object' || Array.isArray(d)) return 'owed entries must be objects';
    if (typeof d.id !== 'string' || !d.id || d.id.length > 60 || ids.has(d.id)) return 'owed id must be unique, 1 to 60 characters';
    ids.add(d.id);
    // a one- or two-letter name would match far too much
    if (typeof d.person !== 'string' || !/\p{L}{3}/u.test(d.person) || d.person.length > 80) return 'the name needs a word of at least 3 letters, up to 80 characters';
    if (!Number.isSafeInteger(d.cents) || d.cents <= 0) return 'owed cents must be a positive integer';
    if (d.side !== 'them' && d.side !== 'me') return 'owed side must be them or me';
    if (typeof d.since !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.since) || new Date(`${d.since}T00:00:00Z`).toJSON()?.slice(0, 10) !== d.since) return 'owed since must be a date';
    if (d.income !== undefined && typeof d.income !== 'boolean') return 'owed income must be true or false';
  }
}
