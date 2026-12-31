// The film as a script: one month with the app, told through what its owner does. Invented demo data only.
const CUT = 1 / 60;
/** The scenes in order, each with the seconds it takes to wipe over the one before. Never a dissolve: it would show one screen through the other. */
export const SCENES = { morning: 0, twice: 0.5, ask: CUT, pizza: 0.5, buy: CUT, payday: CUT, plan: CUT, owed: 0.5, watch: CUT, 'long-run': 0.5, recap: CUT, town: CUT, dusk: 0.7, night: 0.7, sunrise: 0.7, winter: 0.7, spring: 0.7, summer: 0.7, end: CUT };

const PHONE = { y: 40, s: 0.9 };
const SIDE = { left: { x: 130, text: [600, 250, 560] }, right: { x: 800, text: [110, 250, 580] } };
const DESK = { deskX: 112, deskY: 18, deskS: 0.825 };
const LOW = [112, 704, 1056];

export async function story(t) {
  const { wait, tween, set, say, press, type, scroll, beat } = t;

  const caption = async (words, box, low) => {
    await tween({ say: 0, sayY: -8 }, 220);
    await wait(240);
    await say(words, box, low);
    await set({ sayY: 14 });
    await tween({ say: 1, sayY: 0 }, 420);
  };
  /** Starts a scene: `ready` prepares it off camera, on an empty stage. */
  const scene = async (name, ready) => {
    await t.scene(name);
    await t.record(false);
    await set({ deskY: 900, phoneY: 900, leftY: 900, rightY: 900, say: 0, cursor: 0, strip: 118 });
    await ready?.();
    await wait(200);
    await t.record(true);
  };
  const pose = (device, side) => (device === 'desk' ? DESK : { phoneX: SIDE[side].x, phoneY: PHONE.y, phoneS: PHONE.s });
  const touch = (on) => t.run((v) => document.getElementById('cursor').classList.toggle('touch', v), on);
  /** The device is already there, so the join changes only its screen. */
  const place = async (device, side) => { await touch(device !== 'desk'); await set({ ...pose(device, side), strip: device === 'desk' ? 0 : 118 }); };
  /** The device comes in from below; the one before has just left. */
  const arrive = async (device, side) => {
    await touch(device !== 'desk');
    await set({ ...pose(device, side), [`${device}Y`]: 829 });
    await tween({ [`${device}Y`]: pose(device, side)[`${device}Y`], strip: device === 'desk' ? 0 : 118 }, 850);
    await wait(400);
  };
  /** Ends a scene: the words go first, so two captions never meet in a join. */
  const hold = async () => { await tween({ say: 0, cursor: 0 }, 260); await wait(800); };
  const leave = async (...devices) => { await tween({ ...Object.fromEntries(devices.map((d) => [`${d}Y`, 900])), say: 0, cursor: 0, strip: 118 }, 750); await wait(750); };
  /** Moves in on one part of the phone, or back out. */
  const lean = async (side, sel, text, scale = 1.2) => {
    if (!sel) { await tween(pose('phone', side), 900); return wait(900); }
    const e = await t.where('phone', sel, text);
    await tween({ phoneS: scale, phoneX: SIDE[side].x + 195 * (PHONE.s - scale), phoneY: Math.min(PHONE.y, Math.max(760 - 800 * scale, 400 - (e.top + e.h / 2) * scale)) }, 1000);
    await wait(1000);
  };
  /** Moves in on one part of the desktop, or back out. */
  const near = async (sel, text, scale = 1.25, closest) => {
    if (!sel) { await tween(DESK, 1300); return wait(1300); }
    const e = await t.where('desk', sel, text, closest);
    const fit = (v, size, room) => Math.min(24, Math.max(room - size - 24, v));
    await tween({ deskS: scale, deskX: fit(640 - (e.left + e.w / 2) * scale, 1280 * scale, 1280), deskY: fit(341 - (e.top + e.h / 2) * scale, 790 * scale, 682) }, 1400);
    await wait(1400);
  };
  const to = async (device, sel, text, { room = 120, ms = 1300, closest } = {}) => scroll(device, (await t.where(device, sel, text, closest)).page - room, ms);
  const { open } = t;

  // Before the film: one payment the app cannot place, as a bank would send it.
  await t.run(async () => {
    const send = (url, body, method = 'POST') => fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
    const row = await send('/api/records', { type: 'Expenses', amount: '18.40', note: 'TRATTORIA 88', account: 'Main Bank', date: '2026-10-15T12:38' });
    window.asked = row.id;
    const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    for (let n = 1; n < 12; n++) for (const h of ['stretch', 'read']) if (h === 'read' || n % 5) await fetch(`/api/habits/${day(n)}/${h}`, { method: 'PUT' });
  });

  // 1. Open it: the answer is one line
  await scene('morning', () => open('desk', '/month'));
  await arrive('desk');
  await caption({ step: 'Any morning', title: 'Open it. Read one line.', text: 'Your bank fills it in by itself. You see what is free to spend.' }, LOW, true);
  await wait(2600);
  await beat('one-line');
  await near('app-harbour .say', '', 1.2);
  await wait(2200);
  await beat('one-line-near');
  await near();
  await to('desk', '.hero', '', { room: 60 });
  await wait(1100);
  await beat('figures');
  await hold();

  // 1b. The bank reports a card payment twice
  await scene('twice', async () => { await open('desk', '/records'); await place('desk'); });
  await caption({ step: 'Paid once', title: 'Counted once', text: 'Banks often send a card payment twice. The copy is found and left out.' }, LOW, true);
  await press('desk', 'app-month-picker button', 'Previous', { rest: 500 });
  await press('desk', '.filters input[type=text], input.search', '', { ms: 500, rest: 100 });
  await type('desk', '.filters input[type=text], input.search', 'burger', 110);
  await press('desk', 'label.switch', 'duplicates', { ms: 600, rest: 500 });
  await tween({ cursor: 0 }, 300);
  await near('table.stack', '', 1.2);
  await wait(1700);
  await beat('duplicates');
  await leave('desk');

  // 2. A payment nobody could place: answered from the lock screen
  await scene('ask', () => t.run(() => {
    document.getElementById('note').innerHTML = '<small>Budget, now</small><b>What was this?</b>$18.40, TRATTORIA 88, Thu<div><span>Cafes &amp; eating out</span><span>Groceries</span></div>';
    document.getElementById('lock').hidden = false;
  }));
  await arrive('phone', 'right');
  await caption({ step: 'Lunch', title: 'It asks only when it cannot tell', text: 'A new shop? Answer from the lock screen. The app stays closed.' }, SIDE.right.text);
  await wait(300);
  await tween({ note: 1 }, 500);
  await wait(1700);
  await beat('question');
  const answer = await t.run(() => { const r = document.querySelector('#note span').getBoundingClientRect(); return { cx: r.x + r.width / 2, cy: r.y + r.height / 2 }; });
  await tween({ ...answer, cursor: 1 }, 700);
  await wait(750);
  await set({ ring: 0 });
  await tween({ ring: 1 }, 420);
  await t.run(async () => {
    document.querySelector('#note span').className = 'hit';
    await fetch('/api/records/bulk-group', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: [window.asked], group: 'Cafes & eating out' }) });
  });
  await wait(700);
  await beat('answered');
  await tween({ note: 0 }, 400);
  await hold();

  // 3. By hand: two fields, back to where you were, and the week's challenge has moved
  await scene('pizza', async () => { await open('phone', '/month'); await t.run(() => { document.getElementById('lock').hidden = true; }); await place('phone', 'right'); });
  await caption({ step: 'Pizza with a friend', title: 'Add it in five seconds', text: 'An amount and a note. The group is guessed from your past records.' }, SIDE.right.text);
  await wait(900);
  await press('phone', 'a.add', '', { rest: 700 });
  await press('phone', 'dialog input[name=amount]', '', { rest: 150 });
  await type('phone', 'dialog input[name=amount]', '14.50');
  await press('phone', 'dialog input[name=note]', '', { ms: 450, rest: 150 });
  await type('phone', 'dialog input[name=note]', 'pizza delivery order', 75);
  await wait(1300);
  await beat('add');
  await press('phone', 'dialog button.primary', '', { rest: 1500 });
  await tween({ cursor: 0 }, 300);
  await lean('right', 'app-harbour .say', '', 1.25);
  await wait(1500);
  await beat('added');
  await lean('right');
  await caption({ step: 'All week', title: 'One small challenge', text: 'One takeout fewer than usual. That pizza was this week’s order.' }, SIDE.right.text);
  await to('phone', 'app-challenge', '', { room: 300 });
  await lean('right', 'app-challenge', '', 1.25);
  await wait(2200);
  await beat('challenge');
  await leave('phone');

  // 4. Something tempting
  await scene('buy', () => open('desk', '/forecast'));
  await arrive('desk');
  await caption({ step: 'Something tempting', title: 'Ask before you buy', text: 'It knows your bills, your payday and your fun money.' }, LOW, true);
  await to('desk', '.afford', '', { room: 150 });
  await near('.afford', '', 1.3);
  await press('desk', '.afford input', '', { rest: 200 });
  await type('desk', '.afford input', '120', 160);
  await wait(1700);
  await beat('afford-yes');
  await type('desk', '.afford input', '900', 160);
  await wait(1900);
  await beat('afford-no');
  await tween({ cursor: 0 }, 300);
  await near();
  await hold();

  // 5. Payday
  await scene('payday', () => place('desk'));
  await caption({ step: 'Payday', title: 'Every dollar gets a job', text: 'Bills and daily spending first. Make the transfers, then tick them.' }, LOW, true);
  await to('desk', 'app-payday-plan', '', { room: 300 });
  await near('app-payday-plan', '', 1.12);
  await wait(900);
  await beat('payday');
  await press('desk', 'app-payday-plan input[type=checkbox]', '', { rest: 1600 });
  await beat('payday-ticked');
  await tween({ cursor: 0 }, 300);
  await wait(300);
  await leave('desk');

  // 6. The plan looks after itself
  await scene('plan', () => open('phone', '/month'));
  await arrive('phone', 'left');
  await caption({ step: 'Once a month', title: 'Autopilot sets the plan', text: 'It compares your limits with real life, says why, and asks once.' }, SIDE.left.text);
  await to('phone', 'app-autopilot', '', { room: 370 });
  await lean('left', 'app-autopilot', '');
  await wait(2200);
  await beat('autopilot');
  await press('phone', 'app-autopilot button.primary', '', { rest: 1700 });
  await beat('autopilot-done');
  await lean('left');
  await hold();

  // 7. Money lent
  await scene('owed', async () => { await open('phone', '/owed'); await place('phone', 'left'); });
  await caption({ step: 'Lent a friend money', title: 'It spots the repayment', text: 'The bank transfer is matched by name. You track nothing.' }, SIDE.left.text);
  await wait(900);
  await lean('left', 'section', 'Sam', 1.25);
  await wait(2200);
  await beat('owed');
  await leave('phone');

  // 8. What it watches meanwhile
  const three = { leftX: 60, phoneX: 492, rightX: 924, leftS: 0.76, phoneS: 0.76, rightS: 0.76 };
  await scene('watch', async () => { await open('left', '/recurring'); await open('right', '/habits'); await open('phone', '/groceries'); await touch(true); await set({ ...three, leftY: 829, phoneY: 829, rightY: 829 }); });
  await tween({ leftY: 24, strip: 0 }, 850);
  await tween({ phoneY: 24 }, 850, 150);
  await tween({ rightY: 24 }, 850, 300);
  await wait(900);
  await caption({ step: 'In the background', title: 'Bills, groceries and habits, kept in step', text: 'Price rises are flagged, the shopping list fits the budget, streaks grow.' }, LOW, true);
  await t.run(() => { for (const [d, y] of [['left', 420], ['phone', 330], ['right', 180]]) tour.scroll(d, y, 2600); });
  await wait(1700);
  await press('phone', '.shop-row', 'Tomatoes', { ms: 600, rest: 150 });
  await press('phone', '.shop-row', 'Bananas', { ms: 350, rest: 900 });
  await beat('meanwhile');
  await hold();
  await scene('long-run', async () => { await open('left', '/goals'); await open('right', '/meals'); await open('phone', '/networth'); await set({ ...three, leftY: 24, phoneY: 24, rightY: 24, strip: 0 }); });
  await caption({ step: 'In the long run', title: 'Goals, net worth and what you eat', text: 'Savings jars fill, the balance grows, and the meal plan feeds the shopping list.' }, LOW, true);
  await wait(900);
  await t.run(() => { for (const [d, y] of [['left', 220], ['phone', 200], ['right', 420]]) tour.scroll(d, y, 2200); });
  await wait(2600);
  await beat('long-run');
  await leave('left', 'phone', 'right');

  // 9. The month ends as a story
  await scene('recap', () => open('phone', '/month'));
  await arrive('phone', 'right');
  await caption({ step: 'Month end', title: 'Look back in a minute', text: 'What you spent, what changed, what to do next. No spreadsheet.' }, SIDE.right.text);
  await press('phone', 'button', 'Recap', { rest: 1500 });
  await beat('recap');
  for (let i = 0; i < 2; i++) { await press('phone', 'button[aria-label="Next slide"]', '', { ms: i ? 120 : 500, rest: 1500 }); await beat(`recap-${i + 2}`); }
  await leave('phone');

  // 10. And the year becomes a town
  await scene('town', () => open('desk', '/month'));
  await arrive('desk');
  await caption({ step: 'All year', title: 'Every month builds a house', text: 'The town follows your budget and the real seasons.' }, LOW, true);
  await wait(900);
  for (let i = 0; i < 3; i++) await press('desk', 'app-month-picker button', 'Previous', { ms: i ? 60 : 800, rest: 900 });
  await tween({ cursor: 0 }, 300);
  await wait(1300);
  const LIGHT = { dusk: '2026-10-15T16:30:00Z', night: '2026-10-15T19:00:00Z', sunrise: '2027-01-15T06:30:00Z', winter: '2027-01-15T11:00:00Z', spring: '2027-04-15T10:00:00Z', summer: '2027-07-15T10:00:00Z' };
  for (const [name, iso] of Object.entries(LIGHT)) {
    // the caption stays through these wipes, so only the light changes
    await scene(name, async () => { await t.date(iso); await place('desk'); await set({ say: 1 }); await wait(800); });
    await wait(1900);
    await beat(name);
    await wait(900);
  }
  await leave('desk');

  await scene('end');
  await caption({ title: 'Your bank fills it in.<br>You decide.', text: 'Budget tracker. Desktop and phone, on your own server.' }, [240, 290, 800]);
  await wait(2900);
  await beat('end');
}
