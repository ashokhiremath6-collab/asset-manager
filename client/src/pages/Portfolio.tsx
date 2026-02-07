import { SidebarLayout } from "@/components/layout/SidebarLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Upload } from "lucide-react";

export default function Portfolio() {
  return (
    <SidebarLayout>
      <div className="space-y-6">
        <div className="flex justify-between items-center">
          <div>
            <h2 className="text-3xl font-bold tracking-tight">Portfolio Snapshots</h2>
            <p className="text-muted-foreground">Manage your equity holdings and import new register snapshots.</p>
          </div>
          <Button>
            <Upload className="mr-2 h-4 w-4" /> Import New Snapshot
          </Button>
        </div>
        
        <Card className="glass">
          <CardHeader>
            <CardTitle>Recent Snapshots</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-center py-10 text-muted-foreground">
              No snapshots found. Import your first Excel file to get started.
            </div>
          </CardContent>
        </Card>
      </div>
    </SidebarLayout>
  );
}
