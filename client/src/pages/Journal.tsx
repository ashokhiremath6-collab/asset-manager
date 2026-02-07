import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Plus, BookOpen, Calendar, AlertCircle } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

const DECISION_TYPES = ["Watch", "Initiate", "Add", "Trim", "Exit", "Hold-Review"];
const DECISION_COLORS: Record<string, string> = {
  Watch: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200",
  Initiate: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200",
  Add: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200",
  Trim: "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200",
  Exit: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200",
  "Hold-Review": "bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200",
};

export default function Journal() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [filterType, setFilterType] = useState("all");

  // Form state
  const [companyName, setCompanyName] = useState("");
  const [decisionType, setDecisionType] = useState("Watch");
  const [rationale, setRationale] = useState("");
  const [confidence, setConfidence] = useState("3");
  const [sizing, setSizing] = useState("Medium");
  const [whatWrong, setWhatWrong] = useState("");
  const [reviewDate, setReviewDate] = useState("");

  // Outcome update
  const [editingDecisionId, setEditingDecisionId] = useState<string | null>(null);
  const [outcomeNotes, setOutcomeNotes] = useState("");

  const { data: decisions, isLoading } = useQuery({
    queryKey: ["decisions"],
    queryFn: api.getDecisions,
  });

  const createMut = useMutation({
    mutationFn: (data: any) => api.createDecision(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["decisions"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      setShowAdd(false);
      resetForm();
      toast({ title: "Decision recorded" });
    },
  });

  const updateMut = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) => api.updateDecision(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["decisions"] });
      setEditingDecisionId(null);
      setOutcomeNotes("");
      toast({ title: "Outcome updated" });
    },
  });

  const resetForm = () => {
    setCompanyName(""); setDecisionType("Watch"); setRationale(""); setConfidence("3"); setSizing("Medium"); setWhatWrong(""); setReviewDate("");
  };

  const filtered = (decisions || []).filter((d: any) => filterType === "all" || d.decisionType === filterType);
  const pendingReviews = (decisions || []).filter((d: any) => d.reviewDate && new Date(d.reviewDate) <= new Date() && !d.outcomeNotes);

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-3xl font-bold tracking-tight" data-testid="text-journal-title">Decision Journal</h2>
          <p className="text-muted-foreground">Log investment decisions and review outcomes over time.</p>
        </div>
        <Button onClick={() => setShowAdd(true)} data-testid="button-new-journal-entry">
          <Plus className="mr-2 h-4 w-4" /> New Entry
        </Button>
      </div>

      {/* Pending Reviews Alert */}
      {pendingReviews.length > 0 && (
        <Card className="border-amber-500/30 bg-amber-50/50 dark:bg-amber-950/20">
          <CardContent className="pt-4">
            <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
              <AlertCircle className="size-4" />
              <span className="text-sm font-medium">{pendingReviews.length} decision(s) due for review</span>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <Button variant={filterType === "all" ? "default" : "outline"} size="sm" onClick={() => setFilterType("all")} data-testid="button-filter-all">All</Button>
        {DECISION_TYPES.map(t => (
          <Button key={t} variant={filterType === t ? "default" : "outline"} size="sm" onClick={() => setFilterType(t)} data-testid={`button-filter-${t.toLowerCase()}`}>
            {t}
          </Button>
        ))}
      </div>

      {/* Decision Cards */}
      <div className="space-y-4">
        {filtered.map((d: any) => {
          const isOverdue = d.reviewDate && new Date(d.reviewDate) <= new Date() && !d.outcomeNotes;
          return (
            <Card key={d.id} className={isOverdue ? "border-amber-500/50" : ""} data-testid={`card-decision-${d.id}`}>
              <CardContent className="pt-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 space-y-3">
                    <div className="flex items-center gap-3">
                      <span className={`px-2.5 py-0.5 rounded-md text-xs font-semibold ${DECISION_COLORS[d.decisionType] || "bg-muted"}`}>
                        {d.decisionType}
                      </span>
                      <span className="text-sm font-medium">{d.companyName || "Unknown Company"}</span>
                      <span className="text-xs text-muted-foreground">{new Date(d.createdAt).toLocaleDateString()}</span>
                    </div>
                    <p className="text-sm">{d.rationale}</p>
                    <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                      <span>Confidence: <span className="font-mono font-medium">{d.confidence}/5</span></span>
                      {d.sizing && <span>Sizing: <span className="font-medium">{d.sizing}</span></span>}
                      {d.reviewDate && (
                        <span className="flex items-center gap-1">
                          <Calendar className="size-3" />
                          Review: {d.reviewDate}
                        </span>
                      )}
                    </div>
                    {d.whatWouldMakeMeWrong && (
                      <p className="text-xs text-muted-foreground italic border-l-2 border-muted pl-3">
                        What could go wrong: {d.whatWouldMakeMeWrong}
                      </p>
                    )}
                    {d.outcomeNotes && (
                      <div className="p-3 bg-muted/50 rounded-lg">
                        <p className="text-xs font-medium mb-1">Outcome Notes:</p>
                        <p className="text-sm">{d.outcomeNotes}</p>
                      </div>
                    )}
                    {editingDecisionId === d.id && (
                      <div className="flex gap-2 mt-2">
                        <Textarea value={outcomeNotes} onChange={(e) => setOutcomeNotes(e.target.value)} placeholder="What happened? Was I right or wrong?" rows={2} className="flex-1" data-testid="textarea-outcome" />
                        <Button size="sm" onClick={() => updateMut.mutate({ id: d.id, data: { outcomeNotes } })} data-testid="button-save-outcome">Save</Button>
                      </div>
                    )}
                  </div>
                  {!d.outcomeNotes && editingDecisionId !== d.id && (
                    <Button variant="outline" size="sm" onClick={() => { setEditingDecisionId(d.id); setOutcomeNotes(""); }} data-testid={`button-add-outcome-${d.id}`}>
                      Add Outcome
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
        {filtered.length === 0 && (
          <Card>
            <CardContent className="py-12 text-center text-muted-foreground">
              <BookOpen className="mx-auto size-12 text-muted-foreground/50 mb-4" />
              <p>No decisions recorded yet. Start by adding your first decision entry.</p>
            </CardContent>
          </Card>
        )}
      </div>

      {/* New Entry Dialog */}
      <Dialog open={showAdd} onOpenChange={setShowAdd}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New Decision Entry</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Input placeholder="Company name" value={companyName} onChange={(e) => setCompanyName(e.target.value)} data-testid="input-journal-company" />
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-sm font-medium mb-1.5 block">Type</label>
                <Select value={decisionType} onValueChange={setDecisionType}>
                  <SelectTrigger data-testid="select-journal-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {DECISION_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium mb-1.5 block">Confidence</label>
                <Select value={confidence} onValueChange={setConfidence}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{["1","2","3","4","5"].map(n => <SelectItem key={n} value={n}>{n}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Rationale</label>
              <Textarea value={rationale} onChange={(e) => setRationale(e.target.value)} placeholder="Why this decision now?" rows={3} data-testid="textarea-journal-rationale" />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">What would make me wrong?</label>
              <Textarea value={whatWrong} onChange={(e) => setWhatWrong(e.target.value)} placeholder="Pre-mortem thinking..." rows={2} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-sm font-medium mb-1.5 block">Sizing</label>
                <Select value={sizing} onValueChange={setSizing}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Small">Small</SelectItem>
                    <SelectItem value="Medium">Medium</SelectItem>
                    <SelectItem value="Large">Large</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium mb-1.5 block">Review Date</label>
                <Input type="date" value={reviewDate} onChange={(e) => setReviewDate(e.target.value)} data-testid="input-review-date" />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAdd(false)}>Cancel</Button>
            <Button onClick={() => createMut.mutate({
              companyName,
              decisionType,
              rationale,
              confidence: parseInt(confidence),
              sizing,
              whatWouldMakeMeWrong: whatWrong || null,
              reviewDate: reviewDate || null,
            })} disabled={!rationale.trim() || !companyName.trim()} data-testid="button-save-journal-entry">
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
