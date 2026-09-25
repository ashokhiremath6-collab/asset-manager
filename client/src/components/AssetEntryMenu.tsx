import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Plus } from "lucide-react";

const EntryContext = createContext<{
  slot: HTMLDivElement | null;
  setSlot: (node: HTMLDivElement | null) => void;
} | null>(null);

/** Placement only: existing forms, validation and save handlers remain mounted. */
export function AssetEntryProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return <EntryContext.Provider value={{ slot, setSlot }}>{children}</EntryContext.Provider>;
}

/** Move the existing cash-flow launch button, never the editor or its state. */
export function AssetEntryAction({ children }: { children: ReactNode }) {
  const context = useContext(EntryContext);
  return context?.slot ? createPortal(children, context.slot) : <>{children}</>;
}

export function AssetEntryMenu({ children }: { children: ReactNode }) {
  const context = useContext(EntryContext);
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const menu = ref.current;
    let frame = 0;
    const modalOpen = () => !!document.querySelector('[role="dialog"][data-state="open"],[role="alertdialog"][data-state="open"]');
    const outside = (event: PointerEvent) => {
      if (menu && !modalOpen() && !menu.contains(event.target as Node)) menu.open = false;
    };
    const launch = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest("button,a")) return;
      cancelAnimationFrame(frame);
      // Wait for the original click handler to open its editor. Keeping the
      // menu beneath a modal preserves that modal's original return-focus target.
      frame = requestAnimationFrame(() => { if (menu && !modalOpen()) menu.open = false; });
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && menu && !modalOpen()) {
        menu.open = false;
        menu.querySelector("summary")?.focus();
      }
    };
    menu?.addEventListener("click", launch);
    menu?.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);
    return () => {
      cancelAnimationFrame(frame);
      menu?.removeEventListener("click", launch);
      menu?.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
    };
  }, []);
  return <details ref={ref} className="relative shrink-0" data-testid="asset-entry-menu">
    <summary className="flex h-9 cursor-pointer list-none items-center justify-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden"
      data-testid="button-asset-entry-menu">
      <Plus className="size-4" />Add / update<ChevronDown className="size-4" />
    </summary>
    <div className="fixed inset-x-4 z-50 mt-2 grid max-h-[min(65dvh,34rem)] gap-0 overflow-y-auto rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg sm:absolute sm:inset-x-auto sm:right-0 sm:w-80">
      <p className="mb-2 text-xs font-semibold">Choose an entry action</p>
      <div className="grid gap-2 [&>button]:w-full [&>button]:justify-start">{children}</div>
      <div ref={context?.setSlot} className="mt-2 grid gap-2 empty:hidden [&>div]:grid [&_button]:w-full [&_button]:justify-start" />
      <p className="mt-3 border-t pt-2 text-xs leading-relaxed text-muted-foreground">
        For corrections, open the investment and use Edit beside its details or transaction.
        Each action uses its existing form and safeguards.
      </p>
    </div>
  </details>;
}