export type DashboardReadingPosition = {
  key: string;
  name: string;
  assetClass: string;
  owner: string;
  valueInr: number;
  quantity: number | null;
  sourceRecord: string;
  price: number | null;
  priceDate: string | null;
  fxRate: number | null;
  fxDate: string | null;
  source: string | null;
};

export type DashboardValuationReading = {
  version: 1;
  valuationBasis?: "completed-close";
  scope: string;
  calculatedAt: string;
  workspaceRevision: string;
  totalValue: number;
  classes: Record<string, number>;
  positions: DashboardReadingPosition[];
};

export type DashboardReadingChange = {
  key: string;
  name: string;
  owner: string;
  before: number;
  after: number;
  delta: number;
  reason: string;
  explained: boolean;
  beforeDate: string | null;
  afterDate: string | null;
};

export type LastVerifiedDashboard = Pick<DashboardValuationReading, "calculatedAt" | "totalValue" | "classes">;

export type DashboardEvidenceRegression = {
  name: string;
  assetClass: string;
  previousPriceDate: string | null;
  receivedPriceDate: string | null;
  previousFxDate: string | null;
  receivedFxDate: string | null;
};

export type DashboardDailyBridge = {
  openingDate: string;
  closingDate: string;
  comparison: Omit<DashboardValuationComparison, "dailyBridge"> | null;
};

export type DashboardValuationComparison = {
  dailyBridge?: DashboardDailyBridge;
  status: "baseline" | "compared" | "unavailable";
  saved: boolean;
  calculatedAt: string;
  previousAt: string | null;
  previousTotal: number | null;
  currentTotal: number;
  delta: number | null;
  unexplainedChange: boolean;
  classes: {
    assetClass: string; before: number; after: number; delta: number;
    changes: DashboardReadingChange[];
  }[];
};

/** Calendar boundaries in IST, not a rolling 24-hour comparison. */
export function dashboardDailyWindow(calculatedAt: string) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata",
    year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(calculatedAt));
  const midnight = new Date(`${today}T00:00:00+05:30`);
  const yesterday = new Date(midnight.getTime() - 86400000);
  return {
    openingDate: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata",
      year: "numeric", month: "2-digit", day: "2-digit" }).format(yesterday),
    closingDate: today, from: yesterday.toISOString(), to: midnight.toISOString(),
  };
}

