export type Rec = {
  id: number;
  source: 'import' | 'api' | 'manual';
  account: string;
  category: string;
  parentCategory?: string | null; // Wallet parent category, used when category itself is unmapped
  amountCents: number; // negative = expense
  type: 'Expenses' | 'Income';
  paymentType: string;
  note: string;
  dateUtc: string;
  groupOverride: string | null;
  pairedTransfer?: boolean;
};

export type Currency = 'EUR' | 'USD';

// money fields are integer cents
// cents; perMonth 0 = no cap
export type Goal = { target: number; accounts: string[]; depositTo: string; perMonth: number };

export type Habit = { id: string; name: string; time?: string; note?: string }; // time is Athens-local HH:MM

export type YearlyBill = { label: string; cents: number; month: number; day: number }; // month 1-12

/** Money someone owes the user (`them`) or the user owes (`me`), from an Athens day on. `income`: repayments still count as income. */
export type Owed = { id: string; person: string; cents: number; side: 'them' | 'me'; since: string; income?: boolean };

/** What Autopilot sets: monthly cents, core lines by key. */
export type PlanValues = { core: Record<string, number>; fun: number; sinking: number; takeout: number; kiosk: number };

export type Config = {
  autoplan?: { month: string; before: PlanValues | null }; // last month Autopilot was answered, and the plan it replaced
  owed?: Owed[];
  challenge?: { group: string; since: string }; // since: the Monday it starts
  habits?: Habit[];
  yearlyBills?: YearlyBill[];
  weeklySummary?: boolean; // omitted = on
  limitAlerts?: boolean; // omitted = on
  billReminders?: boolean; // omitted = on
  paydayAlert?: boolean; // omitted = on
  askOnPhone?: boolean; // omitted = off: its notifications show amounts and shops
  cashButtons?: { label: string; cents: number }[];
  currency?: Currency; // omitted in legacy configs = EUR; one denomination per database
  income: {
    netSalaryPerMonth: number;
    salariesPerYear: number;
    bonusMonths: Record<string, number>;
    bonusesGoToInvesting: boolean;
    advanceKeywords?: string[]; // income notes that, from day 20, count for the next month
  };
  coreExpenses: {
    key: string;
    label: string;
    plan: number;
    source: string;
    note?: string;
    standing?: boolean;
    inPlan?: boolean;
    cash?: boolean; // paid in cash, offered when splitting a payroll withdrawal
  }[];
  allocation: {
    funPerMonth: number;
    oneOffFrom?: number; // a single purchase from this many cents is paid from the sinking fund; 0 = off
    investing: string;
    bankSavings: number;
    investmentAccounts: string[];
    hiddenAccounts: string[];
    payrollAccount: string | null;
    cashSavings: number;
    annualIrregulars: number;
    funGroups: string[];
    coveredByCoreGroups: string[];
    goals: { emergency: Goal; sinking: Goal };
  };
  caps: {
    applyFrom: string;
    bufferMonth: string | null;
    takeoutPerMonth: number;
    kioskPerMonth: number;
    groups?: Record<string, number>; // further monthly limits by spending group, cents
    note: string;
  };
  investing: {
    grossReturn: number;
    ter: number;
    inflation: number;
    tradingCostPerYear: number;
    netSalaryGrowth: number;
    houseFundFirst: boolean;
    houseFundReturn: number;
    crypto: { symbol: string; amount: number; paid: number; tag?: string }[];
    etfs: { symbol: string; amount: number; paid: number; tag?: string }[];
    houseTarget: {
      propertyPrice: number;
      depositShare: number;
      purchaseCostsShare: number;
      note: string;
    };
  };
  wallet: {
    duplicateRule: { flag: string; when: string; keep: string };
    merchantKeywords: { keyword: string; group: string }[];
    categoryMap: { walletCategory: string; group: string }[];
    excludedGroups: string[]; // non-spending groups, left out of spend totals
    incomeGroups: string[]; // groups counted as income; 'Income' is the fallback
    completeFrom?: string | null; // 'YYYY-MM'; earlier months hold partial records and are lower bounds
    precedence: string;
    groups: string[];
  };
  diet: {
    bodyWeightKg: number;
    proteinPerKg: number;
    energyTargetKcal: number;
    energyTargetIsPlaceholder: boolean;
    week: Record<string, string>[];
    ingredientsPerPortion: {
      meal: string;
      ingredient: string;
      grams: number;
      proteinPer100g: number;
      kcalPer100g: number;
      carbsPer100g?: number;
      fatPer100g?: number;
    }[];
    nutritionNote: string;
  };
  groceryList: {
    weekly: GroceryItem[];
    pantryMonthly: GroceryItem[];
    offersSource: string;
    rule: string;
  };
};

export type GroceryItem = {
  item: string;
  where: string;
  qty: number;
  unit: string;
  regularPrice: number;
  offerPrice: number | null;
  note: string;
};
