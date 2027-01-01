# Spec

All amounts use one database currency, EUR or USD, stored as integer cents. Missing currency in legacy configs means EUR. Currency can change only before records, core actuals or accounts exist; changing it never converts amounts. New normal databases default to EUR; demo uses USD. Wallet sync, writes and `.xls` imports support EUR databases only; exports containing non-EUR records are rejected. Starting values come from `config/seed-config.json` if present, else `config/seed-config.example.json`. Acceptance values for a specific dataset live in docs/SPEC.local.md and *.local.test.ts.

## 1. Goal

One screen that answers: where does this month stand against the plan, per category, without typing.

Non-goals: multi-user, bank connections of its own, investment execution, native mobile app, offline financial data or edits.

Optional hosting: the owner's private Cloudflare deployment uses Workers Static Assets, one SQLite-backed Durable Object and owner-only Cloudflare Access on a free `workers.dev` address. The Android app installs from Chrome as an online-only PWA. Local mode and demo remain supported; hosted and local databases do not synchronize. Hosting stays on the free tier and must be verified against its limits before migration and cutover. See `docs/HOSTING.md` for deployment and recovery.

Read cache: results are cached until a write changes data they read. Hosted, the costly small ones are also kept in the `read_cache` table so they survive eviction; it is emptied on any such write and on a new Worker version, is off during migration and recovery, and is never migrated or exported.

## 2. Data source: Wallet (BudgetBakers)

### Sync

- One request tells whether anything changed (`x-last-data-change-rev`); if nothing did, only balances and prices are refreshed.
- Once a week all records are compared.
- A record is removed only when two complete lists in the same sync lack it.
- When a pending record is replaced by a settled one with a new id, its chosen group and core link move over.
- A record without a usable euro amount or date is skipped with a warning.
- A dropped connection is retried up to 3 times, a minute apart.

### API

- Base URL `https://rest.budgetbakers.com/wallet`. OpenAPI: `https://rest.budgetbakers.com/wallet/openapi/ui`. Read the OpenAPI document for exact paths and record fields before writing the client.
- Auth: `Authorization: Bearer <token>`. Premium plan required. Token is generated in the Wallet web app settings.
- Pagination: `limit` (default 30, max 200), `offset`; the response carries `nextOffset`.
- Filters use prefixes: `eq.`, `contains.`, `contains-i.`, `gt.`, `gte.`, `lt.`, `lte.`. Date-only values are whole-day UTC.
- Rate limit: 300 requests an hour, token bucket. On `429` honour `Retry-After`. Headers `X-RateLimit-Limit`, `X-RateLimit-Remaining`.
- Write calls exist (create, update, delete). They are off by default; see CLAUDE.md.

### Export file (fallback and test fixture)

Wallet exports `.xls` with a `Records` sheet and these columns, in order:

`account, category, currency, amount, ref_currency_amount, type, payment_type, payment_type_local, note, date, gps_latitude, gps_longitude, gps_accuracy_in_meters, warranty_in_month, transfer, payee, labels, envelope_id, custom_category`

- `amount` is negative for expenses. `type` is `Expenses` or `Income`.
- `payment_type` is `CASH`, `MOBILE_PAYMENT` or `TRANSFER`.
- Ignore the `Debts` sheet.

### Data quality caveats

- A payment can be stored twice: once as `MOBILE_PAYMENT` when paid, once as `TRANSFER` when the bank feed posts it, up to a week later. The two copies may carry different Wallet categories.
- Bank-feed timestamps are often midnight-ish on the posting date, not the purchase time.
- Wallet categories are unreliable. The same merchant can appear under several categories. Classify by merchant first.
- Months before the bank feed was connected may hold only hand-entered records and are lower bounds.
- Duplicates the rule below does not catch (amounts differing by cents) are not handled automatically.

## 3. Domain rules

### Duplicates

A record is a duplicate when its `payment_type` is `MOBILE_PAYMENT` and a `TRANSFER` record with the same amount exists dated from 1 day before to 7 days after it. Keep the `TRANSFER` record. Each `TRANSFER` absorbs at most one `MOBILE_PAYMENT`. Duplicates are flagged, never deleted, and excluded from every total. A spending record is never matched with a `Cash withdrawal`: taking cash out is not the payment made with it.

Matching runs in two rounds: first pairs whose names look alike, then the rest. Each round takes `MOBILE_PAYMENT` records by date and gives each the nearest free `TRANSFER` in time (ties: the earlier). Names look alike when a word of 3 or more letters or digits in one note equals or starts a word in the other (case, accents and card noise ignored).

A `TRANSFER` record is also a duplicate when it copies an earlier `TRANSFER` with Athens local time saved as UTC: same account, same amount, names that look alike, and a gap within 60 seconds of the Athens offset at that moment (3 hours in summer, 2 in winter). The earlier record is kept, and can still absorb its `MOBILE_PAYMENT`.

A pair is doubtful when both notes have words and none match. It is still hidden; the Inbox asks about doubtful expense pairs of the last 13 months. "Same payment" keeps it hidden and stops asking. "Different" counts both again and the two are never matched with each other. A record used by a confirmed pair is not matched a second time.

### Cash

An ATM withdrawal (Wallet record, group `Cash withdrawal`, expense, not a duplicate, account other than `Cash`, last 60 days) is unpaired when neither it nor any record mirroring it is a Wallet transfer. The Inbox "Cash" segment lists unpaired withdrawals; "Add to Cash" creates, after the user confirms, the `Cash` side of the transfer in Wallet, paired to the existing withdrawal. That side is grouped `Cash withdrawal`, so it counts as neither income nor spending.

