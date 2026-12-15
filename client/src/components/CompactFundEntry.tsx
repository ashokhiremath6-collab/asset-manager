import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { sortSnapshotsByStatementDate } from "@shared/snapshot-date";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ActionsMenu } from "@/components/ActionsMenu";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";

export type FundDraft = {
  id: number; action: string; holdingId: string; name: string; quantity: string;
  price: string; amount: string; tradeDate: string; notes: string;
  destinationNav: string; linkExpanded: boolean;
  portfolioId?: string; entityId?: string; entityName?: string; sourceNav?: string;
  linkedPortfolioId?: string; linkedHoldingId?: string; linkedName?: string;
  destinationHoldingId?: string; destinationName?: string;
  ticker?: string; categoryId?: string; newCategoryName?: string; creatingCategory?: boolean;
};
type Option = { id: string; name: string };
const selectClass = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm";

function useFunds(portfolioId: string, entityId?: string, entityName?: string) {
  const { data: snapshots = [] } = useQuery({
    queryKey: ["manual-trade-snapshots", portfolioId],
    queryFn: () => api.getPortfolioSnapshots(portfolioId), enabled: !!portfolioId,
  });
  const ordered = sortSnapshotsByStatementDate(snapshots);
  const snapshot = (entityId ? ordered.find((s: any) => s.entityIds?.includes(entityId) || s.entityNames?.includes(entityName)) : undefined) || ordered[0];
  const { data = [], isError } = useQuery({
    queryKey: ["manual-trade-holdings", snapshot?.id],
    queryFn: () => api.getSnapshotHoldings(snapshot!.id), enabled: !!snapshot,
  });
  return { holdings: data.filter((h: any) => (!entityId || h.entityId === entityId) && !isRemovedStockHolding(h)), isError };
}

function FundSelect({ value, onChange, holdings, label, allowNew = false }: {
  value: string; onChange: (id: string) => void; holdings: any[]; label: string; allowNew?: boolean;
}) {
  return <label className="block min-w-0 text-xs font-medium">{label}
    <select aria-label={label} className={`${selectClass} mt-1`} value={value} onChange={e => onChange(e.target.value)}>
      <option value="">{allowNew ? `New ${label === "Stock" ? "stock" : "fund"} / choose existing…` : "Choose fund…"}</option>
      {holdings.map(h => <option key={h.id} value={h.id}>{h.companyName || h.name}{h.accountId || h.folioNumber ? ` · Folio ${h.accountId || h.folioNumber}` : ""}</option>)}
    </select>
  </label>;
}

