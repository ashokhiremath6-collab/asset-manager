import { SidebarLayout } from "@/components/layout/SidebarLayout";
import { Input } from "@/components/ui/input";
import { Search } from "lucide-react";

export default function Research() {
  return (
    <SidebarLayout>
      <div className="space-y-6">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">Research</h2>
          <p className="text-muted-foreground">Analyze companies, financials, and news.</p>
        </div>
        
        <div className="relative max-w-xl">
          <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input placeholder="Search company or ticker..." className="pl-10" />
        </div>
      </div>
    </SidebarLayout>
  );
}
