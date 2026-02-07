import { SidebarLayout } from "@/components/layout/SidebarLayout";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function Opportunities() {
  return (
    <SidebarLayout>
      <div className="space-y-6">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">Opportunity Explorer</h2>
          <p className="text-muted-foreground">Discover investment themes and screen for relevant companies.</p>
        </div>
        
        <div className="flex gap-4 max-w-2xl">
          <Input placeholder="Enter a theme (e.g. 'Defence Sector', 'Green Hydrogen')" />
          <Button>Generate Brief</Button>
        </div>
      </div>
    </SidebarLayout>
  );
}
