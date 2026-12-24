export type CashCount = { cents: number; at: string };

// createdInApp is 0 or 1 when it comes straight from SQLite
type CashRecord = { account: string; isDup: boolean; paymentType: string; dateUtc: string; amountCents: number; createdInApp?: boolean | number };

/**
 * Notes and coins only: Wallet files some phone payments under Cash.
 * What this app wrote to Cash is always cash, whatever payment type Wallet gives it.
 */
export const isPocket = (r: Pick<CashRecord, 'account' | 'isDup' | 'paymentType' | 'createdInApp'>): boolean =>
  r.account === 'Cash' && !r.isDup && (!!r.createdInApp || r.paymentType !== 'MOBILE_PAYMENT');

/** What should be in the pocket: the last count and every cash record dated after it. */
export const pocket = ({ count, records }: { count: CashCount | null; records: CashRecord[] }): number | null =>
  count && records.reduce((sum, r) => (isPocket(r) && Date.parse(r.dateUtc) > Date.parse(count.at) ? sum + r.amountCents : sum), count.cents);
