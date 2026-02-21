import { storage } from "./storage";

const RISK_FREE_RATE = 7.0;

interface PmsValidationWarning {
  scheme: string;
  field: string;
  message: string;
  severity: "error" | "warning";
}

function validatePmsScheme(d: typeof PMS_SEED_DATA[number]): PmsValidationWarning[] {
  const warnings: PmsValidationWarning[] = [];
  const label = `${d.strategyName} (${d.managerName})`;

  const r1y = d.return1y;
  const alpha = d.alpha1y;
  const sharpe = d.sharpe1y;
  const sd = d.sd1y;
  const beta = d.beta1y;

  if (r1y !== undefined && sharpe !== undefined && sd !== undefined) {
    const expectedSharpeSign = r1y > RISK_FREE_RATE ? 1 : -1;
    const actualSharpeSign = sharpe > 0 ? 1 : sharpe < 0 ? -1 : 0;
    if (expectedSharpeSign === -1 && actualSharpeSign === 1 && sharpe > 0.5) {
      warnings.push({ scheme: label, field: "sharpe1y", severity: "error",
        message: `Sharpe ${sharpe} is strongly positive but 1Y return ${r1y}% is below risk-free rate ${RISK_FREE_RATE}%. Likely stale data.` });
    }
    if (expectedSharpeSign === 1 && actualSharpeSign === -1 && sharpe < -0.5) {
      warnings.push({ scheme: label, field: "sharpe1y", severity: "error",
        message: `Sharpe ${sharpe} is strongly negative but 1Y return ${r1y}% is well above risk-free rate ${RISK_FREE_RATE}%. Likely stale data.` });
    }

    if (r1y < -5 && sharpe > 1.0) {
      warnings.push({ scheme: label, field: "sharpe1y", severity: "error",
        message: `Sharpe ${sharpe} is impossibly high for a scheme with ${r1y}% 1Y return. Mathematically invalid.` });
    }
  }

  if (alpha !== undefined && r1y !== undefined) {
    if (r1y < 0 && alpha > 15) {
      warnings.push({ scheme: label, field: "alpha1y", severity: "error",
        message: `Alpha ${alpha}% is strongly positive but 1Y return is ${r1y}%. Very unlikely unless benchmark crashed harder.` });
    }
    if (r1y > 30 && alpha < -15) {
      warnings.push({ scheme: label, field: "alpha1y", severity: "error",
        message: `Alpha ${alpha}% is deeply negative but 1Y return is ${r1y}%. Inconsistent.` });
    }
  }

  if (sd !== undefined) {
    if (sd < 3) {
      warnings.push({ scheme: label, field: "sd1y", severity: "warning",
        message: `Standard deviation ${sd}% is unusually low for an equity PMS. Verify data.` });
    }
    if (sd > 50) {
      warnings.push({ scheme: label, field: "sd1y", severity: "warning",
        message: `Standard deviation ${sd}% is unusually high. Verify data.` });
    }
  }

  if (beta !== undefined) {
    if (beta < 0) {
      warnings.push({ scheme: label, field: "beta1y", severity: "error",
        message: `Beta ${beta} is negative. Equity PMS should have positive beta.` });
    }
    if (beta > 3) {
      warnings.push({ scheme: label, field: "beta1y", severity: "warning",
        message: `Beta ${beta} is extremely high. Verify data.` });
    }
  }

  if (r1y !== undefined && sharpe !== undefined && sd !== undefined) {
    const impliedSharpe = (r1y - RISK_FREE_RATE) / sd;
    const sharpeDiff = Math.abs(sharpe - impliedSharpe);
    if (sharpeDiff > 1.5 && Math.abs(sharpe) > 0.3) {
      warnings.push({ scheme: label, field: "sharpe1y", severity: "warning",
        message: `Sharpe ${sharpe} diverges significantly from implied value ${impliedSharpe.toFixed(2)} computed from return ${r1y}% and SD ${sd}%. Possible cross-metric staleness.` });
    }
  }

  return warnings;
}

