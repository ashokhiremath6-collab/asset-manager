import { SidebarLayout } from "@/components/layout/SidebarLayout";

export default function Journal() {
  return (
    <SidebarLayout>
      <div className="space-y-6">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">Decision Journal</h2>
          <p className="text-muted-foreground">Log your investment decisions and review outcomes.</p>
        </div>
      </div>
    </SidebarLayout>
  );
}
