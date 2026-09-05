export type ManualCashFlowEndpointTarget = {
  assetClass: string;
  id: string;
};

export function manualCashFlowEndpoint(
  target: ManualCashFlowEndpointTarget,
  suffix: "cash-flows" | "cash-flows/batch" | "performance",
) {
  return `/api/manual-assets/${target.assetClass}/${target.id}/${suffix}`;
}