import type { DashboardActivityItem } from "./dashboard-activity-groups";

export type MonthlyActivityKind = "New investment" | "Additional investment" | "Investment" |
  "Partial redemption" | "Full redemption" | "Redemption" | "Switch in" | "Switch out";

export type MonthlyActivityItem = DashboardActivityItem & {
  kind: MonthlyActivityKind;
  direction: "investment" | "withdrawal";
};

export type DashboardMonthlyActivity = {
  month: string;
  startDate: string;
  endDate: string;
  items: MonthlyActivityItem[];
};

/** Calendar month in IST; clamp the current month's end to today. */
export function dashboardMonthRange(month: string, today: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > today.slice(0, 7) ||
    Number(month.slice(0, 4)) < 1900) return null;
  const [year, number] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return { startDate: `${month}-01`, endDate: month === today.slice(0, 7) ? today : `${month}-${lastDay}` };
}
