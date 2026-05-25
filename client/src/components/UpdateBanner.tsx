import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

const POLL_INTERVAL_MS = 2 * 60 * 1000; // 2 minutes

export function UpdateBanner() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const initialBuildTime = useRef<string | null>(null);

  useEffect(() => {
    // Skip in development: SERVER_BUILD_TIME is regenerated on every tsx restart
    // (and the dev server restarts frequently via HMR), which would spam the banner.
    if (import.meta.env.DEV) return;

    let timer: ReturnType<typeof setInterval>;

    async function checkVersion() {
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const { buildTime } = await res.json();
        if (!buildTime) return;
        if (initialBuildTime.current === null) {
          initialBuildTime.current = buildTime;
        } else if (buildTime !== initialBuildTime.current) {
          setUpdateAvailable(true);
          clearInterval(timer);
        }
      } catch {
        // network error – ignore
      }
    }

    checkVersion();
    timer = setInterval(checkVersion, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  if (!updateAvailable) return null;

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-lg border border-primary/40 bg-background/95 shadow-lg px-4 py-3 text-sm backdrop-blur-sm" data-testid="banner-update-available">
      <RefreshCw className="size-4 text-primary shrink-0" />
      <span className="text-foreground font-medium">A new version is available.</span>
      <Button
        size="sm"
        className="h-7 px-3 text-xs"
        onClick={() => window.location.reload()}
        data-testid="button-reload-new-version"
      >
        Reload now
      </Button>
    </div>
  );
}
