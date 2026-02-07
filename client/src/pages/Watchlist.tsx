import { SidebarLayout } from "@/components/layout/SidebarLayout";

export default function Watchlist() {
  return (
    <SidebarLayout>
      <div className="space-y-6">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">Watchlist</h2>
          <p className="text-muted-foreground">Track companies of interest and set alerts.</p>
        </div>
      </div>
    </SidebarLayout>
  );
}
