import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatCurrency } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Calendar, Clock, DollarSign, AlertCircle } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";

type EventType = "PE Maturity" | "PI Exit" | "Lock-in Expiry";

interface ExitEvent {
  id: string;
  name: string;
  type: EventType;
  date: string;
  daysRemaining: number;
  amount: number;
  status: "overdue" | "urgent" | "upcoming" | "safe";
}

function getDaysRemaining(dateStr: string): number {
  const target = new Date(dateStr);
  const now = new Date();
  const diff = target.getTime() - now.getTime();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

function getStatus(days: number): ExitEvent["status"] {
  if (days < 0) return "overdue";
  if (days <= 30) return "urgent";
  if (days <= 180) return "upcoming";
  return "safe";
}

function getStatusColor(status: ExitEvent["status"]) {
  switch (status) {
    case "overdue": return "text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900";
    case "urgent": return "text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/20 border-red-200 dark:border-red-900";
    case "upcoming": return "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900";
    case "safe": return "text-emerald-700 dark:text-emerald-700 bg-emerald-50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900";
  }
}

function getBadgeVariant(status: ExitEvent["status"]): "destructive" | "default" | "secondary" | "outline" {
  if (status === "overdue" || status === "urgent") return "destructive";
  if (status === "upcoming") return "default";
  return "secondary";
}

function formatMonthYear(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export default function ExitCalendar() {
  const [filter, setFilter] = useState<string>("all");

  const { data: privateInvestments, isLoading: piLoading } = useQuery({
    queryKey: ["private-investments"],
    queryFn: api.getPrivateInvestments,
  });

  const { data: peFunds, isLoading: peLoading } = useQuery({
    queryKey: ["private-equity"],
    queryFn: api.getPrivateEquityFunds,
  });

  const isLoading = piLoading || peLoading;

  const events = useMemo(() => {
    const allEvents: ExitEvent[] = [];

    (peFunds || []).forEach((fund: any) => {
      if (fund.maturityDate) {
        const days = getDaysRemaining(fund.maturityDate);
        allEvents.push({
          id: `pe-maturity-${fund.id}`,
          name: fund.fundName,
          type: "PE Maturity",
          date: fund.maturityDate,
          daysRemaining: days,
          amount: fund.nav || fund.calledCapital || 0,
          status: getStatus(days),
        });
      }
    });

    (privateInvestments || []).forEach((pi: any) => {
      if (pi.exitDate) {
        const days = getDaysRemaining(pi.exitDate);
        allEvents.push({
          id: `pi-exit-${pi.id}`,
          name: pi.companyName,
          type: "PI Exit",
          date: pi.exitDate,
          daysRemaining: days,
          amount: pi.currentValuation || pi.amountInvested || 0,
          status: getStatus(days),
        });
      }
    });

    (peFunds || []).forEach((fund: any) => {
      if (fund.investmentDate && fund.maturityDate) {
        const lockInDate = fund.maturityDate;
        const days = getDaysRemaining(lockInDate);
        if (fund.status === "Active") {
          allEvents.push({
            id: `lockin-${fund.id}`,
            name: fund.fundName,
            type: "Lock-in Expiry",
            date: lockInDate,
            daysRemaining: days,
            amount: fund.calledCapital || 0,
            status: getStatus(days),
          });
        }
      }
    });

    const uniqueEvents = allEvents.reduce((acc: ExitEvent[], event) => {
      const key = `${event.name}-${event.date}-${event.type}`;
      if (!acc.find(e => `${e.name}-${e.date}-${e.type}` === key)) {
        acc.push(event);
      }
      return acc;
    }, []);

    return uniqueEvents.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  }, [privateInvestments, peFunds]);

  const filteredEvents = useMemo(() => {
    if (filter === "all") return events;
    return events.filter((e) => e.type === filter);
  }, [events, filter]);

  const groupedByMonth = useMemo(() => {
    const groups: Record<string, ExitEvent[]> = {};
    filteredEvents.forEach((event) => {
      const key = formatMonthYear(event.date);
      if (!groups[key]) groups[key] = [];
      groups[key].push(event);
    });
    return groups;
  }, [filteredEvents]);

  const now = new Date();
  const quarterEnd = new Date(now.getFullYear(), Math.ceil((now.getMonth() + 1) / 3) * 3, 0);
  const upcomingThisQuarter = events.filter((e) => {
    const d = new Date(e.date);
    return d >= now && d <= quarterEnd;
  });
  const overdueEvents = events.filter((e) => e.status === "overdue");
  const totalAmountAtStake = events.reduce((s, e) => s + e.amount, 0);

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-32 w-full rounded-lg" />)}
        </div>
        <Skeleton className="h-[400px] w-full rounded-lg" />
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-500" data-testid="page-exit-calendar">
      <div>
        <h2 className="text-3xl font-bold tracking-tight" data-testid="text-exit-calendar-title">Exit Calendar</h2>
        <p className="text-muted-foreground">Track lock-in periods, exit dates and fund maturities</p>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card data-testid="card-total-events">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Events</CardTitle>
            <Calendar className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-events">{events.length}</div>
            <p className="text-xs text-muted-foreground mt-1">Tracked exit events</p>
          </CardContent>
        </Card>

        <Card data-testid="card-upcoming-quarter">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">This Quarter</CardTitle>
            <Clock className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-upcoming-quarter">{upcomingThisQuarter.length}</div>
            <p className="text-xs text-muted-foreground mt-1">Upcoming this quarter</p>
          </CardContent>
        </Card>

        <Card data-testid="card-amount-at-stake" className="border-primary/20 bg-primary/5">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Amount at Stake</CardTitle>
            <DollarSign className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono" data-testid="text-amount-at-stake">{formatCurrency(totalAmountAtStake)}</div>
            <p className="text-xs text-muted-foreground mt-1">Total across all events</p>
          </CardContent>
        </Card>

        <Card data-testid="card-overdue" className={overdueEvents.length > 0 ? "border-red-500/20 bg-red-500/5" : ""}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Overdue</CardTitle>
            <AlertCircle className={`h-4 w-4 ${overdueEvents.length > 0 ? "text-red-500" : "text-muted-foreground"}`} />
          </CardHeader>
          <CardContent>
            <div className={`text-2xl font-bold ${overdueEvents.length > 0 ? "text-red-600 dark:text-red-400" : ""}`} data-testid="text-overdue-count">
              {overdueEvents.length}
            </div>
            <p className="text-xs text-muted-foreground mt-1">Past due date</p>
          </CardContent>
        </Card>
      </div>

      <Tabs value={filter} onValueChange={setFilter}>
        <TabsList data-testid="tabs-filter">
          <TabsTrigger value="all" data-testid="tab-all">All</TabsTrigger>
          <TabsTrigger value="PE Maturity" data-testid="tab-pe-maturity">PE Maturity</TabsTrigger>
          <TabsTrigger value="PI Exit" data-testid="tab-pi-exit">PI Exit</TabsTrigger>
          <TabsTrigger value="Lock-in Expiry" data-testid="tab-lockin">Lock-in Expiry</TabsTrigger>
        </TabsList>
      </Tabs>

      {filteredEvents.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <Calendar className="size-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-lg font-medium" data-testid="text-no-events">No exit events found</p>
            <p className="text-sm text-muted-foreground mt-1">
              Add exit dates to private investments or maturity dates to PE funds to see them here
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-8">
          {Object.entries(groupedByMonth).map(([monthYear, monthEvents]) => (
            <div key={monthYear}>
              <div className="flex items-center gap-3 mb-4">
                <div className="size-3 rounded-full bg-primary" />
                <h3 className="text-lg font-semibold" data-testid={`text-month-${monthYear.replace(/\s+/g, "-").toLowerCase()}`}>
                  {monthYear}
                </h3>
                <Badge variant="outline" className="text-xs">{monthEvents.length} events</Badge>
              </div>
              <div className="space-y-3 ml-1.5 pl-5 border-l-2 border-muted">
                {monthEvents.map((event) => (
                  <div
                    key={event.id}
                    className={`rounded-lg border p-4 transition-colors ${getStatusColor(event.status)}`}
                    data-testid={`event-${event.id}`}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-semibold" data-testid={`text-event-name-${event.id}`}>{event.name}</p>
                          <Badge variant={getBadgeVariant(event.status)} className="text-[10px]" data-testid={`badge-type-${event.id}`}>
                            {event.type}
                          </Badge>
                          {event.status === "overdue" && (
                            <Badge variant="destructive" className="text-[10px]" data-testid={`badge-overdue-${event.id}`}>
                              OVERDUE
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-4 mt-2 text-xs">
                          <span className="flex items-center gap-1">
                            <Calendar className="size-3" />
                            {formatDate(event.date)}
                          </span>
                          <span className="flex items-center gap-1">
                            <Clock className="size-3" />
                            {event.daysRemaining < 0
                              ? `${Math.abs(event.daysRemaining)} days overdue`
                              : `${event.daysRemaining} days remaining`}
                          </span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-bold font-mono" data-testid={`text-event-amount-${event.id}`}>
                          {formatCurrency(event.amount)}
                        </p>
                        <p className="text-[10px] mt-1">Amount at stake</p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}