Both this and cash splits act only on settled records (Wallet `recordState` `cleared` or `reconciled`); pending ones are not listed and cannot be posted.

After each successful API sync (local or hosted; never in demo; EUR database and EUR `Cash` account only) the app creates the `Cash` side itself, without confirmation, for unpaired withdrawals dated within the last 7 days; older ones keep the button. Each withdrawal gets one automatic attempt, claimed before the request (also claimed by the button), so a failed or unclear answer is not retried and a record the user deletes is not recreated. A pending withdrawal uses no attempt and is picked up by the sync that sees it cleared. It is skipped when `Cash` already has an unpaired income record of the same amount dated within 3 days of the withdrawal, or a duplicate of the withdrawal is already a transfer. A failure adds a sync warning and does not fail the sync. Splitting stays manual.

Adding the `Cash` side also adds the amount to the stored `Cash` balance, until the next sync reads Wallet's own. The `Cash` balance shows on Month (Money & goals) and as its own Net worth column.

### Cash splits

Core lines marked "Paid in cash" and fed by records (`wallet:` source) can be paid from payroll cash. The Inbox lists `Cash withdrawal` expenses of the payroll account from the last 60 days that are not yet decided. It suggests, in line order, each cash line's unpaid amount for that month (plan minus actual, nothing for a non-standing line with no value), capped by the withdrawal. After the user confirms, and only once the withdrawal is a transfer to `Cash`, each part becomes a Wallet expense in `Cash`, dated like the withdrawal and grouped as the line's first group. An optional amount becomes a new Wallet transfer from `Cash` to the emergency goal's deposit account, grouped `Transfer` on both sides. The parts never exceed the withdrawal. A withdrawal is decided once (split or skip); an unclear or partial Wallet answer also counts as decided, so nothing is created twice.

### Groups

A paired Wallet transfer (`transfer.type` `paired`) is grouped `Transfer`, so it is neither spending nor income, unless a manual override is set or the rules below already give another excluded group. Unpaired transfers follow the rules below.

Precedence, first match wins:

1. A manual group override on the record.
2. A merchant keyword of an excluded (non-spending) group, any record type.
3. Income record: the first merchant keyword match (an income group, Reimbursements, or a spending group such as a refund); else the Wallet category map, but only when it points to an excluded group; else `Income`.
4. Expense record: the first merchant keyword match, ignoring keywords of income groups; else the Wallet category map, where a category with no entry but the exact name of a non-income group is that group; else `Other`.

Learning (`shared/src/learn.ts`): for an expense that no override or keyword decides, the same merchant's earlier records (`merchantOf`, oldest first) win over its Wallet category when at least three of them, and at least 80%, share a group. Manual overrides are counted on their own first and need only two, so two agreeing corrections outvote older guesses. Excluded groups and `Other` neither learn nor teach. Later records never change earlier ones.

The Inbox segment "To check" (`GET /api/unclassified`) lists records in `Other`, and those of the last 2 months whose merchant has at least two earlier records without such agreement; accepting the shown group stores it as an override.

Keywords are case-insensitive substring matches on `note`; a keyword with Latin letters also matches a note written with Greek lookalikes (Ε, Ο, Τ...), as banks mix them. `wallet.incomeGroups` lists the groups that count as income; `Income` is always in it and is the fallback for unmatched income.

An Income record in a non-income group counts as negative spend in that group. If Reimbursements is in `allocation.funGroups`, paybacks reduce fun; a Wolt refund reduces Takeout. The income total (`/api/summary`) sums records in `incomeGroups` only, so transfers, top-ups and reimbursements are left out.

Keywords, the category map, the group list, the excluded groups and the income groups are config. Unclassified merchants must be easy to assign in the UI; assigning one adds a keyword.

### Months

A record belongs to the month of its date in Europe/Athens. Exception: an income record whose note contains one of `income.advanceKeywords` (a salary advance) and is dated day 20 or later belongs to the next month. Counts ("orders", "visits") are the number of non-duplicate records in the group.

### Recurring payments

`shared/src/recurring.ts`, served by `GET /api/recurring`. Input is non-duplicate spend from the 13 months to the current one; excluded groups (e.g. Loan) and Income are not spend and are left out.

- Payments are grouped by bill name (`billWords`): the note without payment words, with Greek in Latin letters, so `ΠΛΗΡΩΜΗ Δ.Ε.Η.` and `DEI BILL PAYMENT` are one bill. A renamed company is joined to its old name when it starts within 75 days after the old one stops, in the same group, with two words in common.
- Bill groups are the Wallet groups that feed core lines. When most payments of such a group have no note, or only its name (rent), the group itself is one bill.
- A bill needs at least 3 payments in a run that ends at its latest payment. Every gap between consecutive payments is 25 to 36 days, and each amount is within 50% of the run's median.
- In a bill group the gaps may be 20 to 45 days, with one skipped month when there are more than 3 payments, or all 50 to 75 days (every 2 months) or 80 to 105 (every 3). Amounts may be from a third to three times the median.
- When a merchant's payments follow no pattern together, those within 2% of one price are tried alone, so a subscription is found among other purchases.
- When an amount is more than 10% off the median, and it is not a price rise, the bill shows its median and its range.
- A bill more than 5 days past due is `late`: it leaves the total, and the forecast expects only its next date. It is dropped 45 days after its last payment; in a bill group, 45 days plus 30 for each month of its interval. The Ended button stores `ended:<merchant>:<last day>` in `notice_dismissed`, so a later payment brings the bill back.
- Next due: the run's most frequent day of month, placed in the month nearest to one interval after the last payment; clamped to month end.
- Price rise: when all earlier payments are within 1% of their median and the latest is more than 2% above it, the item carries the old and new amounts.
- Response: items sorted by next due day, then merchant, and their total. The payee is never returned.

