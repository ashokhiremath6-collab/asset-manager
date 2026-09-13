import { createRoot } from "react-dom/client";
import { useState } from "react";
import { IntelligenceWorkspace } from "@/pages/PortfolioIntelligence";
import "@/index.css";
function Fixture() {
  const [scope, setScope] = useState("one");
  return <div className="p-4"><label>Scope <select aria-label="Scope" value={scope} onChange={e => setScope(e.target.value)}><option value="one">Owner one</option><option value="two">Owner two</option></select></label>
    <IntelligenceWorkspace key={scope} entityIds={[scope]} includeUnassigned={false} label={`Owner ${scope}`} />
  </div>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);