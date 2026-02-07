import { SidebarLayout } from "@/components/layout/SidebarLayout";

export default function Settings() {
  return (
    <SidebarLayout>
      <div className="space-y-6">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">Settings</h2>
          <p className="text-muted-foreground">Manage preferences and entity aliases.</p>
        </div>
      </div>
    </SidebarLayout>
  );
}