### Phone answers

`shared/src/ask.ts`, `config.askOnPhone` (omitted means off), hosted only.

- A notification asks what an unclear payment was (the Inbox "To check" list) and offers up to two groups as buttons. A tap saves the group as a manual correction; if that fails, the Inbox opens.
- At most two a day, 09:00 to 20:59 local time, payments of the last 7 days from 5.00 up, each asked once. The first check after turning it on only records what is there. State is `sync_state` key `questions`, written before sending.
- It is the only notification that shows amounts and shops, so it is off by default and Settings says so. Digits in notes and account names are removed.
- An answer carries the payment's time; if the record is gone or changed it is refused and the Inbox opens. Nothing is asked while a sync is unfinished.
- A group picked on a phone record is kept when the bank record replaces it as the counted one.

### Weekly challenge

`shared/src/challenge.ts`, `config.challenge` (`group`, `since`: a Monday), `GET /api/challenge`. Started and stopped on a fun group's Analysis page, shown on Month while it runs.

- Weeks run Monday to Sunday, local time. The target is one payment fewer than the median of the 8 weeks before, rounded down, at least 1; weeks before the group's first record are left out.
- A finished week is won at the target or below. The running week is open until it passes the target.
- Kept money: for each won week, the median spend of the 8 weeks before minus the week's own, not below 0.
- Pip's boat flies one pennant for each week won in a row, up to 7; none with amounts hidden.

### Money owed

`shared/src/owed.ts`, `config.owed`, `GET /api/owed`, screen Owed.

- A debt has a name, an amount, a side (`them` owes the user, or `me`: the user owes) and the day it began.
- A record repays a debt when it is not a duplicate, is dated from that day on, is income for `them` or an expense for `me`, its note holds every word of the name (case, accents and lookalike letters ignored), and it is no larger than what is left. Records are taken by date; each repays one debt, the oldest that fits.
- Repayments are grouped `Transfer`, so they are neither income nor spending, unless the record has a manual group or the debt has `income: true`.
- What is still owed is not in the forecast.
- Deleting a debt makes its repayments count again; the screen asks first.

### Yearly bills

`shared/src/yearly.ts`, `server/src/yearly-config.ts`, served with recurring as `yearly` by `GET /api/recurring`.

- Bills are config: `config.yearlyBills` (label, cents, month, day; at most 100). Validated on `PUT /api/config`. Day 29 February is allowed.
- Next due: this year's date when it is not before today, else next year's; day clamped to month end.
- Suggestions: a non-duplicate spend merchant in the last 26 months, not a monthly recurring item or an existing bill, that is charged again 350 to 380 days after an earlier payment at about the same amount (within 50% of the midpoint), with its latest payment within 380 days and at most 4 payments in that time.
- Set-aside: year = sum of bills + `allocation.annualIrregulars`; month = year ÷ 12, rounded up.

### Forecast

`shared/src/forecast.ts`, `forecastOutlook` in `server/src/outlook.ts`, served by `GET /api/forecast`.

- Start balance: the payroll account (`allocation.payrollAccount`). No forecast when it is unset or has no balance.
- Paydays: from income on the payroll account in the `Salary` group (every income group when there is no such group) of at least a fifth of net salary. A payday is pay within 5 days of the same day of the month in at least 2 of the 3 complete months before today; the month end and the first days of the next month count as neighbours. Its day is the median, the later of two middle days; its amount the median, the lower of two middle amounts. The largest payday then takes net salary minus the others, so back pay, overtime and bonuses in a deposit do not raise the forecast. With no such income, one payday on day 31 at net salary.
- Bonuses: `income.bonusMonths` fractions of salary, paid with the last payday of the month, unless extra pay of at least a fifth of net salary already arrived on the payroll account that month (salary or unmatched `Income`), on its own or on top of a salary.
- Bills: recurring items from non-duplicate spend, plus records in `wallet.excludedGroups` other than Transfer, Cash withdrawal and Investing (loans leave the account).
- Pay already received within 5 days of a payday settles it (the closest amount first), also across a month boundary; pay up to 5 days late is expected tomorrow.
- Usual spend: median of the non-bill spend of up to the last 3 complete months (from `wallet.completeFrom`); spread per day as × 12 ÷ 365.
- Daily path: 90 days ahead (horizon); each day subtracts the usual spend and adds the events of that day.
- Safe to spend: the lowest balance before the next payday (the whole horizon without one), floored at 0. `belowZeroDay` is the first day below 0 in that window.

### Can I afford it?

`shared/src/afford.ts`, on the Forecast screen. For a price, given the forecast, fun left this month, and the sinking monthly cap:

- Fun left after the purchase.
- Lowest balance before payday minus the price; short when below 0.
- Months of sinking-fund saving the price equals (one decimal; left out without a cap).
- Invested for 10 years instead, in today's money, at gross return minus TER, deflated by inflation.

### Notices

`shared/src/notices.ts`, `noticesOutlook` in `server/src/outlook.ts`, served by `GET /api/notices`. Pip shows at most 5, most urgent first. Dismissing stores the key in `notice_dismissed`; a dismissed key never returns.

