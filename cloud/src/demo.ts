/**
 * Which object serves an /api/ request. The header is the page's own mode and wins; navigations and
 * download links send none, so the cookie decides for them.
 */
export function objectName(headers: { get(name: string): string | null }): 'demo' | 'owner' {
  const header = headers.get('x-demo');
  if (header === '1') return 'demo';
  if (header === '0') return 'owner';
  return (headers.get('cookie') ?? '').split(';').some((c) => c.trim() === 'demo=1') ? 'demo' : 'owner';
}
