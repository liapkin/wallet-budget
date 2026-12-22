export function capsConfigError(caps: unknown, walletGroups: unknown, limitAlerts: unknown): string | undefined {
  if (limitAlerts !== undefined && typeof limitAlerts !== 'boolean') return 'limitAlerts must be true or false';
  const groups = (caps as { groups?: unknown } | null)?.groups;
  if (groups === undefined) return;
  if (!groups || typeof groups !== 'object' || Array.isArray(groups)) return 'caps.groups must be an object';
  for (const [group, cents] of Object.entries(groups)) {
    if (group === 'Takeout' || group === 'Kiosk') return `${group} has its own cap field`;
    if (!Array.isArray(walletGroups) || !walletGroups.includes(group)) return `unknown group in caps.groups: ${group}`;
    if (!Number.isSafeInteger(cents) || (cents as number) <= 0) return 'group limits must be positive integers';
  }
}