| Kind | Condition |
| --- | --- |
| `short` | Forecast goes below 0 before the next payday. Key `short:YYYY-MM`. |
| `twice` | Same merchant, same account and same amount on two records within 1 day, the later in the last 14 days, and that merchant was not charged like this before. Amount at least 1% of net salary or 5.00, whichever is lower. |
| `limit` | A group at 80% or more of its limit this month (Group limits). Key `limit:<group>:YYYY-MM`. |
| `missing` | A recurring bill whose next due day is more than 5 days ago. |
| `rise` | A recurring bill with a price rise (see Recurring payments). |
| `large` | A spend in the last 14 days, not a known recurring merchant, above 3 times the median of its group over the 6 months before, with at least 8 such records and above 2% of net salary. |
| `new` | A recurring bill with exactly 3 payments, all the merchant's records, whose first payment is at least 35 days after the start of the history. |
| `hot` | From day 10 of the month: a group whose month to date is above 1.5 times its usual spend by that day (average of up to 3 prior months), by more than 1% of net salary; not when the group already has a `large` notice. |
| `yearly` | A yearly bill due in 0 to 30 days. |
| `recap` | Days 1 to 7 of the month, when the previous month has spend. Key `recap:YYYY-MM`. |
| `count` | The last cash count is 7 or more days old and `Cash` is not hidden. Key `count:<day of count>:<whole weeks since>`, so a dismissal lasts until the next week. Lowest priority. |

### Quick entry

`shared/src/quick-entry.ts` parses one typed line such as `coffee 3,50 yesterday`: a note, an amount (`.` or `,` decimals, optional € or $ next to it), and an optional date. Dates: today, yesterday, the day before yesterday, a weekday name (the latest one up to today), `d/m` (latest past date) or `d/m/yyyy`. Without a note or a valid amount, nothing is parsed.

`suggest` in `server/src/outlook.ts`, served by `GET /api/suggest?note=`: the group from a merchant keyword, else the group of similar past records at confidence 0.5 or more, else of a past record whose name sounds the same (`shared/src/sounds.ts`: Greek and Latin letters alike, one letter off in six); never used for bank records. A cost that was said also takes over that record's spelling; the Wallet category most often used for the same merchant in the last 24 months.

### Voice

Hosted only, in the add form. `web/src/app/ui/mic.ts` records up to 30 seconds and turns it into 16 kHz mono WAV on the device; silence is not sent. `cloud/src/voice.ts` (`POST /api/transcribe`, owner only, not in the demo) passes it to Whisper (`@cf/openai/whisper-large-v3-turbo`) on Workers AI and returns the text. The app stores and logs neither the sound nor the text. It is asked in English and in Greek; a reading with a cost in it wins, then the one the model is surer of, and the form offers the other.

`parseSpoken` in `shared/src/quick-entry.ts` finds up to 10 costs in the text, number words included, in English and Greek. Each fills the add form in turn ("1 of 3"), on the `Cash` account; nothing is saved without Add. When no amount is heard, the text goes into the note.

### Weekly summary

`shared/src/weekly.ts`, `cloud/src/schedule.ts`. Hosted only; local mode sends nothing.

- Sent on Sunday at 18:00 Europe/Athens, at most once per summary time. The check time is stored in `sync_state` before sending, so a retry does not send twice.
- Off when `config.weeklySummary` is false; omitted means on.
- Sent only to subscribed push devices.
- Text: the month verdict level (nothing for none), bills due in the next 6 days, and the number of notices. Never amounts, merchants or group names.

### Daily alerts

`sendDaily` in `cloud/src/schedule.ts`, `dailyFacts` in `server/src/outlook.ts`. Hosted only.

- Checked once per Athens day, at the first alarm from 09:00 to 20:59. State in `sync_state` key `daily_alerts`, stored before sending.
- Bills (`config.billReminders`, omitted means on): the number of recurring and yearly bills due tomorrow and of yearly bills due in exactly 7 days.
- Payday (`config.paydayAlert`, omitted means on): once for each new payday of the payday plan. The first check only records it.
- Sync (always on): the last successful sync is over 12 hours old. Told once, then again only after a check has seen a newer sync.
- Never amounts, merchants or group names.

### Pip's harbour

`shared/src/harbour.ts`, computed in the browser from what Month already loads; nothing is stored.

- Twelve houses, January to December. Each stands for the most recent such month up to today, so in January the other houses show last year.
- A finished month looks good (within), tight (funOver, or no plan), over, or red (deficit), judged as on its Month page. Correcting its records changes its house.
- The running month is a building site that rises with the days. A month without records or before `wallet.completeFrom` is an empty plot.
- The lighthouse reaches as far as the finished months went well on average.

### Pip on every page

`web/src/app/place-facts.ts`, computed in the browser from what each page already loads. A scene sits under the page head only when the page has data.

- Net worth: the lighthouse height grows with the logarithm of the total (0.15 at least, 0 at or below zero, full at 1,000,000). Happy when up on 30 days ago, worried when down more than 2%.
- Goals: progress of all goals together, each capped at its target; happy when all are met.
- Forecast: storm when the balance goes below zero, cloud when the lowest point is under a tenth of the net salary, else clear.
- Recurring: days to the next three payments, yearly bills included, due within 7 days.
- Cash: 0 to 6 coin stacks, stepping at 10, 20, 50, 100 and 200; worried under 10.
- Records: the running month shows one receipt per 4 records of the last 7 days, an earlier month one per 16 records, at most 7. No amounts; never worried. Hidden while searching or filtering by group or account.
- Budget: load is core, fun and sinking over the net salary (investing is what is left); worried above 1, happy up to 0.8. It follows the draft.
- Groceries: share ticked; on a phone only in shopping mode.
- Habits: the last seven days, kept when every current habit was done; happy once today is done.
- With amounts hidden the lighthouse and the coin stacks keep one size.

