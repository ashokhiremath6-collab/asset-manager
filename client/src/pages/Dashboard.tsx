import { useEffect, useState } from "react";
import { MockEquityProvider } from "@/lib/mock-providers";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Area, AreaChart, ResponsiveContainer, XAxis, YAxis, Tooltip } from "recharts";
import { ArrowUpRight, ArrowDownRight, TrendingUp, Newspaper, AlertCircle } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";

export default function Dashboard() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadData = async () => {
      const dashboardData = await MockEquityProvider.getDashboardData();
      setData(dashboardData);
      setLoading(false);
    };
    loadData();
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
        <Skeleton className="h-[400px] w-full" />
      </div>
    );
  }

  // Mock chart data
  const chartData = [
    { date: 'Jan', value: 10000000 },
    { date: 'Feb', value: 10500000 },
    { date: 'Mar', value: 10200000 },
    { date: 'Apr', value: 11000000 },
    { date: 'May', value: 11800000 },
    { date: 'Jun', value: 12500000 },
  ];

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">Dashboard</h2>
          <p className="text-muted-foreground">Overview of your equity portfolio and market intelligence.</p>
        </div>
        <div className="text-sm text-muted-foreground bg-muted/50 px-3 py-1 rounded-full border border-border">
          As of today, {new Date().toLocaleDateString()}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="glass shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Portfolio Value</CardTitle>
            <span className="text-xs text-muted-foreground font-mono">INR</span>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono tracking-tight">₹{data.totalValue.toLocaleString()}</div>
            <p className="text-xs text-muted-foreground mt-1">
              +20.1% from invested value
            </p>
          </CardContent>
        </Card>
        
        <Card className="glass shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Daily Change</CardTitle>
            {data.dailyChangePct >= 0 ? 
              <TrendingUp className="h-4 w-4 text-emerald-500" /> : 
              <TrendingUp className="h-4 w-4 text-red-500" />
            }
          </CardHeader>
          <CardContent>
            <div className={`text-2xl font-bold font-mono tracking-tight ${data.dailyChangePct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600'}`}>
              {data.dailyChangePct >= 0 ? '+' : ''}₹{data.dailyChange.toLocaleString()}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {data.dailyChangePct}% today
            </p>
          </CardContent>
        </Card>

        <Card className="glass shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Pending Reviews</CardTitle>
            <AlertCircle className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">3</div>
            <p className="text-xs text-muted-foreground mt-1">
              Actions required in Decision Journal
            </p>
          </CardContent>
        </Card>
        
        <Card className="glass shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Cash Balance</CardTitle>
            <span className="text-xs text-muted-foreground font-mono">INR</span>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono tracking-tight">₹450,000</div>
            <p className="text-xs text-muted-foreground mt-1">
              Available for deployment
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Content Grid */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-7">
        
        {/* Chart Section */}
        <Card className="col-span-4 border-none shadow-none bg-transparent">
          <CardHeader className="pl-0">
            <CardTitle>Portfolio Performance</CardTitle>
            <CardDescription>YTD Growth vs Benchmark</CardDescription>
          </CardHeader>
          <CardContent className="pl-0">
            <div className="h-[300px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <defs>
                    <linearGradient id="colorValue" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.3}/>
                      <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <XAxis 
                    dataKey="date" 
                    stroke="#888888" 
                    fontSize={12} 
                    tickLine={false} 
                    axisLine={false} 
                  />
                  <YAxis 
                    stroke="#888888" 
                    fontSize={12} 
                    tickLine={false} 
                    axisLine={false} 
                    tickFormatter={(value) => `₹${value / 100000}L`} 
                  />
                  <Tooltip 
                    contentStyle={{ 
                      backgroundColor: 'hsl(var(--popover))', 
                      borderColor: 'hsl(var(--border))',
                      borderRadius: 'var(--radius)'
                    }}
                    formatter={(value: number) => [`₹${value.toLocaleString()}`, 'Value']}
                  />
                  <Area 
                    type="monotone" 
                    dataKey="value" 
                    stroke="hsl(var(--primary))" 
                    fillOpacity={1} 
                    fill="url(#colorValue)" 
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        {/* Top Movers & News */}
        <div className="col-span-3 space-y-4">
          <Card className="glass">
            <CardHeader>
              <CardTitle className="text-base">Top Movers (Today)</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {data.topGainers.map((gainer: any, i: number) => (
                  <div key={i} className="flex items-center justify-between border-b border-border last:border-0 pb-3 last:pb-0">
                    <div className="flex items-center gap-3">
                      <div className="size-8 rounded-full bg-muted flex items-center justify-center text-xs font-bold text-muted-foreground">
                        {gainer.name.substring(0, 2).toUpperCase()}
                      </div>
                      <div className="space-y-0.5">
                        <p className="text-sm font-medium leading-none">{gainer.name}</p>
                        <p className="text-xs text-muted-foreground">NSE</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-mono text-sm font-medium">
                      +{gainer.change}% <ArrowUpRight className="size-3" />
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="glass">
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Newspaper className="size-4 text-muted-foreground" />
                Latest Intelligence
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {data.recentNews.map((news: any, i: number) => (
                  <div key={i} className="group cursor-pointer">
                    <p className="text-sm font-medium leading-tight group-hover:text-primary transition-colors">
                      {news.title}
                    </p>
                    <div className="flex items-center gap-2 mt-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{news.source}</span>
                      <span className="text-[10px] text-muted-foreground">• {news.time}</span>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