export function compareDailyDashboardReadings(
  current: DashboardValuationReading, previous: DashboardValuationReading | null,
): DashboardDailyBridge {
  const window = dashboardDailyWindow(current.calculatedAt);
  const matches = previous && previous.scope === current.scope && previous.version === current.version &&
    new Date(previous.calculatedAt).getTime() >= Date.parse(window.from) &&
    new Date(previous.calculatedAt).getTime() < Date.parse(window.to);
  return { openingDate: window.openingDate, closingDate: window.closingDate,
    comparison: matches ? compareDashboardReadings(current, previous) : null };
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const matches = (a: number, b: number) => Math.abs(a - b) <= 0.02;

/** These are checks of the actual displayed arithmetic, never balancing entries. */
export function validateDashboardReading(reading: DashboardValuationReading) {
  const values = [reading.totalValue, ...Object.values(reading.classes), ...reading.positions.map(p => p.valueInr)];
  if (values.some(value => !Number.isFinite(value))) throw new Error("Dashboard contains an invalid value");
  if (!matches(reading.totalValue, sum(Object.values(reading.classes)))) {
    throw new Error("Dashboard asset classes do not add up to its total");
  }
  const keys = reading.positions.map(p => p.key);
  if (new Set(keys).size !== keys.length) throw new Error("Dashboard valuation evidence has duplicate identities");
}

export function compareDashboardReadings(
  current: DashboardValuationReading,
  previous: DashboardValuationReading | null,
): DashboardValuationComparison {
  validateDashboardReading(current);
  if (!previous || previous.scope !== current.scope || previous.version !== current.version) return {
    status: "baseline", saved: true, calculatedAt: current.calculatedAt, previousAt: null,
    previousTotal: null, currentTotal: current.totalValue, delta: null, unexplainedChange: false, classes: [],
  };
  validateDashboardReading(previous);
  const before = new Map(previous.positions.map(p => [p.key, p]));
  const after = new Map(current.positions.map(p => [p.key, p]));
  const classes = [...new Set([...Object.keys(previous.classes), ...Object.keys(current.classes)])].sort();
  const result: DashboardValuationComparison = {
    status: "compared", saved: true, calculatedAt: current.calculatedAt, previousAt: previous.calculatedAt,
    previousTotal: previous.totalValue, currentTotal: current.totalValue,
    delta: current.totalValue - previous.totalValue, unexplainedChange: false, classes: [],
  };
  for (const assetClass of classes) {
    const changes: DashboardReadingChange[] = [];
    for (const key of new Set([...before.keys(), ...after.keys()])) {
      const left = before.get(key), right = after.get(key);
      const beforeValue = left?.assetClass === assetClass ? left.valueInr : 0;
      const afterValue = right?.assetClass === assetClass ? right.valueInr : 0;
      if (beforeValue === afterValue) continue;
      let reason = "Unexplained valuation change — requires review";
      let explained = false;
      if (!left || !right) {
        reason = right ? "Position entered the current view — not necessarily a new purchase"
          : "Position left the current view — not necessarily a sale";
      } else if (left.assetClass !== right.assetClass) {
        reason = `Classification changed: ${left.assetClass} → ${right.assetClass}`;
        explained = true;
      } else if (left.sourceRecord !== right.sourceRecord || left.quantity !== right.quantity || left.owner !== right.owner) {
        reason = "Statement or position inputs changed — transaction effect not yet verified";
      } else if (current.valuationBasis === "completed-close" &&
        previous.valuationBasis !== "completed-close") {
        // Disclose the policy change, not an invented day's investment gain.
        reason = "Valuation basis changed from intraday samples to completed closes";
      } else if (right.priceDate && left.priceDate &&
        right.price != null && left.price != null && right.fxRate != null && left.fxRate != null &&
        right.quantity != null && left.quantity === right.quantity &&
        matches(left.valueInr, left.quantity! * left.price * left.fxRate) &&
        matches(right.valueInr, right.quantity * right.price * right.fxRate) &&
        (right.price === left.price || (
          ["market-close", "nav"].includes(left.source || "") &&
          ["market-close", "nav"].includes(right.source || ""))) &&
        (right.price !== left.price || right.fxRate !== left.fxRate)) {
        reason = right.price !== left.price && right.fxRate !== left.fxRate ? "Price / NAV and FX changed"
          : right.price !== left.price ? "Price / NAV changed" : "FX changed";
        explained = true;
      }
      changes.push({
        key, name: right?.name || left!.name, owner: right?.owner || left!.owner,
        before: beforeValue, after: afterValue, delta: afterValue - beforeValue, reason, explained,
        beforeDate: left?.priceDate || null, afterDate: right?.priceDate || null,
      });
    }
    const opening = previous.classes[assetClass] || 0;
    const closing = current.classes[assetClass] || 0;
    // Disclose a difference not covered by holding evidence; do not invent a
    // holding, cash flow or adjustment to make it disappear.
    const uncovered = closing - opening - sum(changes.map(change => change.delta));
    if (Math.abs(uncovered) > 0.02) changes.push({
      key: `${assetClass}:unattributed`, name: "Change not covered by saved holding evidence",
      owner: "", before: opening, after: closing, delta: uncovered,
      reason: "Unexplained account-level difference — requires review", explained: false,
      beforeDate: null, afterDate: null,
    });
    if (changes.some(change => !change.explained)) result.unexplainedChange = true;
    result.classes.push({ assetClass, before: opening, after: closing, delta: closing - opening, changes });
  }
  return result;
}

/** Never silently replace a dated verified mark with an older fallback. */
export function dashboardReadingRegressionDetails(current: DashboardValuationReading, previous: DashboardValuationReading): DashboardEvidenceRegression[] {
  if (current.scope !== previous.scope) return [];
  const prior = new Map(previous.positions.map(p => [p.key, p]));
  return current.positions.filter(p => {
    const old = prior.get(p.key);
    // The approved one-time switch from intraday samples to real closes may
    // legitimately move the observation date back. A statement/unavailable
    // fallback is NOT that migration and must still be rejected.
    const closingMigration = current.valuationBasis === "completed-close" &&
      previous.valuationBasis !== "completed-close" &&
      old?.source === p.source && (p.fxRate ?? 0) > 0 &&
      ((p.source === "market-close" && !!p.priceDate && (!old?.fxDate || !!p.fxDate)) ||
        // Foreign bank balances/recorded values retain their source date,
        // while the approved FX basis alone moves to the completed candle.
        (!!old?.fxDate && !!p.fxDate && p.priceDate === old.priceDate));
    return old && old.sourceRecord === p.sourceRecord && old.quantity === p.quantity &&
      old.valueInr !== p.valueInr && !closingMigration && (
        (old.priceDate && (!p.priceDate || p.priceDate < old.priceDate)) ||
        (old.fxDate && (!p.fxDate || p.fxDate < old.fxDate))
      );
  }).map(p => {
    const old = prior.get(p.key)!;
    return {
      name: p.name, assetClass: p.assetClass,
      previousPriceDate: old.priceDate, receivedPriceDate: p.priceDate,
      previousFxDate: old.fxDate, receivedFxDate: p.fxDate,
    };
  });
}

export function dashboardReadingRegressions(current: DashboardValuationReading, previous: DashboardValuationReading) {
  return dashboardReadingRegressionDetails(current, previous).map(p => p.name);
}
