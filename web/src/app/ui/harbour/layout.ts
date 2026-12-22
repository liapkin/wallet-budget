/** Where everything stands: the year climbs the hill to midsummer and comes down again, or winds up it on a phone. */

/** `e`: height above the quay. `h`: wall height. */
export type Spot = { x: number; e: number; h: number };

export type Layout = {
  /** Width of the world in art pixels; a wider view shows more sea and hills around it. */
  width: number;
  sea: number;
  spots: readonly Spot[];
  lighthouse: number;
  mill: number;
  /** The chapel, the stall and the stairs up the hill; the tall layout has no room for them. */
  chapel?: number;
  stall?: number;
  stairs?: number;
};

type Place = readonly [x: number, e: number, h: number];

const WIDE_SPOTS: readonly Place[] = [
  [12, 0, 46], [58, 0, 33], [34, 37, 33], [80, 40, 46], [62, 80, 33], [108, 88, 46],
  [175, 88, 46], [221, 80, 33], [204, 40, 46], [250, 37, 33], [226, 0, 33], [272, 0, 46],
];
/** Four rows of a quarter each, from the quay up. */
const TALL_SPOTS: readonly Place[] = [
  [4, 0, 33], [50, 0, 46], [96, 0, 33], [112, 40, 33], [66, 42, 33], [20, 38, 46],
  [5, 80, 33], [51, 82, 33], [97, 80, 46], [111, 120, 33], [65, 124, 33], [19, 118, 33],
];

const spot = ([x, e, h]: Place): Spot => ({ x, e, h });

/** `newest` (0 = January) is the running month: its quarter stands on the quay, older ones climb the hill. */
export function tallLayout(newest: number): Layout {
  const quarter = Math.floor(newest / 3);
  const spots = TALL_SPOTS.map((_, month) => spot(TALL_SPOTS[((quarter - Math.floor(month / 3) + 4) % 4) * 3 + (month % 3)]!));
  return { width: 196, sea: 186, spots, lighthouse: 166, mill: 156 };
}

export const wideLayout = (): Layout => ({
  width: 396, sea: 176, spots: WIDE_SPOTS.map(spot), lighthouse: 354, mill: 154, chapel: 132, stall: 172, stairs: 154,
});
