import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Download, FileText, FolderOpen, Pencil, Plus, Trash2, Upload, UserRound } from "lucide-react";
import type { RealEstateDocument, RealEstateProperty, RealEstateSeller } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { formatAssetDate } from "@shared/asset-date";

const categories = [
  ["PURCHASE_DEED", "Purchase Deed"],
  ["TITLE_PAPERS", "Title Papers"],
  ["SALE_DEED", "Sale Deed"],
  ["OTHER", "Other"],
] as const;

type VaultDocument = Omit<RealEstateDocument, "fileData">;
type VaultData = { sellers: RealEstateSeller[]; documents: VaultDocument[] };

async function apiError(response: Response, fallback: string) {
  if (response.ok) return response;
  const data = await response.json().catch(() => null);
  throw new Error(data?.message || fallback);
}

export function PropertyDocumentVault({ property }: { property: RealEstateProperty }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ["/api/real-estate", property.id, "vault"];
  const { data = { sellers: [], documents: [] }, isLoading } = useQuery<VaultData>({
    queryKey,
    enabled: open,
    queryFn: async () => apiError(await fetch(`/api/real-estate/${property.id}/vault`), "Could not load the vault").then((r) => r.json()),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-8" data-testid={`button-property-documents-${property.id}`}>
          <FolderOpen className="h-3.5 w-3.5 mr-1.5" />
          Documents
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Property Document Vault</DialogTitle>
          <DialogDescription>
            {property.propertyName} · {data.documents.length} document{data.documents.length === 1 ? "" : "s"}
          </DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <div className="py-12 text-center text-sm text-muted-foreground">Loading document vault…</div>
        ) : (
          <div className="grid lg:grid-cols-[320px_1fr] gap-5">
            <SellerPanel
              propertyId={property.id}
              sellers={data.sellers}
              documentCounts={new Map(data.sellers.map((seller) => [
                seller.id,
                data.documents.filter((document) => document.sellerId === seller.id).length,
              ]))}
              onChanged={refresh}
              toast={toast}
            />
            <DocumentPanel
              propertyId={property.id}
              sellers={data.sellers}
              documents={data.documents}
              onChanged={refresh}
              toast={toast}
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SellerPanel({
  propertyId, sellers, documentCounts, onChanged, toast,
}: {
  propertyId: string;
  sellers: RealEstateSeller[];
  documentCounts: Map<string, number>;
  onChanged: () => void;
  toast: ReturnType<typeof useToast>["toast"];
}) {
  const emptySeller = { sellerName: "", acquisitionDate: "", consideration: "", shareOrArea: "", notes: "" };
  const [form, setForm] = useState(emptySeller);
  const [editingId, setEditingId] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: async () => {
      const response = await fetch(`/api/real-estate/${propertyId}/sellers${editingId ? `/${editingId}` : ""}`, {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          acquisitionDate: form.acquisitionDate || null,
          consideration: form.consideration ? Number(form.consideration) : null,
          shareOrArea: form.shareOrArea || null,
          notes: form.notes || null,
        }),
      });
      return apiError(response, "Could not save seller");
    },
    onSuccess: () => {
      toast({ title: editingId ? "Seller updated" : "Seller added" });
      setForm(emptySeller);
      setEditingId(null);
      onChanged();
    },
    onError: (error: Error) => toast({ title: "Seller not saved", description: error.message, variant: "destructive" }),
  });

  const deleteSeller = async (seller: RealEstateSeller) => {
    if (!confirm(`Delete seller “${seller.sellerName}”? Linked documents must be removed or reassigned first.`)) return;
    try {
      const response = await fetch(`/api/real-estate/${propertyId}/sellers/${seller.id}`, { method: "DELETE" });
      await apiError(response, "Could not delete seller");
      toast({ title: "Seller deleted" });
      onChanged();
    } catch (error: any) {
      toast({ title: "Seller not deleted", description: error.message, variant: "destructive" });
    }
  };

  return (
    <Card className="h-fit">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2"><UserRound className="h-4 w-4" /> Sellers / Acquisitions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {sellers.length === 0 ? (
          <p className="text-xs text-muted-foreground">Add a seller when documents relate to a particular acquisition.</p>
        ) : (
          <div className="space-y-2">
            {sellers.map((seller) => (
              <div key={seller.id} className="rounded-md border p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-medium">{seller.sellerName}</div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      {[seller.acquisitionDate && formatAssetDate(seller.acquisitionDate), seller.shareOrArea].filter(Boolean).join(" · ") || "Details not specified"}
                    </div>
                    <div className="text-xs text-muted-foreground">{documentCounts.get(seller.id) || 0} linked document(s)</div>
                  </div>
                  <div className="flex">
                    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => {
                      setEditingId(seller.id);
                      setForm({
                        sellerName: seller.sellerName,
                        acquisitionDate: seller.acquisitionDate || "",
                        consideration: seller.consideration == null ? "" : String(seller.consideration),
                        shareOrArea: seller.shareOrArea || "",
                        notes: seller.notes || "",
                      });
                    }}><Pencil className="h-3.5 w-3.5" /></Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => deleteSeller(seller)}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="border-t pt-4 space-y-2.5">
          <div className="text-sm font-medium">{editingId ? "Edit seller" : "Add seller"}</div>
          <Field label="Seller name"><Input value={form.sellerName} onChange={(e) => setForm({ ...form, sellerName: e.target.value })} placeholder="Seller or transferor" /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Acquisition date"><Input value={form.acquisitionDate} onChange={(e) => setForm({ ...form, acquisitionDate: e.target.value })} placeholder="DD-MM-YY" /></Field>
            <Field label="Consideration"><Input inputMode="decimal" value={form.consideration} onChange={(e) => setForm({ ...form, consideration: e.target.value })} placeholder="₹ amount" /></Field>
          </div>
          <Field label="Share / area"><Input value={form.shareOrArea} onChange={(e) => setForm({ ...form, shareOrArea: e.target.value })} placeholder="e.g. 50% or 1 acre" /></Field>
          <Field label="Notes"><Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <div className="flex gap-2">
            <Button size="sm" disabled={!form.sellerName.trim() || mutation.isPending} onClick={() => mutation.mutate()}>
              <Plus className="h-3.5 w-3.5 mr-1.5" />{editingId ? "Save seller" : "Add seller"}
            </Button>
            {editingId && <Button size="sm" variant="ghost" onClick={() => { setEditingId(null); setForm(emptySeller); }}>Cancel</Button>}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function DocumentPanel({
  propertyId, sellers, documents, onChanged, toast,
}: {
  propertyId: string;
  sellers: RealEstateSeller[];
  documents: VaultDocument[];
  onChanged: () => void;
  toast: ReturnType<typeof useToast>["toast"];
}) {
  const emptyForm = { category: "PURCHASE_DEED", sellerId: "property", title: "", documentDate: "", notes: "" };
  const [form, setForm] = useState(emptyForm);
  const [file, setFile] = useState<File | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: async () => {
      if (!editingId && !file) throw new Error("Choose a PDF or image");
      const body = new FormData();
      body.append("category", form.category);
      if (form.sellerId !== "property") body.append("sellerId", form.sellerId);
      if (form.title) body.append("title", form.title);
      if (form.documentDate) body.append("documentDate", form.documentDate);
      if (form.notes) body.append("notes", form.notes);
      if (file) body.append("document", file);
      const response = await fetch(`/api/real-estate/${propertyId}/documents${editingId ? `/${editingId}` : ""}`, {
        method: editingId ? "PUT" : "POST",
        body,
      });
      return apiError(response, "Could not save document");
    },
    onSuccess: () => {
      toast({ title: editingId ? "Document updated" : "Document uploaded" });
      setForm(emptyForm);
      setFile(null);
      setEditingId(null);
      onChanged();
    },
    onError: (error: Error) => toast({ title: "Document not saved", description: error.message, variant: "destructive" }),
  });

  const deleteDocument = async (document: VaultDocument) => {
    if (!confirm(`Delete “${document.title || document.fileName}” from this property vault?`)) return;
    try {
      await apiError(await fetch(`/api/real-estate/${propertyId}/documents/${document.id}`, { method: "DELETE" }), "Could not delete document");
      toast({ title: "Document deleted" });
      onChanged();
    } catch (error: any) {
      toast({ title: "Document not deleted", description: error.message, variant: "destructive" });
    }
  };
  const sellerMap = new Map(sellers.map((seller) => [seller.id, seller]));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base flex items-center gap-2"><Upload className="h-4 w-4" /> {editingId ? "Edit document" : "Upload document"}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Category">
              <Select value={form.category} onValueChange={(category) => setForm({ ...form, category })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{categories.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Applies to">
              <Select value={form.sellerId} onValueChange={(sellerId) => setForm({ ...form, sellerId })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="property">Whole property</SelectItem>
                  {sellers.map((seller) => <SelectItem key={seller.id} value={seller.id}>{seller.sellerName}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Document title"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Optional description" /></Field>
            <Field label="Document date"><Input value={form.documentDate} onChange={(e) => setForm({ ...form, documentDate: e.target.value })} placeholder="DD-MM-YY" /></Field>
          </div>
          <Field label={editingId ? "Replace file (optional)" : "PDF or image"}>
            <Input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </Field>
          <Field label="Notes"><Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <div className="flex gap-2">
            <Button size="sm" disabled={mutation.isPending || (!editingId && !file)} onClick={() => mutation.mutate()}>
              <Upload className="h-3.5 w-3.5 mr-1.5" />{editingId ? "Save changes" : "Upload"}
            </Button>
            {editingId && <Button size="sm" variant="ghost" onClick={() => { setEditingId(null); setForm(emptyForm); setFile(null); }}>Cancel</Button>}
          </div>
        </CardContent>
      </Card>

      {documents.length === 0 ? (
        <Card><CardContent className="py-10 text-center"><Archive className="h-9 w-9 mx-auto text-muted-foreground/40 mb-2" /><p className="text-sm text-muted-foreground">No property documents uploaded yet.</p></CardContent></Card>
      ) : categories.map(([category, label]) => {
        const categoryDocuments = documents.filter((document) => document.category === category);
        if (!categoryDocuments.length) return null;
        return (
          <Card key={category}>
            <CardHeader className="pb-2"><CardTitle className="text-sm flex items-center justify-between"><span className="flex items-center gap-2"><FileText className="h-4 w-4" />{label}</span><span className="text-xs font-normal text-muted-foreground">{categoryDocuments.length}</span></CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {categoryDocuments.map((document) => (
                <div key={document.id} className="rounded-md border px-3 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{document.title || document.fileName}</div>
                    <div className="text-xs text-muted-foreground truncate">
                      {sellerMap.get(document.sellerId || "")?.sellerName || "Whole property"}
                      {document.documentDate ? ` · ${formatAssetDate(document.documentDate)}` : ""}
                      {` · ${(document.fileSize / 1024).toFixed(0)} KB`}
                    </div>
                  </div>
                  <div className="flex shrink-0">
                    <Button asChild variant="ghost" size="icon" className="h-8 w-8"><a href={`/api/real-estate/${propertyId}/documents/${document.id}`} target="_blank" rel="noreferrer" title="View"><FileText className="h-3.5 w-3.5" /></a></Button>
                    <Button asChild variant="ghost" size="icon" className="h-8 w-8"><a href={`/api/real-estate/${propertyId}/documents/${document.id}?download=true`} title="Download"><Download className="h-3.5 w-3.5" /></a></Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8" title="Edit" onClick={() => {
                      setEditingId(document.id);
                      setFile(null);
                      setForm({
                        category: document.category,
                        sellerId: document.sellerId || "property",
                        title: document.title || "",
                        documentDate: document.documentDate || "",
                        notes: document.notes || "",
                      });
                    }}><Pencil className="h-3.5 w-3.5" /></Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" title="Delete" onClick={() => deleteDocument(document)}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-1.5"><Label className="text-xs">{label}</Label>{children}</div>;
}