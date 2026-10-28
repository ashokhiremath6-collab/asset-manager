import { useEffect, useState } from "react";
import { AlertCircle, Download, Eye, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type ViewState =
  | { status: "loading" }
  | { status: "ready"; url: string; mimeType: string; fileName: string }
  | { status: "missing"; message: string }
  | { status: "error"; message: string };

const supportedMimeTypes = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

async function matchesFileSignature(blob: Blob, mimeType: string) {
  const bytes = new Uint8Array(await blob.slice(0, 1024).arrayBuffer());
  if (mimeType === "application/pdf") {
    return new TextDecoder().decode(bytes).includes("%PDF-");
  }
  if (mimeType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === "image/png") {
    return bytes.length >= 8
      && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  }
  if (mimeType === "image/webp") {
    return bytes.length >= 12
      && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF"
      && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  }
  return false;
}

function messageForStatus(status: number) {
  if (status === 404) return "No attachment is available for this policy.";
  if (status === 401) return "Your session has expired. Sign in again to access this policy.";
  if (status === 403) return "You do not have permission to access this policy document.";
  if (status === 503) return "Unable to access the policy document right now. Please try again.";
  return `Unable to access the policy document (${status}). Please try again.`;
}

function responseFileName(disposition: string | null, fallback: string) {
  const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded.replace(/^"|"$/g, ""));
    } catch {
      // Fall back to a plain filename when the header is malformed.
    }
  }
  const plain = disposition?.match(/filename="?([^";]+)"?/i)?.[1];
  return plain || fallback;
}

export function InsurancePolicyViewer({
  policyId,
  policyName,
  fileName,
}: {
  policyId: string;
  policyName: string;
  fileName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [viewState, setViewState] = useState<ViewState>({ status: "loading" });

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let objectUrl: string | null = null;
    setViewState({ status: "loading" });

    const loadDocument = async () => {
      try {
        const response = await fetch(`/api/insurance-policies/${encodeURIComponent(policyId)}/document`, {
          method: "GET",
          credentials: "include",
          signal: controller.signal,
        });
        if (!response.ok) {
          const message = messageForStatus(response.status);
          setViewState(response.status === 404
            ? { status: "missing", message }
            : { status: "error", message });
          return;
        }

        const mimeType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        if (!supportedMimeTypes.has(mimeType)) {
          setViewState({
            status: "error",
            message: "Unable to access this attachment because its file type is not supported for viewing.",
          });
          return;
        }

        const blob = await response.blob();
        if (controller.signal.aborted) return;
        const validFile = await matchesFileSignature(blob, mimeType);
        if (controller.signal.aborted) return;
        if (!validFile) {
          setViewState({
            status: "error",
            message: "Unable to access this attachment because its contents do not match a supported document.",
          });
          return;
        }
        objectUrl = URL.createObjectURL(new Blob([blob], { type: mimeType }));
        setViewState({
          status: "ready",
          url: objectUrl,
          mimeType,
          fileName: responseFileName(response.headers.get("content-disposition"), fileName || "Policy document"),
        });
      } catch {
        if (controller.signal.aborted) return;
        setViewState({
          status: "error",
          message: "Unable to access the policy document. Check your connection and try again.",
        });
      }
    };

    void loadDocument();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, policyId, fileName, attempt]);

  const retry = () => setAttempt((current) => current + 1);

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 px-2 text-xs"
        onClick={() => setOpen(true)}
        aria-label={`View policy document for ${policyName}`}
        data-testid={`button-view-policy-${policyId}`}
      >
        <Eye className="mr-1 h-3.5 w-3.5" />
        View policy
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[90dvh] w-[calc(100vw-1rem)] max-w-5xl flex-col overflow-hidden">
          <DialogHeader className="pr-8">
            <DialogTitle>{policyName} — policy document</DialogTitle>
            <DialogDescription>
              The document is retrieved securely from your policy record.
            </DialogDescription>
          </DialogHeader>

          {viewState.status === "loading" && (
            <div className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-md border bg-muted/20" role="status" aria-live="polite">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              <p className="text-sm text-muted-foreground">Loading policy document…</p>
            </div>
          )}

          {(viewState.status === "missing" || viewState.status === "error") && (
            <div className="flex min-h-56 flex-col items-center justify-center gap-3 rounded-md border border-destructive/20 bg-destructive/5 px-5 text-center" role="alert">
              <AlertCircle className="h-6 w-6 text-destructive" />
              <p className="max-w-lg text-sm">{viewState.message}</p>
              <Button type="button" variant="outline" size="sm" onClick={retry}>
                <RefreshCw className="mr-2 h-4 w-4" />
                Retry access
              </Button>
            </div>
          )}

          {viewState.status === "ready" && (
            <>
              <div className="flex min-w-0 items-center justify-between gap-3">
                <p className="truncate text-sm text-muted-foreground" title={viewState.fileName}>{viewState.fileName}</p>
                <Button asChild variant="outline" size="sm" className="shrink-0">
                  <a href={viewState.url} download={viewState.fileName}>
                    <Download className="mr-2 h-4 w-4" />
                    Download
                  </a>
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto rounded-md border bg-muted/20">
                {viewState.mimeType === "application/pdf" ? (
                  <iframe
                    src={viewState.url}
                    title={`${policyName} policy PDF`}
                    className="h-[65dvh] min-h-64 w-full"
                  />
                ) : (
                  <div className="flex min-h-64 items-center justify-center p-3">
                    <img
                      src={viewState.url}
                      alt={`${policyName} policy attachment`}
                      className="max-h-[65dvh] max-w-full object-contain"
                    />
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
