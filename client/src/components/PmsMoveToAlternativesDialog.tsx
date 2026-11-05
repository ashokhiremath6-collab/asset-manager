import { useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type Portfolio = {
  id: string;
  name: string;
  entityName: string | null;
  currency: string;
};

type Preview = {
  reviewVersion: string;
  name: string;
  entityName: string | null;
  currency: string;
  portfolioCount: number;
  snapshotCount: number;
  cashFlowCount: number;
  documentCount: number;
  latestValue: number | null;
  latestDate: string | null;
};

type Props = {
  portfolio: Portfolio | null;
  onClose: () => void;
  onMoved: () => void;
};

async function responseMessage(response: Response) {
  const body = await response.json().catch(() => null);
  if (typeof body?.error === "string") return body.error;
  if (typeof body?.message === "string") return body.message;
  return `Request failed (${response.status}).`;
}

function formatMoney(value: number | null, currency: string) {
  if (value == null || !Number.isFinite(value)) return "Not available";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(value);
}

function formatDate(value: string | null) {
  if (!value) return "Not available";
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(parsed);
}

export default function PmsMoveToAlternativesDialog({ portfolio, onClose, onMoved }: Props) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [staleReview, setStaleReview] = useState(false);
  const [pending, setPending] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!portfolio) {
      setPreview(null);
      setPreviewError(null);
      setWriteError(null);
      setStaleReview(false);
      return;
    }

    const controller = new AbortController();
    setPreview(null);
    setPreviewError(null);
    setWriteError(null);
    setStaleReview(false);
    setLoadingPreview(true);

    fetch(`/api/pms/${encodeURIComponent(portfolio.id)}/move-to-alternatives/preview`, {
      credentials: "include",
      signal: controller.signal,
    })
      .then(async response => {
        if (!response.ok) throw new Error(await responseMessage(response));
        return response.json() as Promise<Preview>;
      })
      .then(data => setPreview(data))
      .catch(error => {
        if (error?.name !== "AbortError") {
          setPreviewError(error instanceof Error ? error.message : "Could not load the review preview.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingPreview(false);
      });

    return () => controller.abort();
  }, [portfolio?.id, reloadKey]);

  const close = () => {
    if (!pending) onClose();
  };

  const reloadPreview = () => {
    if (pending) return;
    setPreview(null);
    setPreviewError(null);
    setWriteError(null);
    setStaleReview(false);
    setReloadKey(key => key + 1);
  };

  const moveToAlternatives = async () => {
    if (!portfolio || !preview || pending || staleReview) return;
    setPending(true);
    setWriteError(null);
    try {
      const response = await fetch(
        `/api/pms/${encodeURIComponent(portfolio.id)}/move-to-alternatives`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reviewVersion: preview.reviewVersion }),
        },
      );
      if (!response.ok) {
        const message = await responseMessage(response);
        const isStale = response.status === 409
          || response.status === 412
          || /stale|review version|preview has changed|version mismatch/i.test(message);
        setStaleReview(isStale);
        setWriteError(message);
        return;
      }
      onMoved();
      onClose();
    } catch (error) {
      setWriteError(error instanceof Error ? error.message : "Could not move this portfolio.");
    } finally {
      setPending(false);
    }
  };

  const displayedName = preview?.name ?? portfolio?.name ?? "";
  const displayedOwner = preview?.entityName ?? portfolio?.entityName ?? null;

  return (
    <Dialog
      open={!!portfolio}
      onOpenChange={open => {
        if (!open) close();
      }}
    >
      <DialogContent
        className={`max-h-[90dvh] overflow-y-auto sm:max-w-lg ${pending ? "[&>button:last-child]:pointer-events-none [&>button:last-child]:opacity-40" : ""}`}
        onEscapeKeyDown={event => {
          if (pending) event.preventDefault();
        }}
        onPointerDownOutside={event => {
          if (pending) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>Move to Alternatives</DialogTitle>
          <DialogDescription>
            Review the classification change and preserved register history before confirming.
          </DialogDescription>
        </DialogHeader>

        {loadingPreview && (
          <div className="space-y-3 py-4" aria-label="Loading preview" aria-live="polite">
            <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-20 animate-pulse rounded-md bg-muted" />
            <div className="h-16 animate-pulse rounded-md bg-muted" />
          </div>
        )}

        {previewError && (
          <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <p>{previewError}</p>
            <Button type="button" variant="outline" size="sm" className="mt-3" onClick={reloadPreview}>
              <RefreshCw className="mr-2 size-4" />
              Reload preview
            </Button>
          </div>
        )}

        {preview && (
          <div className="space-y-4">
            <section className="rounded-lg border bg-muted/25 p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Portfolio</p>
              <p className="mt-1 font-semibold">{displayedName}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Owner: {displayedOwner || "Unassigned"}
              </p>
              <div className="mt-4 flex items-center gap-2 text-sm">
                <span className="rounded-md border bg-background px-2.5 py-1.5">{preview.currency}</span>
                <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="rounded-md border border-primary/30 bg-primary/5 px-2.5 py-1.5 font-medium">
                  Alternatives / Other
                </span>
              </div>
            </section>

            <section className="rounded-lg border p-4">
              <h3 className="text-sm font-semibold">History that will remain</h3>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <div>
                  <dt className="text-muted-foreground">Portfolios</dt>
                  <dd className="mt-0.5 font-medium">{preview.portfolioCount}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Value snapshots</dt>
                  <dd className="mt-0.5 font-medium">{preview.snapshotCount}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Cash-flow entries</dt>
                  <dd className="mt-0.5 font-medium">{preview.cashFlowCount}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Latest saved statement value</dt>
                  <dd className="mt-0.5 font-medium">{formatMoney(preview.latestValue, preview.currency)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Documents retained</dt>
                  <dd className="mt-0.5 font-medium">{preview.documentCount}</dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-muted-foreground">Latest value date</dt>
                  <dd className="mt-0.5 font-medium">{formatDate(preview.latestDate)}</dd>
                </div>
              </dl>
            </section>

            <div className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
              <p className="font-medium">Classification only</p>
              <p className="text-muted-foreground">
                No purchase, sale, or cash movement will be recorded. Existing documents and history are retained.
                Future return calculations will follow Alternatives rules.
              </p>
            </div>
          </div>
        )}

        {writeError && (
          <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <p className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
              <span>{writeError}</span>
            </p>
            {staleReview && (
              <Button type="button" variant="outline" size="sm" className="mt-3" onClick={reloadPreview}>
                <RefreshCw className="mr-2 size-4" />
                Reload preview
              </Button>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={moveToAlternatives}
            disabled={!preview || loadingPreview || !!previewError || pending || staleReview}
          >
            {pending ? <><Loader2 className="mr-2 size-4 animate-spin" />Moving…</> : "Confirm move"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