### Cash pocket

`shared/src/cash.ts`, `GET /api/cash`, `PUT /api/cash/count`. Nothing is written to Wallet.

- Pocket = the last counted amount + the `Cash` records dated after the count, without duplicates and `MOBILE_PAYMENT` records. A `Cash` record this app created counts whatever its payment type. Unknown before the first count.
- A record dated before the count does not change the pocket, even when it arrives later.
- A count returns the gap: pocket before minus counted. It is stored in `sync_state` key `cash_count`.
- No `Cash` account, or `Cash` in `allocation.hiddenAccounts`: no pocket.
- Once counted, the pocket is the `Cash` balance everywhere: Month, Net worth, the balance total and goals. In the balance history it applies from the day of the last count; earlier days keep Wallet's. `/cash` also shows Wallet's own figure when it differs.
- The list covers the last 60 days.
- Quick cash: up to 12 saved buttons in `config.cashButtons` (label of 1 to 60 characters, positive cents). A button opens the add form filled in; it never writes by itself.

### Group limits

`capsFor` and `closeLimits` in `shared/src/budget.ts`.

- `caps.groups` (optional): monthly limit in cents per spending group. The group must be in `wallet.groups`; Takeout and Kiosk keep their own fields. It follows `applyFrom` and the buffer month.
- Close: spend at 80% or more of a limit above 0. Over: spend above it. Takeout and Kiosk caps count too.
- Push, hosted only, off when `config.limitAlerts` is false: one notification per check when a group is newly close, once per group and month. The text never names amounts, merchants or groups. State is `sync_state` key `limit_alerts`, written before sending; the first run only records.

### Payday plan

`shared/src/payday.ts`, `GET /api/payday`. No plan without a forecast.

- Paid on: the latest salary (at least a fifth of net salary, on the payroll account) in the last 5 days.
- Bills: bill and yearly events before the next payday. Everyday money: usual daily spend × days until the next payday. Without a next payday, both cover 30 days.
- Transfers: last month's month-end transfers not marked done, in order, each capped by what is left after bills and everyday money.
- Left = balance − bills − everyday − transfers. When bills and everyday money exceed the balance, the difference is shown as short.

### What if

`whatIf` in `shared/src/forecast.ts`, run in the browser on the forecast.

- A monthly bill's cost changes by the given amount, not below 0. Cancelled bills (monthly or yearly) are removed. Pay is unchanged.
- Extra saving leaves the account on the first day of each following month.
- Balances, safe to spend, lowest point, the first day below 0 and next payday are recomputed.

## 4. Budget model

Fixed amounts in the database currency, not percentages.

