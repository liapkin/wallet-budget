const cents = (v: unknown): boolean => Number.isSafeInteger(v) && (v as number) >= 0;

export function autoplanConfigError(autoplan: any): string | undefined {
  if (autoplan === undefined) return;
  if (!autoplan || typeof autoplan !== 'object' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(autoplan.month)) return 'autoplan month must be YYYY-MM';
  const { before } = autoplan;
  if (before === null) return;
  const core = before?.core;
  if (!core || typeof core !== 'object' || Array.isArray(core)) return 'autoplan before must be null or a plan';
  if (![before.fun, before.sinking, before.takeout, before.kiosk, ...Object.values(core)].every(cents)) return 'autoplan amounts must be whole cents';
}
