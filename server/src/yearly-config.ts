export function yearlyConfigError(yearlyBills: unknown, weeklySummary: unknown): string | undefined {
  if (weeklySummary !== undefined && typeof weeklySummary !== 'boolean') return 'weeklySummary must be true or false';
  if (yearlyBills === undefined) return;
  if (!Array.isArray(yearlyBills)) return 'yearlyBills must be an array';
  if (yearlyBills.length > 100) return 'yearlyBills must have at most 100 entries';
  for (const b of yearlyBills) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return 'yearlyBills entries must be objects';
    if (typeof b.label !== 'string' || !b.label.trim() || b.label.length > 300) return 'yearly bill label must be 1 to 300 characters';
    if (!Number.isSafeInteger(b.cents) || b.cents <= 0) return 'yearly bill cents must be a positive integer';
    if (!Number.isInteger(b.month) || b.month < 1 || b.month > 12) return 'yearly bill month must be 1 to 12';
    // 2024 is a leap year, so 29 February is allowed
    if (!Number.isInteger(b.day) || b.day < 1 || b.day > new Date(Date.UTC(2024, b.month, 0)).getUTCDate()) return 'yearly bill day is not valid for the month';
  }
}
