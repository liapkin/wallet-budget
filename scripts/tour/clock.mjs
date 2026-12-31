// Preload for the demo server: it believes the day is TOUR_DATE, the day the story plays on. Time still runs.
const Real = Date;
const shift = Real.parse(process.env.TOUR_DATE ?? '2026-10-15T10:00:00Z') - Real.now();
globalThis.Date = class extends Real {
  constructor(...args) { if (args.length) super(...args); else super(Real.now() + shift); }
  static now() { return Real.now() + shift; }
};
