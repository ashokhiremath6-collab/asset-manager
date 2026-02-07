import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Search, Plus, Building2, TrendingUp, Newspaper, FileText, Target, BookOpen, ArrowLeft } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

export default function Research() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedCompany, setSelectedCompany] = useState<any>(null);
  const [showManualAdd, setShowManualAdd] = useState(false);
  const [manualName, setManualName] = useState("");
  const [manualTicker, setManualTicker] = useState("");

  const { data: companies } = useQuery({
    queryKey: ["companies"],
    queryFn: api.getCompanies,
  });

  const handleSearch = async () => {
    if (!searchQuery.trim()) return;
    setSearching(true);
    try {
      const results = await api.searchSecurities(searchQuery);
      setSearchResults(results);
    } catch (err) {
      toast({ title: "Search failed", variant: "destructive" });
    } finally {
      setSearching(false);
    }
  };

  const handleSelectResult = async (result: any) => {
    try {
      const existing = (companies || []).find(
        (c: any) => c.ticker === result.ticker && c.exchange === result.exchange
      );
      if (existing) {
        setSelectedCompany(existing);
      } else {
        const created = await api.createCompany({
          name: result.name,
          ticker: result.ticker,
          exchange: result.exchange,
          market: result.market,
          currency: result.currency,
        });
        queryClient.invalidateQueries({ queryKey: ["companies"] });
        setSelectedCompany(created);
      }
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    }
  };

  const handleManualAdd = async () => {
    if (!manualName.trim()) return;
    try {
      const created = await api.createCompany({
        name: manualName,
        ticker: manualTicker || null,
      });
      queryClient.invalidateQueries({ queryKey: ["companies"] });
      setSelectedCompany(created);
      setShowManualAdd(false);
      setManualName("");
      setManualTicker("");
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    }
  };

  if (selectedCompany) {
    return <CompanyDossier company={selectedCompany} onBack={() => setSelectedCompany(null)} />;
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div>
        <h2 className="text-3xl font-bold tracking-tight" data-testid="text-research-title">Research</h2>
        <p className="text-muted-foreground">Search for companies and build your investment thesis.</p>
      </div>

      <div className="flex gap-3 max-w-2xl">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search company name or ticker..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSearch()}
            className="pl-10"
            data-testid="input-search-company"
          />
        </div>
        <Button onClick={handleSearch} disabled={searching} data-testid="button-search">
          {searching ? "Searching..." : "Search"}
        </Button>
        <Button variant="outline" onClick={() => setShowManualAdd(true)} data-testid="button-manual-add">
          <Plus className="mr-1 h-4 w-4" /> Manual
        </Button>
      </div>

      <Badge variant="outline" className="text-xs font-mono">Demo Data — Connect API keys for live search</Badge>

      {/* Search Results */}
      {searchResults.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Search Results</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {searchResults.map((r: any, i: number) => (
                <button
                  key={i}
                  onClick={() => handleSelectResult(r)}
                  className="w-full flex items-center justify-between p-3 rounded-lg hover:bg-muted/50 transition-colors text-left border border-border"
                  data-testid={`button-result-${i}`}
                >
                  <div className="flex items-center gap-3">
                    <Building2 className="size-5 text-muted-foreground" />
                    <div>
                      <p className="font-medium text-sm">{r.name}</p>
                      <p className="text-xs text-muted-foreground">{r.exchange} • {r.market}</p>
                    </div>
                  </div>
                  <Badge variant="outline" className="font-mono text-xs">{r.ticker}</Badge>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Existing Companies */}
      {(companies || []).length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Your Companies</CardTitle>
            <CardDescription>Companies you've researched</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(companies || []).map((c: any) => (
                <button
                  key={c.id}
                  onClick={() => setSelectedCompany(c)}
                  className="p-3 rounded-lg border border-border hover:bg-muted/50 transition-colors text-left"
                  data-testid={`button-company-${c.id}`}
                >
                  <p className="font-medium text-sm">{c.name}</p>
                  <div className="flex items-center gap-2 mt-1">
                    {c.ticker && <Badge variant="outline" className="text-xs font-mono">{c.ticker}</Badge>}
                    {c.sector && <span className="text-xs text-muted-foreground">{c.sector}</span>}
                  </div>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Manual Add Dialog */}
      <Dialog open={showManualAdd} onOpenChange={setShowManualAdd}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Company Manually</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Input placeholder="Company name" value={manualName} onChange={(e) => setManualName(e.target.value)} data-testid="input-manual-name" />
            <Input placeholder="Ticker (optional)" value={manualTicker} onChange={(e) => setManualTicker(e.target.value)} data-testid="input-manual-ticker" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowManualAdd(false)}>Cancel</Button>
            <Button onClick={handleManualAdd} data-testid="button-save-manual">Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── Company Dossier ──────────────────────────────────────
function CompanyDossier({ company, onBack }: { company: any; onBack: () => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: notes } = useQuery({
    queryKey: ["notes", company.id],
    queryFn: () => api.getCompanyNotes(company.id),
  });

  const { data: catalysts } = useQuery({
    queryKey: ["catalysts", company.id],
    queryFn: () => api.getCompanyCatalysts(company.id),
  });

  const { data: triggers } = useQuery({
    queryKey: ["triggers", company.id],
    queryFn: () => api.getCompanyTriggers(company.id),
  });

  const { data: decisions } = useQuery({
    queryKey: ["company-decisions", company.id],
    queryFn: () => api.getCompanyDecisions(company.id),
  });

  // Thesis state
  const [thesis, setThesis] = useState(notes?.thesis || "");
  const [bullCase, setBullCase] = useState(notes?.bullCase || "");
  const [bearCase, setBearCase] = useState(notes?.bearCase || "");

  const saveNotesMut = useMutation({
    mutationFn: (data: any) => api.upsertCompanyNotes(company.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notes", company.id] });
      toast({ title: "Notes saved" });
    },
  });

  // Catalyst form
  const [newCatalyst, setNewCatalyst] = useState("");
  const addCatalystMut = useMutation({
    mutationFn: (data: any) => api.createCatalyst(company.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["catalysts", company.id] });
      setNewCatalyst("");
    },
  });

  // Trigger form
  const [newTrigger, setNewTrigger] = useState("");
  const [newTriggerType, setNewTriggerType] = useState("Review");
  const addTriggerMut = useMutation({
    mutationFn: (data: any) => api.createTrigger(company.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["triggers", company.id] });
      setNewTrigger("");
    },
  });

  // Decision form
  const [showDecisionForm, setShowDecisionForm] = useState(false);
  const [decisionType, setDecisionType] = useState("Watch");
  const [decisionRationale, setDecisionRationale] = useState("");
  const [decisionConfidence, setDecisionConfidence] = useState("3");
  const [decisionSizing, setDecisionSizing] = useState("Medium");
  const [decisionWrong, setDecisionWrong] = useState("");

  const addDecisionMut = useMutation({
    mutationFn: (data: any) => api.createDecision(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["company-decisions", company.id] });
      queryClient.invalidateQueries({ queryKey: ["decisions"] });
      setShowDecisionForm(false);
      setDecisionRationale("");
    },
  });

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="sm" onClick={onBack} data-testid="button-back">
          <ArrowLeft className="mr-1 h-4 w-4" /> Back
        </Button>
        <div className="flex-1">
          <h2 className="text-2xl font-bold tracking-tight">{company.name}</h2>
          <div className="flex items-center gap-2 mt-1">
            {company.ticker && <Badge variant="outline" className="font-mono text-xs">{company.ticker}</Badge>}
            {company.exchange && <span className="text-xs text-muted-foreground">{company.exchange}</span>}
            {company.sector && <Badge variant="secondary" className="text-xs">{company.sector}</Badge>}
          </div>
        </div>
        <Button size="sm" onClick={() => setShowDecisionForm(true)} data-testid="button-new-decision">
          <Plus className="mr-1 h-4 w-4" /> Decision Entry
        </Button>
      </div>

      <Tabs defaultValue="overview" className="w-full">
        <TabsList className="grid w-full grid-cols-5">
          <TabsTrigger value="overview"><Building2 className="size-3.5 mr-1.5" />Overview</TabsTrigger>
          <TabsTrigger value="thesis"><FileText className="size-3.5 mr-1.5" />Thesis</TabsTrigger>
          <TabsTrigger value="catalysts"><Target className="size-3.5 mr-1.5" />Catalysts</TabsTrigger>
          <TabsTrigger value="triggers"><TrendingUp className="size-3.5 mr-1.5" />Triggers</TabsTrigger>
          <TabsTrigger value="journal"><BookOpen className="size-3.5 mr-1.5" />Journal</TabsTrigger>
        </TabsList>

        {/* Overview Tab */}
        <TabsContent value="overview" className="mt-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Company Information</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between"><span className="text-sm text-muted-foreground">Name</span><span className="text-sm font-medium">{company.name}</span></div>
                <div className="flex justify-between"><span className="text-sm text-muted-foreground">Ticker</span><span className="text-sm font-mono">{company.ticker || "—"}</span></div>
                <div className="flex justify-between"><span className="text-sm text-muted-foreground">Exchange</span><span className="text-sm">{company.exchange || "—"}</span></div>
                <div className="flex justify-between"><span className="text-sm text-muted-foreground">Market</span><span className="text-sm">{company.market || "—"}</span></div>
                <div className="flex justify-between"><span className="text-sm text-muted-foreground">Sector</span><span className="text-sm">{company.sector || "—"}</span></div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Metrics</CardTitle>
                <CardDescription>Connect API keys to get live fundamentals</CardDescription>
              </CardHeader>
              <CardContent>
                <Badge variant="outline" className="text-xs font-mono">Demo Data</Badge>
                <p className="text-sm text-muted-foreground mt-4">Fundamental data will appear here when market data providers are connected.</p>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Thesis Tab */}
        <TabsContent value="thesis" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Investment Thesis & Risks</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <label className="text-sm font-medium mb-1.5 block">Main Thesis</label>
                <Textarea value={thesis} onChange={(e) => setThesis(e.target.value)} placeholder="Why this company? What's the core insight?" rows={3} data-testid="textarea-thesis" />
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className="text-sm font-medium mb-1.5 block text-emerald-600">Bull Case</label>
                  <Textarea value={bullCase} onChange={(e) => setBullCase(e.target.value)} placeholder="Best case scenario..." rows={3} data-testid="textarea-bull-case" />
                </div>
                <div>
                  <label className="text-sm font-medium mb-1.5 block text-red-600">Bear Case</label>
                  <Textarea value={bearCase} onChange={(e) => setBearCase(e.target.value)} placeholder="What could go wrong..." rows={3} data-testid="textarea-bear-case" />
                </div>
              </div>
              <Button onClick={() => saveNotesMut.mutate({ thesis, bullCase, bearCase })} disabled={saveNotesMut.isPending} data-testid="button-save-thesis">
                Save Notes
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Catalysts Tab */}
        <TabsContent value="catalysts" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Catalysts</CardTitle>
              <CardDescription>Events or milestones that could impact the stock</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2">
                <Input value={newCatalyst} onChange={(e) => setNewCatalyst(e.target.value)} placeholder="Describe catalyst..." className="flex-1" data-testid="input-new-catalyst" />
                <Button size="sm" onClick={() => addCatalystMut.mutate({ description: newCatalyst, status: "Pending" })} disabled={!newCatalyst.trim()} data-testid="button-add-catalyst">
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              <div className="space-y-2">
                {(catalysts || []).map((c: any) => (
                  <div key={c.id} className="flex items-center justify-between p-3 rounded-lg border border-border">
                    <div>
                      <p className="text-sm font-medium">{c.description}</p>
                      {c.date && <p className="text-xs text-muted-foreground mt-0.5">{c.date}</p>}
                    </div>
                    <Badge variant={c.status === "Occurred" ? "default" : "outline"} className="text-xs">{c.status}</Badge>
                  </div>
                ))}
                {(catalysts || []).length === 0 && <p className="text-sm text-muted-foreground text-center py-4">No catalysts added yet.</p>}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Triggers Tab */}
        <TabsContent value="triggers" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Triggers</CardTitle>
              <CardDescription>Conditions that would make you act</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2">
                <Input value={newTrigger} onChange={(e) => setNewTrigger(e.target.value)} placeholder="If this happens, I would..." className="flex-1" data-testid="input-new-trigger" />
                <Select value={newTriggerType} onValueChange={setNewTriggerType}>
                  <SelectTrigger className="w-[120px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Add">Add</SelectItem>
                    <SelectItem value="Trim">Trim</SelectItem>
                    <SelectItem value="Exit">Exit</SelectItem>
                    <SelectItem value="Review">Review</SelectItem>
                  </SelectContent>
                </Select>
                <Button size="sm" onClick={() => addTriggerMut.mutate({ conditionText: newTrigger, triggerType: newTriggerType })} disabled={!newTrigger.trim()} data-testid="button-add-trigger">
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              <div className="space-y-2">
                {(triggers || []).map((t: any) => (
                  <div key={t.id} className="flex items-center justify-between p-3 rounded-lg border border-border">
                    <p className="text-sm">{t.conditionText}</p>
                    <Badge variant="outline" className="text-xs">{t.triggerType}</Badge>
                  </div>
                ))}
                {(triggers || []).length === 0 && <p className="text-sm text-muted-foreground text-center py-4">No triggers added yet.</p>}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Journal Tab */}
        <TabsContent value="journal" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Decision Timeline</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {(decisions || []).map((d: any) => (
                  <div key={d.id} className="p-4 rounded-lg border border-border space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Badge>{d.decisionType}</Badge>
                        <span className="text-xs text-muted-foreground">{new Date(d.createdAt).toLocaleDateString()}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        {[1,2,3,4,5].map(n => (
                          <div key={n} className={`size-2 rounded-full ${n <= d.confidence ? "bg-primary" : "bg-muted"}`} />
                        ))}
                      </div>
                    </div>
                    <p className="text-sm">{d.rationale}</p>
                    {d.whatWouldMakeMeWrong && (
                      <p className="text-xs text-muted-foreground italic">What could go wrong: {d.whatWouldMakeMeWrong}</p>
                    )}
                  </div>
                ))}
                {(decisions || []).length === 0 && <p className="text-sm text-muted-foreground text-center py-4">No decisions recorded yet.</p>}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Decision Entry Dialog */}
      <Dialog open={showDecisionForm} onOpenChange={setShowDecisionForm}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New Decision Entry — {company.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-sm font-medium mb-1.5 block">Decision Type</label>
                <Select value={decisionType} onValueChange={setDecisionType}>
                  <SelectTrigger data-testid="select-decision-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["Watch", "Initiate", "Add", "Trim", "Exit", "Hold-Review"].map(t => (
                      <SelectItem key={t} value={t}>{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium mb-1.5 block">Confidence (1-5)</label>
                <Select value={decisionConfidence} onValueChange={setDecisionConfidence}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["1","2","3","4","5"].map(n => (
                      <SelectItem key={n} value={n}>{n}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Rationale</label>
              <Textarea value={decisionRationale} onChange={(e) => setDecisionRationale(e.target.value)} placeholder="Why this decision now?" rows={3} data-testid="textarea-decision-rationale" />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">What would make me wrong?</label>
              <Textarea value={decisionWrong} onChange={(e) => setDecisionWrong(e.target.value)} placeholder="Pre-mortem: if this fails, it's because..." rows={2} data-testid="textarea-decision-wrong" />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Sizing</label>
              <Select value={decisionSizing} onValueChange={setDecisionSizing}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Small">Small</SelectItem>
                  <SelectItem value="Medium">Medium</SelectItem>
                  <SelectItem value="Large">Large</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDecisionForm(false)}>Cancel</Button>
            <Button onClick={() => addDecisionMut.mutate({
              companyId: company.id,
              companyName: company.name,
              decisionType,
              rationale: decisionRationale,
              confidence: parseInt(decisionConfidence),
              sizing: decisionSizing,
              whatWouldMakeMeWrong: decisionWrong || null,
            })} disabled={!decisionRationale.trim()} data-testid="button-save-decision">
              Save Decision
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