function SwitchDestination({ row, portfolios, holdings, ownerName, patch }: {
  row: FundDraft; portfolios?: Option[]; holdings: any[]; ownerName?: string; patch: (p: Partial<FundDraft>) => void;
}) {
  const remote = useFunds(portfolios ? row.linkedPortfolioId || "" : "", row.entityId, ownerName);
  const options = portfolios ? remote.holdings : holdings;
  const id = portfolios ? row.linkedHoldingId || "" : row.destinationHoldingId || "";
  const name = portfolios ? row.linkedName || "" : row.destinationName || "";
  const units = Number(row.quantity) * Number(portfolios ? row.sourceNav : row.price) / Number(row.destinationNav);
  return <div className="grid gap-3 rounded-md bg-muted/40 p-3 sm:grid-cols-4">
    {portfolios && <label className="text-xs">Destination portfolio<select aria-label="Destination portfolio" className={`${selectClass} mt-1`} value={row.linkedPortfolioId || ""} onChange={e => patch({ linkedPortfolioId: e.target.value, linkedHoldingId: "", linkedName: "" })}><option value="">Choose portfolio…</option>{portfolios.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
    <FundSelect label="Destination fund" value={id} holdings={options} allowNew onChange={value => patch(portfolios ? { linkedHoldingId: value, linkedName: "" } : { destinationHoldingId: value, destinationName: "" })} />
    {!id && <label className="text-xs">New destination name<Input aria-label="New destination name" className="mt-1" value={name} onChange={e => patch(portfolios ? { linkedName: e.target.value } : { destinationName: e.target.value })} /></label>}
    <label className="text-xs">Destination NAV<Input aria-label="Destination NAV" className="mt-1" type="number" min="0" step="any" value={row.destinationNav} onChange={e => patch({ destinationNav: e.target.value })} /></label>
    <p className="self-end text-xs">Destination units: <b>{Number.isFinite(units) && units > 0 ? units.toLocaleString("en-IN", { maximumFractionDigits: 6 }) : "—"}</b><br />Both sides save together.</p>
  </div>;
}

export function CompactFundEntry<T extends FundDraft>({ rows, setRows, portfolios, entities, holdings: local = [], errors, disabled, prefix, equity = false }: {
  rows: T[]; setRows: (fn: (rows: T[]) => T[]) => void; portfolios?: Option[]; entities: Option[];
  holdings?: any[]; errors: string[][]; disabled: boolean; prefix: string; equity?: boolean;
}) {
  const first = rows[0];
  const ownerName = portfolios ? entities.find(e => e.id === first.entityId)?.name : first.entityName;
  const remote = useFunds(portfolios ? first.portfolioId || "" : "", first.entityId, ownerName);
  const { data: categories = [] } = useQuery({
    queryKey: ["stock-categories", first.portfolioId],
    queryFn: () => api.getStockCategories(first.portfolioId!),
    enabled: equity && !!first.portfolioId,
  });
  const holdings = portfolios ? remote.holdings : local.filter(h => !first.entityName || h.entityName === first.entityName);
  const [calculations, setCalculations] = useState<Record<number, string>>({});
  const patch = (id: number, change: Partial<FundDraft>) => setRows(current => current.map(r => r.id === id ? { ...r, ...change } : r));
  const context = (change: Partial<FundDraft>) => setRows(current => current.map(r => ({ ...r, ...change })));
  const choose = (id: string) => {
    const h = holdings.find((h: any) => h.id === id);
    context({ holdingId: id, name: "", ...(h ? portfolios ? { entityId: h.entityId || first.entityId } : { entityName: h.entityName || first.entityName } : {}) });
  };
  return <fieldset disabled={disabled} className="min-w-0 space-y-4" data-testid={`${prefix}-compact-entry`}>
    <p className="text-sm text-muted-foreground">Choose the owner and {equity ? "stock" : "fund"} once. Add dated rows, then save all transactions together.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-xs font-medium">Owner<select aria-label="Owner" className={`${selectClass} mt-1`} value={(portfolios ? first.entityId : first.entityName) || ""} onChange={e => context({ ...(portfolios ? { entityId: e.target.value } : { entityName: e.target.value }), holdingId: "", name: "", linkedHoldingId: "", destinationHoldingId: "" })}><option value="">No specific owner</option>{entities.map(e => <option key={e.id} value={portfolios ? e.id : e.name}>{e.name}</option>)}</select></label>
      {portfolios && <label className="text-xs font-medium">Portfolio<select aria-label="Portfolio" className={`${selectClass} mt-1`} value={first.portfolioId || ""} onChange={e => context({ portfolioId: e.target.value, holdingId: "", name: "", categoryId: "", newCategoryName: "", creatingCategory: false })}><option value="">Choose portfolio…</option>{portfolios.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      <FundSelect label={equity ? "Stock" : "Fund / folio"} value={first.holdingId} holdings={holdings} allowNew onChange={choose} />
      {!first.holdingId && <label className="text-xs font-medium">{equity ? "New stock name" : "New fund name"}<Input aria-label={equity ? "New stock name" : "New fund name"} className="mt-1" value={first.name} onChange={e => context({ name: e.target.value })} /></label>}
      {equity && !first.holdingId && <label className="text-xs font-medium">Exact ticker<Input aria-label="Exact ticker" className="mt-1" placeholder="e.g. RELIANCE.NS" value={first.ticker || ""} onChange={e => context({ ticker: e.target.value })} /></label>}
      {equity && <label className="text-xs font-medium">Stock subcategory (optional)<select aria-label="Stock subcategory" className={`${selectClass} mt-1`} value={first.creatingCategory ? "__new__" : first.categoryId || ""} onChange={e => context({ categoryId: e.target.value === "__new__" ? "" : e.target.value, creatingCategory: e.target.value === "__new__", newCategoryName: "" })}><option value="">No category</option>{categories.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="__new__">Create new subcategory</option></select></label>}
      {equity && first.creatingCategory && <label className="text-xs font-medium">New subcategory name<Input aria-label="New subcategory name" className="mt-1" value={first.newCategoryName || ""} onChange={e => context({ newCategoryName: e.target.value })} /></label>}
    </div>
    {remote.isError && <p role="alert" className="text-sm text-destructive">Could not load {equity ? "stocks" : "funds"}. Close and retry before saving.</p>}
    <p className="text-xs text-muted-foreground">{equity ? "Enter shares and price to calculate the trade amount, or choose Bonus / Split to add bonus or split shares at ₹0 cost (total cost basis stays unchanged). Amounts exclude brokerage and taxes and use the portfolio’s currency." : "For purchases, redemptions and switches, enter any two of amount, units and NAV; choose which value to calculate. Dividends require only the cash amount. Amounts use the fund’s currency. Charges are not supported here."}</p>
    <div className="space-y-2">
      {rows.map((row, index) => {
        const isSwitch = row.action.startsWith("SWITCH");
        const isSplit = row.action === "SPLIT";
        const navKey = portfolios && isSwitch ? "sourceNav" : "price";
        const mode = calculations[row.id] || (equity ? "amount" : "quantity");
        const changeNumber = (key: string, value: string, nextMode = mode) => {
          const updated = { ...row, [key]: value };
          const amount = Number(updated.amount), units = Number(updated.quantity), nav = Number(updated[navKey]);
          const derived = nextMode === "quantity" ? amount / nav : nextMode === "amount" ? units * nav : amount / units;
          patch(row.id, { [key]: value, [nextMode === "nav" ? navKey : nextMode]: Number.isFinite(derived) && derived > 0 ? String(derived) : "" });
        };
        return <section key={row.id} className="rounded-md border p-3" data-testid={`transaction-row-${index + 1}`}>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[125px_140px_1fr_1fr_1fr_1.3fr_32px]">
            <label className="text-xs">Date<Input aria-label={`Date ${index + 1}`} type="date" value={row.tradeDate} onChange={e => patch(row.id, { tradeDate: e.target.value })} /></label>
            <label className="text-xs">Type<select aria-label={`Type ${index + 1}`} className={selectClass} value={isSwitch ? "SWITCH_OUT" : row.action} onChange={e => patch(row.id, { action: e.target.value, linkExpanded: e.target.value === "SWITCH_OUT", sourceNav: row.price, amount: "", quantity: "", price: "", destinationNav: "", linkedPortfolioId: row.portfolioId || "", linkedHoldingId: "", destinationHoldingId: "" })}><option value="BUY">{equity ? "Buy" : "Purchase / SIP"}</option><option value="SELL">{equity ? "Sell" : "Redemption"}</option>{equity && <option value="SPLIT">Bonus / Split</option>}{!equity && <><option value="DIVIDEND">Dividend received</option><option value="SWITCH_OUT">Switch</option></>}</select></label>
            {isSplit ? (
              <>
                <label className="text-xs">Amount<Input aria-label={`Amount ${index + 1}`} readOnly value="0 (non-cash)" className="bg-muted/40 text-muted-foreground" /></label>
                <label className="text-xs">Bonus / split shares<Input aria-label={`Shares ${index + 1}`} type="number" min="0" step="any" placeholder="e.g. 125" value={row.quantity} onChange={e => patch(row.id, { quantity: e.target.value })} /></label>
                <label className="text-xs">Cost per share<Input aria-label={`Price ${index + 1}`} readOnly value="0" className="bg-muted/40 text-muted-foreground" /></label>
              </>
            ) : (
              <>
                <label className="text-xs">Amount<Input aria-label={`Amount ${index + 1}`} type="number" min="0" step="any" readOnly={row.action !== "DIVIDEND" && mode === "amount"} value={row.amount} onChange={e => row.action === "DIVIDEND" ? patch(row.id, { amount: e.target.value }) : changeNumber("amount", e.target.value)} /></label>
                {row.action !== "DIVIDEND" ? <>
                  <label className="text-xs">{equity ? "Shares" : "Units"}<Input aria-label={`${equity ? "Shares" : "Units"} ${index + 1}`} type="number" min="0" step="any" readOnly={mode === "quantity"} value={row.quantity} onChange={e => changeNumber("quantity", e.target.value)} /></label>
                  <label className="text-xs">{equity ? "Price" : "NAV"}<Input aria-label={`${equity ? "Price" : "NAV"} ${index + 1}`} type="number" min="0" step="any" readOnly={mode === "nav"} value={row[navKey] || ""} onChange={e => changeNumber(navKey, e.target.value)} /></label>
                </> : <div className="hidden lg:col-span-2 lg:block" />}
              </>
            )}
            <label className="text-xs">Notes<Input aria-label={`Notes ${index + 1}`} placeholder={isSplit ? "e.g. 1:1 bonus issue" : "Optional note"} value={row.notes} onChange={e => patch(row.id, { notes: e.target.value })} /></label>
            <div className="self-end"><ActionsMenu triggerLabel={`Row ${index + 1} actions`} items={[{ label: "Remove row", destructive: true, disabled: rows.length === 1 || disabled, onSelect: () => setRows(current => current.filter(r => r.id !== row.id)) }]} /></div>
          </div>
          {row.action !== "DIVIDEND" && !isSplit && <label className="my-2 flex items-center gap-2 text-xs text-muted-foreground">Calculate<select aria-label={`Calculate ${index + 1}`} className="rounded border bg-background p-1" value={mode} onChange={e => { setCalculations(c => ({ ...c, [row.id]: e.target.value })); changeNumber("amount", row.amount, e.target.value); }}><option value="quantity">{equity ? "Shares = amount ÷ price" : "Units = amount ÷ NAV"}</option><option value="amount">{equity ? "Amount = shares × price" : "Amount = units × NAV"}</option><option value="nav">{equity ? "Price = amount ÷ shares" : "NAV = amount ÷ units"}</option></select></label>}
          {isSplit && <p className="mt-2 text-xs text-muted-foreground">Adds shares at ₹0 cost. Total purchase cost stays unchanged and average cost per share adjusts automatically.</p>}
          {isSwitch && <SwitchDestination row={row} portfolios={portfolios} holdings={holdings} ownerName={ownerName} patch={p => patch(row.id, p)} />}
          {!!errors[index]?.length && <ul role="alert" className="mt-2 text-xs text-destructive">{errors[index].map(e => <li key={e}>{e}</li>)}</ul>}
        </section>;
      })}
    </div>
  </fieldset>;
}