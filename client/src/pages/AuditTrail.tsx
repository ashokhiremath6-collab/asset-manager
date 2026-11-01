import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { History, Filter, Search, Calendar, Activity, Clock } from "lucide-react";
import { FinancialAuditHistory } from "@/components/FinancialAuditHistory";

function formatRelativeTime(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHr = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr / 24);

  if (diffSec < 60) return "just now";
  if (diffMin < 60) return `${diffMin} minute${diffMin !== 1 ? "s" : ""} ago`;
  if (diffHr < 24) return `${diffHr} hour${diffHr !== 1 ? "s" : ""} ago`;
  if (diffDay === 1) return "yesterday";
  if (diffDay < 7) return `${diffDay} days ago`;
  if (diffDay < 30) return `${Math.floor(diffDay / 7)} week${Math.floor(diffDay / 7) !== 1 ? "s" : ""} ago`;
  return date.toLocaleDateString();
}

function getActionBadgeVariant(action: string): string {
  switch (action?.toLowerCase()) {
    case "created": return "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-700";
    case "updated": return "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400";
    case "deleted": return "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400";
    default: return "bg-gray-100 text-gray-700 dark:bg-gray-900/30 dark:text-gray-400";
  }
}

export default function AuditTrail() {
  const [searchText, setSearchText] = useState("");
  const [entityTypeFilter, setEntityTypeFilter] = useState("all");
  const [actionFilter, setActionFilter] = useState("all");

  const { data: events = [], isLoading } = useQuery({
    queryKey: ["audit-events"],
    queryFn: () => api.getAuditEvents(),
  });

  const entityTypes = useMemo(() => {
    const types = new Set<string>();
    events.forEach((e: any) => { if (e.entityType) types.add(e.entityType); });
    return Array.from(types).sort();
  }, [events]);

  const actions = useMemo(() => {
    const acts = new Set<string>();
    events.forEach((e: any) => { if (e.action) acts.add(e.action); });
    return Array.from(acts).sort();
  }, [events]);

  const filtered = useMemo(() => {
    return events.filter((e: any) => {
      if (entityTypeFilter !== "all" && e.entityType !== entityTypeFilter) return false;
      if (actionFilter !== "all" && e.action !== actionFilter) return false;
      if (searchText && !(e.details || "").toLowerCase().includes(searchText.toLowerCase())) return false;
      return true;
    });
  }, [events, entityTypeFilter, actionFilter, searchText]);

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekStart = new Date(todayStart);
  weekStart.setDate(weekStart.getDate() - weekStart.getDay());

  const eventsToday = events.filter((e: any) => new Date(e.createdAt) >= todayStart).length;
  const eventsThisWeek = events.filter((e: any) => new Date(e.createdAt) >= weekStart).length;

  return (
    <div className="space-y-6 animate-in fade-in duration-500" data-testid="page-audit-trail">
      <div>
        <h2 className="text-3xl font-bold tracking-tight" data-testid="text-audit-title">Audit Trail</h2>
        <p className="text-muted-foreground">Review recorded changes and activity without interrupting data entry.</p>
      </div>
      <FinancialAuditHistory />

      <div className="grid gap-4 md:grid-cols-3">
        <Card data-testid="card-total-events">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Events</CardTitle>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-events">{events.length}</div>
          </CardContent>
        </Card>
        <Card data-testid="card-events-today">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Events Today</CardTitle>
            <Calendar className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-events-today">{eventsToday}</div>
          </CardContent>
        </Card>
        <Card data-testid="card-events-week">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Events This Week</CardTitle>
            <Clock className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-events-week">{eventsThisWeek}</div>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col md:flex-row gap-4 items-start md:items-center">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search events..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            className="pl-9"
            data-testid="input-search"
          />
        </div>
        <div className="flex gap-2 items-center">
          <Filter className="h-4 w-4 text-muted-foreground" />
          <Select value={entityTypeFilter} onValueChange={setEntityTypeFilter}>
            <SelectTrigger className="w-[160px]" data-testid="select-entity-type">
              <SelectValue placeholder="Entity Type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Types</SelectItem>
              {entityTypes.map((t) => (
                <SelectItem key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={actionFilter} onValueChange={setActionFilter}>
            <SelectTrigger className="w-[140px]" data-testid="select-action">
              <SelectValue placeholder="Action" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Actions</SelectItem>
              {actions.map((a) => (
                <SelectItem key={a} value={a}>{a.charAt(0).toUpperCase() + a.slice(1)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <Card>
        <CardContent className="p-0 overflow-auto max-h-[calc(100vh-280px)]">
          <Table data-testid="table-audit-events">
            <TableHeader>
              <TableRow>
                <TableHead>Timestamp</TableHead>
                <TableHead>Entity Type</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center py-8 text-muted-foreground">
                    Loading audit events...
                  </TableCell>
                </TableRow>
              ) : filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center py-8">
                    <div className="flex flex-col items-center gap-2">
                      <History className="h-8 w-8 text-muted-foreground" />
                      <p className="text-muted-foreground">No audit events found</p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((event: any) => (
                  <TableRow key={event.id} data-testid={`row-event-${event.id}`}>
                    <TableCell className="whitespace-nowrap">
                      <div className="text-sm" data-testid={`text-timestamp-${event.id}`}>
                        {formatRelativeTime(event.createdAt)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {new Date(event.createdAt).toLocaleString()}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="capitalize" data-testid={`badge-entity-${event.id}`}>
                        {event.entityType}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${getActionBadgeVariant(event.action)}`}
                        data-testid={`badge-action-${event.id}`}
                      >
                        {event.action?.charAt(0).toUpperCase() + event.action?.slice(1)}
                      </span>
                    </TableCell>
                    <TableCell className="max-w-md truncate" data-testid={`text-details-${event.id}`}>
                      {event.details}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