- Net income per year = salary × 12 + bonuses. Bonuses are fractions of a salary in configured months; they can go entirely to investing.
- Monthly allocation: core expenses (sum of the lines marked in plan), fun, sinking-goal monthly cap (`goals.sinking.perMonth`), and investing = salary − core − fun − sinking. The four sum to the salary.
- Annual investing = monthly investing × 12 + bonuses (when they go to investing).
- Goals: emergency and sinking each have a fixed target (cents), the accounts that count toward it, a deposit-into account, and a monthly cap (0 = no cap). Progress = sum of the goal's account balances against its target. Savings accounts = union of the goals' accounts. Savings total = their balances plus cash savings, or the manual bank-savings fallback when there are none.
- Month-end transfers all leave the payroll account (none when it is unset). In order emergency, sinking: amount = min(gap, monthly cap if set, payroll balance left). Sinking is optional: marked so, and not needed for the month to count as done. Invest comes last: min(left over − min(sinking gap, sinking monthly cap), floored at 0, balance left) into the first investment account. Steps whose deposit account is the payroll account are skipped. Transfers never sum to more than the payroll balance.
- Core actuals per month: each core line has an actual. Lines whose source is `wallet:Group+Group` are read from the groups, plus any typed amount; the rest are typed; a standing, in-plan typed line with no value yet counts at its plan and is marked assumed (a typed 0 overrides). In the running month that amount is shown as still to come, not as spent. Non-standing lines show only in months where a value is typed.
- Month status: fun = sum of the fun groups, except groups that feed a core line shown that month; unplanned = spend in groups that are not fed to a core line, fun, covered by core, excluded, or income; extra = income received in the month above the salary, 0 when there is less or no salary is set; income = salary + extra; left over = income − core actuals − fun − unplanned. The sinking top-up is not subtracted.
- One-offs: a single purchase of at least `allocation.oneOffFrom` cents (default 10000, 0 = off), not linked to a core line, in a fun or unplanned group, is paid from the sinking fund. It is left out of fun, unplanned, the verdict, left over and the daily pace, and shown on Month as its own amount. Spend by group and limits still include it.
- Month verdict (`monthVerdict`, used by the Month scene, recap and weekly summary): budget = core plan + fun + extra. Total = expected core + fun + unplanned. In the current month an in-plan record-fed line under plan is expected at actual + plan × days left / days in month, capped at the plan, or at the plan when nothing is spent; every other line, and every line of another month, at its actual. Projected = total with fun carried to month end (current month only). Level, first match: deficit (income set and total above it), none (no core plan or fun), over (total above budget), heading (projected above budget, not in days 1 to 5 of the current month), funOver (fun above its plan), within.
- Caps: takeout and kiosk have monthly caps from the `applyFrom` date. Both sit inside fun. An optional buffer month (nullable) has no target.
- Optional config: investment accounts (their balances sum to "invested so far") and a payroll account, both chosen from the synced accounts.
- Crypto holdings (`investing.crypto`: symbol, coin amount, total paid in cents, optional tag) are entered by hand. Each sync fetches EUR prices from CoinMarketCap (`COINMARKETCAP_API_KEY` in `.env`; skipped when unset or no holdings) stores each coin's price and 24h change in `crypto_snapshots` (the newest set is what `GET /api/holdings/crypto` shows), and stores the total as the local account `Crypto` (id `local:crypto`) plus a daily `balance_snapshots` row, which can be ticked as an investment account. A price failure is logged and does not fail the sync. Local accounts are never written to Wallet.
- ETF holdings (`investing.etfs`, same shape; symbol is a Yahoo Finance ticker, e.g. `VWCE.DE`) are entered by hand. Each sync fetches prices per symbol from the unofficial Yahoo chart endpoint (no key; may break), converts non-EUR prices at the current Frankfurter rate (GBp is pence), and stores them in `crypto_snapshots` with `kind='etf'` (`GET /api/holdings/etf`) and the total as the local account `ETFs` (id `local:etf`) plus a daily `balance_snapshots` row. The crypto key being unset skips only crypto.
- `allocation.hiddenAccounts` lists account names omitted from `GET /api/accounts`, balance snapshots and month-close balances (e.g. a Wallet account replaced by a local one). Sync still mirrors them.
- `POST /api/crypto/import` (`overview`, `transactions` CSV text from a CoinMarketCap portfolio export, optional `tag`, default `Main`) replaces the holdings with that tag and keeps the others. Overview rows (names only) are matched to transaction tokens by net amount (buys minus sells, 8 decimals); an unknown transaction type or an unmatched row is an error. Paid = overview amount × average buy price (USD), converted to EUR per buy date (Frankfurter/ECB rate, weighted by buy size); the transactions' price and total columns are ignored. A rate failure aborts with nothing written.

### Investing projection

Fifteen years, yearly steps. Contribution in year n = annual investing × (1 + salary growth)^(n−1) − trading cost. Everything goes to one global equity ETF at gross return minus TER; contributions earn half a year of return in the year they are made. A `houseFundFirst` switch, off by default, routes contributions to a low-return house fund until the house cash (deposit plus purchase costs) is covered. Show nominal and inflation-adjusted totals, and the first year the total covers the house cash. State on screen that the return is an assumption.

### Core links

A record can be linked to one core line (table `core_links`, one row per record). Only non-duplicate expenses that are not split withdrawals can be linked; key `null` unlinks. `PUT /api/records/:id/core` sets or clears the link; `GET /api/core-candidates?month=&key=` lists a month's records for a line as linked, suggested (same merchant as an earlier link to that line in the last 12 months, or a word of 4+ letters from its label), others, and fed (records in a group that feeds the line).

- A linked record counts only in its line: its amount is taken out of its group for the fun, unplanned and feeding-line sums. On a hand-entered line the linked records replace the typed or assumed amount, which counts again when the last one is unlinked. On a line fed by groups they are added to the group spend and the typed cash.
- Spend by group totals are unchanged.
- When a record becomes a duplicate, its link moves to the record that stays (`dup_of`). Removing a record from Wallet removes its link.

### Plan suggestions

`shared/src/tuning.ts`, card in `web/src/app/tuning.ts` on Budget. For each in-plan core line, Fun, Takeout cap and Kiosk cap: with at least 3 complete months of actuals (from `wallet.completeFrom`, last 3, assumed values left out; for Fun, single purchases of at least 10000 cents that are not linked to a core line are left out, `big` in `/api/summary`), when the median is more than 10% of the plan and more than 500 cents away, the suggestion is the median rounded up to 500 cents. Core lines only get higher suggestions, as costs paid in cash may have no record. The card shows the investing a month that would remain if all suggestions were applied.

### Autopilot

`shared/src/autoplan.ts`, card in `web/src/app/autopilot.ts` on Month (current month). Once a month it proposes a plan from the last 3 complete months; nothing changes until the user accepts.

- Core lines rise as in Plan suggestions, and never fall.
- Savings come first: the larger of the sinking fund's present monthly amount and the yearly set-aside (yearly bills and `annualIrregulars`, as on Recurring) is kept, as far as the salary allows after core. Half of the planned investing is kept as well, but it gives way before the present Fun plan does. The card always shows a changed investing amount.
- Fun, and the Takeout and Kiosk limits, move to 90% of the usual (median) amount when it is clearly above the plan, so they step down month by month. Fun is at most what core and the kept savings leave; the two limits keep at most their usual share of Fun, and never fall because of it. With nothing left for Fun they stay as they are, as 0 would switch them off.
- The sinking fund then grows towards its need (average monthly one-offs of up to 12 months, or the set-aside if larger) with what is left. Investing gets the rest. Core, fun, sinking and investing sum to the salary, unless core alone is above it.
- Gap: usual core + fun + unplanned + sinking need − salary, shown when positive.
- `config.autoplan` stores the answered month and the plan it replaced; Undo restores that plan until the month ends.

