/** Recognise only the successful reconciliation notice; unknown warnings stay actionable. */
export function pmsHistoryNotices(warnings: string[] = [], reason?: string | null) {
  const matched: string[] = [];
  const issues: string[] = [];
  for (const warning of warnings) {
    const match = /^(\d+) statement contribution\(s\) already recorded manually were counted once\. Exact amounts matched within three calendar days; actual manual transfer dates and original statement evidence were retained\.$/.exec(warning);
    if (match) {
      const count = Number(match[1]);
      matched.push(`${count} statement contribution${count === 1 ? "" : "s"} matched your existing entries. Each payment is counted once, using your recorded transfer date. The statement is kept as supporting evidence.`);
    } else {
      issues.push(warning);
    }
  }
  return { matched, issues, needsReview: !!reason || issues.length > 0 };
}
