import { useState } from "react";
import { createRoot } from "react-dom/client";
import { AssetDateInput } from "@/components/AssetDateInput";
import { assetDateToIso } from "@shared/asset-date";
import "./index.css";

function BrowserTest() {
  const [value, setValue] = useState("02-08-26");
  const [applied, setApplied] = useState("");
  return (
    <main>
      <AssetDateInput aria-label="Bridge start date" value={value} onValueChange={setValue} />
      <button disabled={!assetDateToIso(value)} onClick={() => setApplied(assetDateToIso(value) || "")}>
        Reconcile
      </button>
      <output data-testid="applied-date">{applied}</output>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<BrowserTest />);