## 5. Diet and groceries

- Protein target = body weight × grams per kg.
- A meal is a list of ingredients with grams, protein and kcal per 100 g. A week assigns breakfast, lunch, snack, dinner and shake per day. Show protein and kcal per day against the targets.
- Carbs and fat per 100 g are optional. Show their meal/day/week totals only when every positive-grams ingredient contributing to that total has that macro; missing values stay unknown, explicit zero counts. Calories remain independently entered; no carb/fat targets.
- Grocery list: weekly items and a monthly pantry. Cost = quantity × (offer price if present, else regular price). Monthly cost = weekly × 52/12 + pantry, compared with the groceries core line.
- Weekly ingredient quantities are derived from the week's meals.

## 6. Habits

- A habit is config: `id`, `name`, optional `time` (`HH:MM`, Europe/Athens) and optional `note`. Seeded from `habits` in the seed config; editable in the app.
- The done log holds one row per habit per Athens-local day.
- Streak: consecutive done days ending today, or ending yesterday when today is not yet done.
- Reminders fire once per habit per day, at its time, while the habit is not done. Delivery is Web Push to every subscribed device. Hosted only; local mode sends none.
- Reminder text holds only the habit name and note.
- A reminder has a Done button that marks the habit for the day of the reminder. If that fails, Habits opens.
- Push subscriptions are device-bound and are not migrated or backed up.

## 7. Screens

1. **Month** (home): groups against plan and caps, takeout per day, days left, investing remainder so far, savings, invested and payroll balances.
2. **History**: one row per month, same columns, duplicates excluded.
3. **Records**: filter by month, group, account; show the duplicate flag; reassign a group.
4. **Budget**: core lines, allocation, caps, accounts, groups, keywords, category map; edit in place. "Tune your plan" card (Plan suggestions).
5. **Core actuals**: month by line, typed cells and Wallet-fed cells visibly different. Each line lists the transactions behind it (Core links); a record is linked or unlinked from there.
6. **Meal plan** and **Grocery list**.
7. **Investing**: the projection.
8. **Analysis** (`/analysis/:group?month=`): group total against its 6-month average, 12-month bars, split by Wallet category, top merchants by note, by account, record list without payee, link to Records.
9. **Recurring** (`/recurring`): the recurring payments of the Recurring payments rule, with next due dates and price rises; and the yearly bills (Yearly bills rule): add, delete, set-aside per month and "looks yearly" suggestions.
10. **Forecast** (`/forecast`): balance path for 90 days, safe to spend until payday, events list, and "Can I afford it?" for a typed price.
11. **Cash** (`/cash`): the pocket, or Wallet's balance before the first count; count my cash with the gap; taken out and spent this month; quick cash buttons; 60 days of records by day. A gap can be added as a `Cash` expense dated one minute before the count, through the normal add form.

Month additions:
- Balance chip in the topbar: sum of Wallet accounts in the database currency, excluding hidden and `local:*` accounts. Click lists each account; accounts in another currency are shown separately, not summed.
- Trend marker on Spend by group rows: this month to date against the average of up to 3 prior months at the same Athens day-of-month.
- Spend by account card.
- Hero: core actuals plus fun against core plan plus fun plan. Unplanned spend is listed separately.
- Pace chart: cumulative fun and unplanned spend against the fun budget spread evenly over the month. In the current month a projection carries the average daily spend so far to month end; the Fun card shows the same projection for fun alone.
- Goal rows show months to go = ceil(gap / monthly cap) when the goal has a cap.

