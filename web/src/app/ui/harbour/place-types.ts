/** What each page's scene shows. Built from numbers the page already has. */
export type Place =
  /** `height` 0..1: how far the lighthouse is built. */
  | { kind: 'networth'; height: number }
  /** `progress` 0..1 of all goals together; 1 launches the ship. */
  | { kind: 'goals'; progress: number }
  | { kind: 'forecast'; weather: 'storm' | 'cloud' | 'clear' }
  /** Days until each of the next payments, at most three; none left this week: moored ferries with flags. */
  | { kind: 'recurring'; days: readonly number[] }
  /** Coin stacks, 0..6. */
  | { kind: 'cash'; stacks: number }
  /** Receipts in the bucket, 0..7. */
  | { kind: 'records'; receipts: number }
  /** Planned spending as a share of income; above 1 the boat sits too low. */
  | { kind: 'budget'; load: number }
  /** `filled` 0..1 of the list ticked off. */
  | { kind: 'groceries'; filled: number }
  /** The last seven days, oldest first: habits kept or not. */
  | { kind: 'habits'; days: readonly boolean[] };

export type PlaceMood = 'happy' | 'calm' | 'worried';