export function validatePmsData(data: Record<string, any>): PmsValidationWarning[] {
  return validatePmsScheme(data as any);
}

function validateAllPmsData(data: typeof PMS_SEED_DATA): { valid: typeof PMS_SEED_DATA; warnings: PmsValidationWarning[] } {
  const allWarnings: PmsValidationWarning[] = [];
  const valid: typeof PMS_SEED_DATA = [];

  for (const scheme of data) {
    const w = validatePmsScheme(scheme);
    const hasErrors = w.some(x => x.severity === "error");
    allWarnings.push(...w);

    if (hasErrors) {
      const label = `${scheme.strategyName} (${scheme.managerName})`;
      console.error(`[PMS Validation] REJECTED ${label}:`);
      w.filter(x => x.severity === "error").forEach(e => console.error(`  ✗ ${e.field}: ${e.message}`));
    } else {
      valid.push(scheme);
      if (w.length > 0) {
        const label = `${scheme.strategyName} (${scheme.managerName})`;
        console.warn(`[PMS Validation] WARNINGS for ${label}:`);
        w.forEach(e => console.warn(`  ⚠ ${e.field}: ${e.message}`));
      }
    }
  }

  return { valid, warnings: allWarnings };
}

const PMS_SEED_DATA = [
  { strategyName: "Sterling Aggressive Portfolio", managerName: "ICICI Securities Ltd", category: "Multi Cap", aumCr: 328.6, return1m: -2.10, return3m: 1.20, return6m: 3.50, return1y: 12.05, return2y: 16.80, return3y: 18.50, return5y: 17.20, returnSI: 15.40, alpha1y: 4.72, alphaSI: 5.36, beta1y: 0.81, sd1y: 10.95, sharpe1y: 0.71, infoRatioSI: 1.62, relativeAlpha1y: 12.05, pctPositiveMonths: 65.79, consistencyRatio: 71.05, inceptionDate: "2018-07-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "India Opportunities Product", managerName: "Aequitas Investment Consultancy", category: "Multi Cap", aumCr: 4862.15, return1m: 3.80, return3m: 12.50, return6m: 22.30, return1y: 49.53, return2y: 32.10, return3y: 28.40, return5y: 25.60, returnSI: 24.80, alpha1y: 47.44, alphaSI: 20.19, beta1y: 0.08, sd1y: 8.95, sharpe1y: 4.27, infoRatioSI: 1.41, relativeAlpha1y: 49.53, pctPositiveMonths: 58.71, consistencyRatio: 60.0, inceptionDate: "2017-03-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Diversified Long Term Value", managerName: "Counter Cyclical Investments", category: "Multi Cap", aumCr: 779.14, return1m: -5.80, return3m: -8.20, return6m: -4.30, return1y: -4.83, return2y: 18.50, return3y: 32.40, return5y: 35.20, returnSI: 38.50, alpha1y: -6.92, alphaSI: 29.98, beta1y: 0.71, sd1y: 18.41, sharpe1y: -0.88, infoRatioSI: 1.26, relativeAlpha1y: -4.83, pctPositiveMonths: 61.54, consistencyRatio: 65.38, inceptionDate: "2020-08-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Bespoke Strategy", managerName: "Carnelian Asset Management", category: "Multi Cap", aumCr: 3022.92, return1m: -4.50, return3m: -5.80, return6m: -1.20, return1y: 7.79, return2y: 14.60, return3y: 24.80, return5y: 28.90, returnSI: 26.50, alpha1y: 0.46, alphaSI: 17.50, beta1y: 1.48, sd1y: 21.95, sharpe1y: 0.16, infoRatioSI: 1.03, relativeAlpha1y: 7.79, pctPositiveMonths: 58.82, consistencyRatio: 60.78, inceptionDate: "2019-08-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Contra Strategy", managerName: "ICICI Prudential AMC", category: "Multi Cap", aumCr: 12907.37, return1y: 12.95, return3y: 20.86, return5y: 22.82, returnSI: 19.02, alpha1y: 3.72, alphaSI: 6.03, beta1y: 0.89, sd1y: 12.44, sharpe1y: 0.54, infoRatioSI: 0.95, relativeAlpha1y: 11.05, pctPositiveMonths: 57.95, consistencyRatio: 56.82, inceptionDate: "2017-06-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Capital Compounder", managerName: "Carnelian Asset Management", category: "Multi Cap", aumCr: 1288.98, return1m: -3.20, return3m: -2.50, return6m: 2.80, return1y: 19.59, return2y: 18.40, return3y: 22.10, return5y: 18.50, returnSI: 16.80, alpha1y: 12.26, alphaSI: 5.35, beta1y: 1.44, sd1y: 20.15, sharpe1y: 0.76, infoRatioSI: 0.90, relativeAlpha1y: 19.59, pctPositiveMonths: 62.50, consistencyRatio: 60.0, inceptionDate: "2020-10-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Emerging Opportunities", managerName: "Equitree Capital Advisors", category: "Small & Mid Cap", aumCr: 1123.28, return1m: -6.50, return3m: -9.10, return6m: -6.80, return1y: -4.01, return2y: 5.20, return3y: 12.80, returnSI: 8.40, alpha1y: -6.10, alphaSI: -1.43, beta1y: 0.80, sd1y: 21.13, sharpe1y: -0.73, infoRatioSI: 0.84, relativeAlpha1y: -4.01, pctPositiveMonths: 48.48, consistencyRatio: 48.48, inceptionDate: "2021-07-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "All Cap Approach", managerName: "Abakkus Asset Manager", category: "Multi Cap", aumCr: 7552.92, return1m: -3.80, return3m: -4.20, return6m: -0.50, return1y: 11.80, return2y: 15.40, return3y: 21.50, return5y: 22.80, returnSI: 20.60, alpha1y: 4.47, alphaSI: 6.12, beta1y: 1.13, sd1y: 15.62, sharpe1y: 0.48, infoRatioSI: 0.80, relativeAlpha1y: 11.8, pctPositiveMonths: 61.90, consistencyRatio: 55.56, inceptionDate: "2020-07-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "ACE Strategy", managerName: "ICICI Prudential AMC", category: "Large Cap", aumCr: 1247.43, return1m: -1.80, return3m: -0.50, return6m: 2.20, return1y: 10.40, return2y: 12.80, return3y: 16.50, return5y: 15.20, returnSI: 14.80, alpha1y: 3.07, alphaSI: 3.59, beta1y: 0.94, sd1y: 13.37, sharpe1y: 0.46, infoRatioSI: 0.77, relativeAlpha1y: 10.4, pctPositiveMonths: 58.87, consistencyRatio: 57.45, inceptionDate: "2013-06-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Long Term Value Fund", managerName: "2Point2 Capital", category: "Multi Cap", aumCr: 1835.56, return1m: -1.50, return3m: 1.80, return6m: 6.20, return1y: 24.04, return2y: 19.80, return3y: 22.60, return5y: 21.40, returnSI: 19.50, alpha1y: 16.71, alphaSI: 6.85, beta1y: 1.03, sd1y: 17.49, sharpe1y: 1.13, infoRatioSI: 0.75, relativeAlpha1y: 24.04, pctPositiveMonths: 62.28, consistencyRatio: 57.89, inceptionDate: "2016-05-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Large and Midcap Portfolio", managerName: "SageOne Investment Managers", category: "Large & Mid Cap", aumCr: 189.73, return1m: -3.50, return3m: -4.80, return6m: -1.50, return1y: 3.68, return2y: 10.20, return3y: 16.80, return5y: 18.90, returnSI: 17.40, alpha1y: -4.00, alphaSI: 7.39, beta1y: 1.13, sd1y: 13.84, sharpe1y: 0.21, infoRatioSI: 0.74, relativeAlpha1y: 3.68, pctPositiveMonths: 57.78, consistencyRatio: 57.78, inceptionDate: "2018-06-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Growth Plan", managerName: "Chanakya Capital Services", category: "Multi Cap", aumCr: 318.91, return1m: -2.80, return3m: -1.50, return6m: 3.40, return1y: 18.54, return2y: 16.20, return3y: 15.80, return5y: 14.60, returnSI: 13.90, alpha1y: 11.21, alphaSI: 3.37, beta1y: 0.98, sd1y: 14.65, sharpe1y: 0.97, infoRatioSI: 0.73, relativeAlpha1y: 18.54, pctPositiveMonths: 60.67, consistencyRatio: 59.55, inceptionDate: "2019-07-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Value Strategy", managerName: "ICICI Prudential AMC", category: "Multi Cap", aumCr: 1021.59, return1m: -2.20, return3m: -1.80, return6m: 1.50, return1y: 10.75, return2y: 13.40, return3y: 14.80, return5y: 13.20, returnSI: 12.50, alpha1y: 3.42, alphaSI: 1.22, beta1y: 0.97, sd1y: 13.65, sharpe1y: 0.47, infoRatioSI: 0.73, relativeAlpha1y: 10.75, pctPositiveMonths: 52.65, consistencyRatio: 46.90, inceptionDate: "2014-12-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Large Cap Strategy", managerName: "ICICI Prudential AMC", category: "Large Cap", aumCr: 904.49, return1m: -1.52, return3m: 0.04, return6m: 4.00, return1y: 13.74, return2y: 13.82, return3y: 21.38, return5y: 20.91, returnSI: 16.23, alpha1y: 4.58, alphaSI: 1.40, beta1y: 0.99, sd1y: 13.65, sharpe1y: 0.56, infoRatioSI: 0.19, relativeAlpha1y: 5.27, pctPositiveMonths: 64.85, consistencyRatio: 55.45, inceptionDate: "2009-03-17", source: "PMS AIF World QRC", asOfDate: "2026-01-31" },
  { strategyName: "Tulsian PMS", managerName: "Tulsian PMS Pvt Ltd", category: "Multi Cap", aumCr: 311.56, return1m: -5.20, return3m: -7.80, return6m: -3.50, return1y: 2.96, return2y: 16.80, return3y: 28.50, return5y: 26.40, returnSI: 24.80, alpha1y: -1.55, alphaSI: 13.57, beta1y: 2.05, sd1y: 26.26, sharpe1y: 0.20, infoRatioSI: 0.66, relativeAlpha1y: 2.96, pctPositiveMonths: 56.52, consistencyRatio: 56.52, inceptionDate: "2018-08-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Phoenix PMS", managerName: "360 ONE Asset Management", category: "Multi Cap", aumCr: 1818.2, return1m: -3.40, return3m: -2.80, return6m: 0.80, return1y: 7.63, return2y: 12.50, return3y: 16.40, return5y: 15.80, returnSI: 14.20, alpha1y: 0.30, alphaSI: 3.56, beta1y: 0.93, sd1y: 13.55, sharpe1y: 0.25, infoRatioSI: 0.66, relativeAlpha1y: 7.63, pctPositiveMonths: 68.33, consistencyRatio: 63.33, inceptionDate: "2018-01-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Healthcare Portfolio", managerName: "InCred Asset Management", category: "Thematic", aumCr: 508.5, return1m: -1.90, return3m: 0.50, return6m: 4.20, return1y: 14.14, return2y: 13.80, return3y: 16.20, return5y: 18.50, returnSI: 17.60, alpha1y: 5.79, alphaSI: 6.54, beta1y: 0.80, sd1y: 18.90, sharpe1y: 0.47, infoRatioSI: 0.61, relativeAlpha1y: 14.14, pctPositiveMonths: 49.15, consistencyRatio: 49.15, inceptionDate: "2019-01-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "AAA IOP", managerName: "AlfAccurate Advisors", category: "Multi Cap", aumCr: 2175.34, return1m: -3.10, return3m: -3.80, return6m: -0.80, return1y: 4.25, return2y: 10.60, return3y: 18.40, return5y: 19.20, returnSI: 17.80, alpha1y: -3.08, alphaSI: 6.49, beta1y: 0.94, sd1y: 12.98, sharpe1y: 0.00, infoRatioSI: 0.60, relativeAlpha1y: 4.25, pctPositiveMonths: 57.73, consistencyRatio: 57.73, inceptionDate: "2015-04-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "High Quality Consistent Compounders", managerName: "Prescientcap Investment Advisors", category: "Multi Cap", aumCr: 338.74, return1m: -4.80, return3m: -6.50, return6m: -3.20, return1y: 4.39, return2y: 12.40, return3y: 20.50, returnSI: 18.20, alpha1y: -2.94, alphaSI: 7.73, beta1y: 1.34, sd1y: 20.42, sharpe1y: 0.00, infoRatioSI: 0.60, relativeAlpha1y: 4.39, pctPositiveMonths: 61.22, consistencyRatio: 53.06, inceptionDate: "2021-03-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Pathfinder Value Fund", managerName: "Maximal Capital", category: "Multi Cap", aumCr: 170.06, return1m: -4.20, return3m: -5.80, return6m: -2.50, return1y: 2.41, return2y: 14.80, return3y: 22.60, returnSI: 21.40, alpha1y: -4.92, alphaSI: 11.46, beta1y: 1.17, sd1y: 16.68, sharpe1y: -0.11, infoRatioSI: 0.58, relativeAlpha1y: 2.41, pctPositiveMonths: 61.36, consistencyRatio: 63.64, inceptionDate: "2022-05-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "All Weather Equity", managerName: "Capitalmind Financial Services", category: "Multi Cap", aumCr: 265.59, return1m: -2.40, return3m: -1.20, return6m: 1.50, return1y: 6.31, return2y: 10.80, returnSI: 12.20, alpha1y: -1.02, alphaSI: 2.61, beta1y: 0.92, sd1y: 12.60, sharpe1y: 0.16, infoRatioSI: 0.55, relativeAlpha1y: 6.31, pctPositiveMonths: 66.67, consistencyRatio: 57.14, inceptionDate: "2022-07-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Growth Pro Max", managerName: "Invasset LLP", category: "Multi Cap", aumCr: 344.24, return1m: -5.60, return3m: -8.40, return6m: -5.20, return1y: -0.08, return2y: 12.60, return3y: 22.80, returnSI: 21.50, alpha1y: -7.41, alphaSI: 11.58, beta1y: 0.75, sd1y: 12.86, sharpe1y: -0.34, infoRatioSI: 0.54, relativeAlpha1y: -0.08, pctPositiveMonths: 52.78, consistencyRatio: 52.78, inceptionDate: "2022-06-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Multicap Growth Equity Strategy", managerName: "Girik Wealth Advisors", category: "Multi Cap", aumCr: 1556.55, return1m: -5.40, return3m: -7.60, return6m: -5.80, return1y: -1.57, return2y: 9.80, return3y: 18.90, return5y: 20.40, returnSI: 19.80, alpha1y: -8.90, alphaSI: 8.55, beta1y: 0.79, sd1y: 11.67, sharpe1y: -0.50, infoRatioSI: 0.50, relativeAlpha1y: -1.57, pctPositiveMonths: 58.03, consistencyRatio: 61.14, inceptionDate: "2015-11-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "SISOP", managerName: "Sundaram Alternate Assets", category: "Multi Cap", aumCr: 1360.38, return1m: -3.60, return3m: -3.20, return6m: 0.80, return1y: 11.52, return2y: 14.60, return3y: 18.80, return5y: 17.50, returnSI: 16.20, alpha1y: 4.19, alphaSI: 6.17, beta1y: 1.07, sd1y: 17.38, sharpe1y: 0.42, infoRatioSI: 0.48, relativeAlpha1y: 11.52, pctPositiveMonths: 50.79, consistencyRatio: 56.02, inceptionDate: "2015-01-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "India Focus Portfolio Series I", managerName: "Kotak Mahindra Asset Management", category: "Multi Cap", aumCr: 760.36, return1m: -2.80, return3m: -2.40, return6m: 0.50, return1y: 6.32, return2y: 11.20, return3y: 13.80, return5y: 12.60, returnSI: 11.80, alpha1y: -1.01, alphaSI: 1.68, beta1y: 0.98, sd1y: 13.85, sharpe1y: 0.15, infoRatioSI: 0.46, relativeAlpha1y: 6.32, pctPositiveMonths: 56.17, consistencyRatio: 56.79, inceptionDate: "2012-06-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "RISE", managerName: "Invesco Asset Management", category: "Multi Cap", aumCr: 345.6, return1m: -2.50, return3m: 0.80, return6m: 4.80, return1y: 14.96, return2y: 12.40, return3y: 14.50, returnSI: 11.20, alpha1y: 6.61, alphaSI: 0.51, beta1y: 1.16, sd1y: 16.03, sharpe1y: 0.60, infoRatioSI: 0.44, relativeAlpha1y: 14.96, pctPositiveMonths: 53.85, consistencyRatio: 50.43, inceptionDate: "2021-02-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Special Situations and Technology Strategy", managerName: "Negen Capital Services", category: "Multi Cap", aumCr: 1222.49, return1y: 3.33, return3y: 25.04, return5y: 26.82, returnSI: 16.74, alpha1y: -6.61, alphaSI: 4.62, beta1y: 1.26, sd1y: 22.26, sharpe1y: -0.16, infoRatioSI: 0.43, relativeAlpha1y: 0.72, pctPositiveMonths: 58.42, consistencyRatio: 57.43, inceptionDate: "2016-06-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "High Growth Select Stock", managerName: "Alchemy Capital Management", category: "Multi Cap", aumCr: 4352.63, return1m: -6.20, return3m: -8.80, return6m: -4.50, return1y: -1.80, return2y: 10.50, return3y: 18.40, return5y: 20.80, returnSI: 16.20, alpha1y: -9.13, alphaSI: 4.97, beta1y: 1.26, sd1y: 20.60, sharpe1y: -0.30, infoRatioSI: 0.40, relativeAlpha1y: -1.8, pctPositiveMonths: 58.54, consistencyRatio: 60.0, inceptionDate: "2017-08-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Growth Leaders Strategy", managerName: "ICICI Prudential AMC", category: "Multi Cap", aumCr: 1634.19, return1m: -2.60, return3m: -1.80, return6m: 1.20, return1y: 6.90, return2y: 11.80, return3y: 13.50, return5y: 12.80, returnSI: 11.60, alpha1y: -0.43, alphaSI: 0.62, beta1y: 1.03, sd1y: 14.30, sharpe1y: 0.18, infoRatioSI: 0.40, relativeAlpha1y: 6.9, pctPositiveMonths: 53.54, consistencyRatio: 53.54, inceptionDate: "2014-09-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "All Weather Fund", managerName: "Ckredence Wealth Management", category: "Multi Cap", aumCr: 209.45, return1m: -2.20, return3m: -0.80, return6m: 2.40, return1y: 8.38, return2y: 12.60, return3y: 14.80, returnSI: 12.40, alpha1y: 1.05, alphaSI: 2.12, beta1y: 0.94, sd1y: 14.27, sharpe1y: 0.29, infoRatioSI: 0.37, relativeAlpha1y: 8.38, pctPositiveMonths: 52.73, consistencyRatio: 52.73, inceptionDate: "2020-06-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Emerging Opportunities", managerName: "Abakkus Asset Manager", category: "Small & Mid Cap", aumCr: 5506.43, return1m: -5.79, return3m: -6.06, return6m: -5.16, return1y: 0.84, return2y: 8.56, return3y: 21.50, return5y: 24.98, returnSI: 27.20, alpha1y: -5.16, alphaSI: 8.8, beta1y: 0.85, sd1y: 19.5, sharpe1y: 0.22, infoRatioSI: 0.35, relativeAlpha1y: 2.17, pctPositiveMonths: 58.0, consistencyRatio: 55.0, inceptionDate: "2020-07-01", source: "PMS AIF World Top 10", asOfDate: "2026-01-31" },
  { strategyName: "Shift Strategy", managerName: "Carnelian Asset Management", category: "Small & Mid Cap", aumCr: 4666.97, return1m: -6.74, return3m: -7.51, return6m: -7.25, return1y: -3.49, return2y: 8.78, return3y: 27.36, return5y: 28.89, returnSI: 31.67, alpha1y: -11.49, alphaSI: 14.0, beta1y: 0.90, sd1y: 14.7, sharpe1y: 0.18, infoRatioSI: 0.38, relativeAlpha1y: -3.49, pctPositiveMonths: 60.0, consistencyRatio: 58.0, inceptionDate: "2019-12-01", source: "PMS AIF World Top 10", asOfDate: "2026-01-31" },
  { strategyName: "Growth Fund", managerName: "Green Lantern Capital LLP", category: "Small & Mid Cap", aumCr: 1274.14, return1m: -1.17, return3m: -0.01, return6m: -0.08, return1y: 5.08, return2y: 15.97, return3y: 40.55, return5y: 42.72, returnSI: 22.91, alpha1y: -2.92, alphaSI: 6.5, beta1y: 1.10, sd1y: 20.8, sharpe1y: 0.35, infoRatioSI: 0.30, relativeAlpha1y: 5.08, pctPositiveMonths: 56.0, consistencyRatio: 54.0, inceptionDate: "2020-01-01", source: "PMS AIF World Top 10", asOfDate: "2026-01-31" },
  { strategyName: "Diversified Fund", managerName: "Wallfort PMS", category: "Small & Mid Cap", aumCr: 369.17, return1m: -10.52, return3m: -18.50, return6m: -12.89, return1y: -7.94, return2y: 17.54, return3y: 36.58, return5y: 35.53, returnSI: 21.94, alpha1y: -7.00, alphaSI: 5.95, beta1y: 1.21, sd1y: 25.23, sharpe1y: -0.16, infoRatioSI: 0.23, relativeAlpha1y: 2.89, pctPositiveMonths: 61.45, consistencyRatio: 54.22, inceptionDate: "2018-11-01", source: "PMS AIF World QRC", asOfDate: "2026-01-31" },
  { strategyName: "Core Fund", managerName: "Stallion Asset Pvt Ltd", category: "Multi Cap", aumCr: 6361.36, return1m: -4.34, return3m: -6.93, return6m: -2.59, return1y: 7.15, return2y: 23.36, return3y: 38.45, return5y: 26.56, returnSI: 27.30, alpha1y: -8.37, alphaSI: 13.52, beta1y: 1.03, sd1y: 17.59, sharpe1y: -0.30, infoRatioSI: 1.15, relativeAlpha1y: -1.18, pctPositiveMonths: 73.56, consistencyRatio: 60.92, inceptionDate: "2018-10-22", source: "PMS AIF World QRC", asOfDate: "2026-01-31" },
  { strategyName: "Equity Fund", managerName: "Sameeksha Capital Pvt Ltd", category: "Multi Cap", aumCr: 1136.46, return1m: -4.61, return3m: -5.97, return6m: -6.09, return1y: 4.75, return2y: 8.91, return3y: 23.32, return5y: 22.31, returnSI: 20.76, alpha1y: -3.25, alphaSI: 6.7, beta1y: 0.82, sd1y: 14.5, sharpe1y: 0.45, infoRatioSI: 0.32, relativeAlpha1y: 4.75, pctPositiveMonths: 62.0, consistencyRatio: 60.0, inceptionDate: "2017-09-01", source: "PMS AIF World Top 10", asOfDate: "2026-01-31" },
  { strategyName: "Multicap Advantage", managerName: "IIFL / 360 ONE Asset", category: "Multi Cap", aumCr: 3085, return1m: -3.20, return3m: -5.40, return6m: -2.10, return1y: 15.69, return2y: 14.80, return3y: 22.50, return5y: 19.80, returnSI: 18.40, alpha1y: -3.50, alphaSI: 5.50, beta1y: 0.75, sd1y: 11.80, sharpe1y: 0.48, infoRatioSI: 0.42, relativeAlpha1y: 15.69, pctPositiveMonths: 58.0, consistencyRatio: 56.0, inceptionDate: "2018-06-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "India Discovery Strategy", managerName: "Vallum Capital Advisors", category: "Multi Cap", aumCr: 1515, return1m: -4.80, return3m: -8.10, return6m: -4.50, return1y: 1.13, return2y: 12.40, return3y: 19.80, return5y: 22.10, returnSI: 20.50, alpha1y: -6.20, alphaSI: 8.90, beta1y: 0.92, sd1y: 16.40, sharpe1y: -0.22, infoRatioSI: 0.46, relativeAlpha1y: 1.13, pctPositiveMonths: 55.0, consistencyRatio: 53.0, inceptionDate: "2015-04-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Blended Rangoli", managerName: "UNIFI Capital", category: "Multi Cap", aumCr: 20654, return1m: -2.90, return3m: -4.20, return6m: -1.80, return1y: 10.13, return2y: 11.50, return3y: 18.60, return5y: 17.20, returnSI: 15.80, alpha1y: 2.80, alphaSI: 4.20, beta1y: 0.88, sd1y: 13.50, sharpe1y: 0.35, infoRatioSI: 0.38, relativeAlpha1y: 10.13, pctPositiveMonths: 57.0, consistencyRatio: 55.0, inceptionDate: "2015-08-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Emerging Champions Portfolio", managerName: "Roha Asset Managers", category: "Small & Mid Cap", aumCr: 354, return1m: -6.10, return3m: -9.80, return6m: -7.20, return1y: -1.17, return2y: 10.80, return3y: 24.50, return5y: 21.80, returnSI: 19.20, alpha1y: -8.50, alphaSI: 6.80, beta1y: 1.05, sd1y: 18.90, sharpe1y: -0.35, infoRatioSI: 0.28, relativeAlpha1y: -1.17, pctPositiveMonths: 52.0, consistencyRatio: 50.0, inceptionDate: "2019-06-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
  { strategyName: "Long-Term Equity Portfolio", managerName: "Xponent Tribe LLP", category: "Multi Cap", aumCr: 62, return1m: -3.50, return3m: -6.20, return6m: -3.80, return1y: 2.53, return2y: 15.20, return3y: 28.40, return5y: 26.50, returnSI: 23.80, alpha1y: -4.80, alphaSI: 11.20, beta1y: 0.78, sd1y: 14.20, sharpe1y: -0.15, infoRatioSI: 0.52, relativeAlpha1y: 2.53, pctPositiveMonths: 60.0, consistencyRatio: 58.0, inceptionDate: "2020-11-01", source: "PMS AIF World QRC", asOfDate: "2025-12-31" },
];

export async function seedPmsIndustrySchemes() {
  console.log(`[PMS Validation] Running consistency checks on ${PMS_SEED_DATA.length} schemes...`);
  const { valid, warnings } = validateAllPmsData(PMS_SEED_DATA);

  const errorCount = warnings.filter(w => w.severity === "error").length;
  const warnCount = warnings.filter(w => w.severity === "warning").length;
  const rejectedCount = PMS_SEED_DATA.length - valid.length;

  if (rejectedCount > 0) {
    console.error(`[PMS Validation] REJECTED ${rejectedCount} schemes with mathematically impossible data. Fix seed data before they can be loaded.`);
  }
  if (warnCount > 0) {
    console.warn(`[PMS Validation] ${warnCount} warnings across schemes (data loaded but should be verified).`);
  }
  if (errorCount === 0 && warnCount === 0) {
    console.log(`[PMS Validation] All ${PMS_SEED_DATA.length} schemes passed consistency checks.`);
  }

  if (valid.length === 0) {
    console.error(`[seed] No valid PMS schemes to seed after validation.`);
    return;
  }

  await storage.bulkUpsertPmsIndustrySchemes(valid as any[]);
  console.log(`[seed] PMS industry schemes synced (${valid.length} valid of ${PMS_SEED_DATA.length} total)`);
}
