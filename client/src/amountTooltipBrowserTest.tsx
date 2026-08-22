import { createRoot } from "react-dom/client";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PrivacyProvider, usePrivacy } from "@/contexts/PrivacyContext";

function PrivacyToggle() {
  const { privacyMode, togglePrivacy } = usePrivacy();

  return (
    <button
      type="button"
      data-testid="privacy-toggle"
      aria-pressed={privacyMode}
      onClick={togglePrivacy}
    >
      {privacyMode ? "Disable privacy mode" : "Enable privacy mode"}
    </button>
  );
}

function AmountTooltipFixture() {
  return (
    <TooltipProvider delayDuration={0} skipDelayDuration={0}>
      <PrivacyProvider>
        <main>
          <PrivacyToggle />
          <AmountWithTooltip value={442300000} testId="abbreviated-amount" />
          <AmountWithTooltip value={99999} testId="full-amount" />
          <AmountWithTooltip value={null} testId="null-amount" />
        </main>
      </PrivacyProvider>
    </TooltipProvider>
  );
}

localStorage.removeItem("privacyMode");
createRoot(document.getElementById("root")!).render(<AmountTooltipFixture />);