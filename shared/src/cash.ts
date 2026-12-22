export type CashCount = { cents: number; at: string };

type CashRecord = { account: string; isDup: boolean; paymentType: string; dateUtc: string; amountCents: number };

/** Notes and coins only: Wallet files some phone payments under Cash. */
export const isPocket = (r: Pick<CashRecord, 'account' | 'isDup' | 'paymentType'>): boolean =>
  r.account === 'Cash' && !r.isDup && r.paymentType !== 'MOBILE_PAYMENT';

/** What should be in the pocket: the last count and every cash record dated after it. */
export const pocket = ({ count, records }: { count: CashCount | null; records: CashRecord[] }): number | null =>
  count && records.reduce((sum, r) => (isPocket(r) && Date.parse(r.dateUtc) > Date.parse(count.at) ? sum + r.amountCents : sum), count.cents);