Other additions:
- History: `wallet.completeFrom` (`YYYY-MM`, optional, set in Budget) marks earlier months as lower bounds. Income and Saved columns: Saved = (income − total spend) / income.
- Records: "All months" widens a note search beyond the selected month. Export CSV writes the rows on screen (date, note, group, account, category, type, flag, amount); payee is never included.
- Groceries: month-to-date spend of the groups feeding the groceries core line, beside the planned cost.
- Net worth: change in Savings and Total against the latest snapshot at least 30 days old.
- The app reloads its data when it returns to the foreground after more than 5 minutes. Month marks the sync stale when the last sync is over 3 hours old.
- Pages with unsaved config edits ask before in-app navigation.
- Spending calendar (Month): each day is shaded by discretionary spend (fun and unplanned), the same rule as the pace chart. Tapping a day lists all its spend records; core lines on that day are marked.
- Month card: spent = core actuals + fun + unplanned against core plan + fun; the unplanned part is named when not zero. Core costs still reserved are named on their own line, so the card explains why Pip can be over before spent is.
- Coming up (Month): safe to spend until payday (or for the next 90 days), linking to Forecast; then the upcoming recurring and yearly payments, linking to Recurring.
- Pip noticed (Month, current month only): the Notices rule, at most 5, each dismissible; a recap notice links to the recap.
- Monthly recap (Month): "Play recap" for a complete past month with spend, or `?recap=1` on Month. Title, plan and end slides follow the month verdict; spent includes unplanned. Slides: total spent, plan, what changed, biggest single spend, transfers to make or all done.
- Command palette: Ctrl/Cmd+K opens a search over screens, spending groups and actions.
- Settings: "Weekly summary", "Bill reminders" and "Payday alert" switches, hosted only; save `weeklySummary`, `billReminders` and `paydayAlert`.
- Screens show the last answer kept in memory at once and fetch a new one behind it (`Api.view`), so going back never starts empty and Back returns to the same scroll position. After a write no older answer is shown again. A refused refresh shows the error instead of old figures. The config that is edited and saved is never a kept one. Nothing is stored on the device.
- Without a connection, or when the network takes over 3 seconds, the app starts from its saved shell and moves between screens already seen this session; a bar says the data may be old, and it updates by itself when the connection returns.
- Closing the add form returns to the screen it was opened from.
- Year story: a year review in slides. The running month is excluded from lowest and highest month and from the year on year comparison, which uses the same months of the prior year. `GET /api/year/:y/highlights` (`shared/src/highlights.ts`) adds the place with the most payments (at least 5), days without spending and the longest run, and the biggest one-off purchases. In January the Year screen opens on the year that just ended.
- Goals: each goal is a coin jar filled to its percentage; one coin once started, the sixth only when the goal is met.
- Habits: each habit is a plant whose stage follows its streak: 0 at streak 0, 1 at 1, 2 at 3, 3 at 7, 4 at 21. A streak counts back over up to 365 days of log.
- Net worth: a coin stack per positive column; with amounts hidden, four coins.
- Motion: every animation, charts included, stops under `prefers-reduced-motion`, unless "Always animate" in Settings (per device, off by default) is on.
- Phone menu: icon tiles, with the four screens opened most on this device first.
- Phone Month: scene, spend, fun left, safe to spend, the most urgent notice and the next three payments, then the tabs Spending, Plan and Money. In Spending, pace, accounts and latest records open with "More on spending". The current month offers last month's recap.
- Harbour: sky and season follow the time in Athens, the weather follows the month on screen. Tapping a house opens its month. A phone starts with the short view and remembers the choice. The scene is drawn only while visible, at 15 frames a second; with amounts hidden every house looks the same.
- Payday plan: on Month for 5 days after pay, always on Forecast. Ticking a transfer marks it in last month's month close.
- What if (Forecast): change or cancel bills, save more each month; a dashed line on the chart, safe to spend, lowest point, months to each goal and the amount invested for 10 years. Extra saving goes to the first unmet goal, else it counts as invested. Nothing is stored.
- Settings: "Spending limit alerts" switch, hosted only; saves `limitAlerts`.

### Mood

`shared/src/mood.ts` sets the Month scene from the month verdict. It is display only.

- Weather: sun for within and none, cloud for funOver, overcast for heading, rain for over, storm for deficit. A projected overshoot in days 1 to 5 of the current month turns sun into cloud.
- Pip: happy in sun, calm in cloud, worried in overcast and rain, sad in storm; asleep from 22:00 to 06:00 in the current month.
- Sky: day in past months; in the current month dawn 06:00 to 08:00, day to 18:00, dusk to 21:00, night otherwise.
- Season from the calendar month: winter Dec to Feb, spring Mar to May, summer Jun to Aug, autumn Sep to Nov.
- Purse: money left in the budget measured against the fun plan. 0 with no fun plan or nothing left; otherwise 1 to 4 (up to 25%, 50%, 75%, more).
- With amounts hidden, weather is sun, Pip calm and purse 2. Sky and season still follow the clock and calendar.

### Demo mode (hosted)

- "Demo mode" switch in Settings, shown only when hosted. It sets the cookie `demo=1` (one year, until switched off) and loads Month again. A bar with "Exit demo" stays on every screen.
- Data is made up and lives in a second Durable Object, `demo`, with its own database. It is rebuilt on the first request of each Athens day (about 8,300 rows written), so guest edits last until then.
- The Worker picks the object for `/api/` from the `X-Demo` header, else the cookie, after the Access and Origin checks. `/__cloud/` is always the owner's.
- The demo object knows itself by its id. It has no Wallet, CoinMarketCap or push values, sets no alarm and refuses push subscriptions.
- Every `/api/` answer carries `x-demo`; the page rejects one from the other mode. A page whose mode no longer matches the cookie reloads when shown.
- On the device, demo keeps its own menu counts, grocery checks, recent choices and "Also add to Wallet". Theme, hidden amounts and motion are shared.
- Module-level state in the server is kept per database (`perDatabase`).

## 8. Phases and acceptance checks
## 8. Phases and acceptance checks

Acceptance values for a specific dataset live in docs/SPEC.local.md and *.local.test.ts. Tracked tests use `config/seed-config.example.json` or inline fixtures.

1. **Import, dedupe, classify, History screen.** Import a Wallet export; duplicate count and monthly group totals match the dataset's expected values. If Athens-local bucketing moves a record across a month boundary, report the difference; do not tune the rule to match.
2. **Wallet API sync.** Same pipeline from the API, incremental by date, idempotent. Totals equal Phase 1 for the same period.
3. **Budget, caps, core actuals, Month screen.** With the seed values the allocation sums to the salary.
4. **Meal plan and grocery list.** Day totals, week average, protein target and grocery cost follow the formulas in section 5.
5. **Investing projection.** Contribution, balance and first-year-covering-house-cash follow section 4.
6. **Habits.** A streak with done days two and one days ago and today not done is 2; marking today done makes it 3. A habit at 14:00 not yet done sends one push per subscribed device at 14:00 Athens time; a second run that day sends nothing; a habit done before its time sends nothing. Local mode sends no push. Reminder payloads show only the habit name and note; beside them they carry the habit id and day. Reminder times stay at the same Athens-local hour across the DST change.

Later, optional: weekly supermarket offers suggesting offer prices; export to xlsx.
