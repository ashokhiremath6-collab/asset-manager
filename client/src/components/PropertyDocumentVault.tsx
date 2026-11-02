import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowLeft, ArrowRight, Check, Download, ExternalLink, FileText, FolderOpen, Pencil, Plus, Upload, UserRound } from "lucide-react";
import type { RealEstateProperty, RealEstateSeller } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { formatAssetDate } from "@shared/asset-date";
import { type PropertyVaultDocument } from "@shared/property-cloud-link";
import { PROPERTY_DOCUMENT_MAX_BYTES, PROPERTY_DOCUMENT_MAX_MB, PROPERTY_DOCUMENT_SIZE_ERROR } from "@shared/property-document-limits";
import { PropertyCloudDocumentForm } from "./PropertyCloudDocumentForm";
import { DeleteActionMenu } from "./ActionsMenu";
import { propertyDocumentCountsKey, propertyDocumentsLabel } from "@/hooks/usePropertyDocumentCounts";

const categories = [
  ["PURCHASE_DEED", "Purchase Deed"],
  ["SALE_DEED", "Sale Deed"],
  ["TITLE_PAPERS", "Title Papers"],
  ["OTHER", "Others"],
] as const;

type VaultDocument = PropertyVaultDocument;
type VaultData = { sellers: RealEstateSeller[]; documents: VaultDocument[] };

async function apiError(response: Response, fallback: string) {
  if (response.ok) return response;
  const data = await response.json().catch(() => null);
  throw new Error(data?.message || fallback);
}

export function PropertyDocumentVault({
  property,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  documentCount,
}: {
  property: RealEstateProperty;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
  documentCount?: number;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (nextOpen: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ["/api/real-estate", property.id, "vault"];
  const { data = { sellers: [], documents: [] }, isLoading, isError, error, refetch } = useQuery<VaultData>({
    queryKey,
    enabled: open,
    queryFn: async () => apiError(await fetch(`/api/real-estate/${property.id}/vault`), "Could not load the vault").then((r) => r.json()),
  });
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey }),
    queryClient.invalidateQueries({ queryKey: propertyDocumentCountsKey }),
  ]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button variant="outline" size="sm" className="h-8" data-testid={`button-property-documents-${property.id}`}>
            <FolderOpen className="h-3.5 w-3.5 mr-1.5" />
            {propertyDocumentsLabel(documentCount)}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Property Document Vault</DialogTitle>
          <DialogDescription>
            {property.propertyName} · {isError ? "Access unavailable"
              : isLoading ? "Checking access…"
              : `${data.documents.length} document${data.documents.length === 1 ? "" : "s"}`}
          </DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <div className="py-12 text-center text-sm text-muted-foreground">Loading document vault…</div>
        ) : isError ? (
          <div role="alert" className="rounded-md border border-destructive/30 p-4 text-sm">
            <p className="font-semibold">Document vault could not be loaded</p>
            <p className="mt-2">{error instanceof Error ? error.message : "Existing documents have not been removed."}</p>
            <Button variant="outline" className="mt-3" onClick={() => void refetch()}>Retry access</Button>
          </div>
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
                    <DeleteActionMenu itemLabel="seller" triggerLabel={`Actions for ${seller.sellerName}`} triggerTestId={`seller-actions-${seller.id}`} menuItemTestId={`delete-seller-${seller.id}`} className="h-7 w-7" onDelete={() => deleteSeller(seller)} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="border-t pt-4 space-y-2.5">
          <div className="text-sm font-medium">{editingId ? "Edit seller" : "Add seller"}</div>
          <Field label="Seller name"><Input id={`seller-name-${propertyId}`} value={form.sellerName} onChange={(e) => setForm({ ...form, sellerName: e.target.value })} placeholder="Seller or transferor" /></Field>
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
  const emptyForm = { category: "", sellerId: "property", title: "", documentDate: "", notes: "" };
  const [form, setForm] = useState(emptyForm);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const selectFile = (selected: File | null) => {
    const tooLarge = !!selected && selected.size > PROPERTY_DOCUMENT_MAX_BYTES;
    setFile(tooLarge ? null : selected);
    setFileError(tooLarge ? PROPERTY_DOCUMENT_SIZE_ERROR : null);
  };
  const [editingId, setEditingId] = useState<string | null>(null);
  const [step, setStep] = useState(1);
  const [showCloudForm, setShowCloudForm] = useState(false);
  const [cloudDocument, setCloudDocument] = useState<VaultDocument | null>(null);
  const resetForm = () => {
    setForm(emptyForm);
    setFile(null);
    setFileError(null);
    setEditingId(null);
    setStep(1);
  };
  const mutation = useMutation({
    mutationFn: async () => {
      if (!editingId && !file) throw new Error("Choose a PDF or image");
      if (file && file.size > PROPERTY_DOCUMENT_MAX_BYTES) throw new Error(PROPERTY_DOCUMENT_SIZE_ERROR);
      if (!form.category) throw new Error("Choose a document type");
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
      resetForm();
      onChanged();
    },
    onError: (error: Error) => toast({ title: "Document not saved", description: error.message, variant: "destructive" }),
  });

  const deleteDocument = async (document: VaultDocument) => {
    if (!confirm(document.externalUrl
      ? `Remove the link to “${document.title || document.fileName}” from this property vault? The cloud file will not be deleted.`
      : `Delete “${document.title || document.fileName}” from this property vault?`)) return;
    try {
      await apiError(await fetch(`/api/real-estate/${propertyId}/documents/${document.id}`, { method: "DELETE" }), "Could not delete document");
      toast({ title: "Document deleted" });
      onChanged();
    } catch (error: any) {
      toast({ title: "Document not deleted", description: error.message, variant: "destructive" });
    }
  };
  const sellerMap = new Map(sellers.map((seller) => [seller.id, seller]));
  const categoryLabel = categories.find(([value]) => value === form.category)?.[1] || "Not selected";

  return (
    <div className="space-y-4">
      {!showCloudForm && <div className="flex justify-end">
        <Button size="sm" variant="outline" onClick={() => { resetForm(); setCloudDocument(null); setShowCloudForm(true); }} data-testid="button-add-cloud-link">
          <ExternalLink className="h-3.5 w-3.5 mr-1.5" />Add cloud link
        </Button>
      </div>}
      {showCloudForm ? <PropertyCloudDocumentForm
        key={cloudDocument?.id || "new-cloud-link"}
        propertyId={propertyId}
        sellers={sellers}
        document={cloudDocument}
        onCancel={() => { setShowCloudForm(false); setCloudDocument(null); }}
        onSaved={() => { setShowCloudForm(false); setCloudDocument(null); onChanged(); }}
      /> : <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center justify-between gap-2">
            <span className="flex items-center gap-2"><Upload className="h-4 w-4" /> {editingId ? "Edit document" : "Add a document"}</span>
            {!editingId && <span className="text-xs font-normal text-muted-foreground">Step {step} of 4</span>}
          </CardTitle>
          {!editingId && (
            <div className="grid grid-cols-4 gap-1 pt-2" aria-label={`Step ${step} of 4`}>
              {[1, 2, 3, 4].map((item) => <div key={item} className={`h-1.5 rounded-full ${item <= step ? "bg-primary" : "bg-muted"}`} />)}
            </div>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {editingId ? (
            <>
              <div className="grid sm:grid-cols-2 gap-3">
                <Field label="Document type">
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
                <Field label="Description"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Optional description" /></Field>
                <Field label="Document date"><Input value={form.documentDate} onChange={(e) => setForm({ ...form, documentDate: e.target.value })} placeholder="DD-MM-YY" /></Field>
              </div>
              <Field label="Replace file (optional)">
                <Input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => selectFile(e.target.files?.[0] || null)} />
                <p className="text-xs text-muted-foreground">Maximum {PROPERTY_DOCUMENT_MAX_MB} MB. For larger files, use Add cloud link.</p>
                {fileError && <p role="alert" className="text-xs text-destructive">{fileError}</p>}
              </Field>
              <Field label="Notes"><Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
              <div className="flex gap-2">
                <Button size="sm" disabled={mutation.isPending || !form.category} onClick={() => mutation.mutate()}>
                  {mutation.isPending ? "Saving…" : "Save changes"}
                </Button>
                <Button size="sm" variant="ghost" onClick={resetForm}>Cancel</Button>
              </div>
            </>
          ) : (
            <>
              {step === 1 && (
                <div className="space-y-3" data-testid="document-step-type">
                  <div>
                    <div className="font-medium">What type of document is this?</div>
                    <p className="text-xs text-muted-foreground mt-1">Choose the legal document category before continuing.</p>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-2">
                    {categories.map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        className={`rounded-lg border p-3 text-left text-sm transition-colors ${form.category === value ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/50"}`}
                        onClick={() => setForm({ ...form, category: value })}
                        data-testid={`button-document-type-${value.toLowerCase()}`}
                      >
                        <FileText className="h-4 w-4 mb-2 text-muted-foreground" />
                        <span className="font-medium">{label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {step === 2 && (
                <div className="space-y-3" data-testid="document-step-applies-to">
                  <div>
                    <div className="font-medium">What does it apply to?</div>
                    <p className="text-xs text-muted-foreground mt-1">Use Whole property unless this document belongs to one seller or acquisition.</p>
                  </div>
                  <button
                    type="button"
                    className={`w-full rounded-lg border p-3 text-left text-sm ${form.sellerId === "property" ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/50"}`}
                    onClick={() => setForm({ ...form, sellerId: "property" })}
                    data-testid="button-document-whole-property"
                  >
                    <div className="font-medium">Whole property</div>
                    <div className="text-xs text-muted-foreground mt-0.5">General title or property-level record</div>
                  </button>
                  {sellers.map((seller) => (
                    <button
                      key={seller.id}
                      type="button"
                      className={`w-full rounded-lg border p-3 text-left text-sm ${form.sellerId === seller.id ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/50"}`}
                      onClick={() => setForm({ ...form, sellerId: seller.id })}
                      data-testid={`button-document-seller-${seller.id}`}
                    >
                      <div className="font-medium">{seller.sellerName}</div>
                      <div className="text-xs text-muted-foreground mt-0.5">{seller.acquisitionDate ? formatAssetDate(seller.acquisitionDate) : "Seller / acquisition record"}</div>
                    </button>
                  ))}
                  {sellers.length === 0 && <p className="text-xs text-muted-foreground">No sellers have been added. You can add one in the Sellers / Acquisitions panel, or continue with Whole property.</p>}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => document.getElementById(`seller-name-${propertyId}`)?.focus()}
                    data-testid="button-document-add-seller"
                  >
                    <Plus className="h-3.5 w-3.5 mr-1.5" />Add a different seller
                  </Button>
                </div>
              )}
              {step === 3 && (
                <div className="space-y-3" data-testid="document-step-description">
                  <div>
                    <div className="font-medium">Add a description</div>
                    <p className="text-xs text-muted-foreground mt-1">These details make the document easier to identify later.</p>
                  </div>
                  <Field label="Description">
                    <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Registered purchase deed for northern parcel" data-testid="input-document-description" />
                  </Field>
                  <Field label="Document date"><Input value={form.documentDate} onChange={(e) => setForm({ ...form, documentDate: e.target.value })} placeholder="DD-MM-YY" /></Field>
                  <Field label="Additional notes"><Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Optional" /></Field>
                </div>
              )}
              {step === 4 && (
                <div className="space-y-4" data-testid="document-step-file">
                  <div>
                    <div className="font-medium">Choose the file</div>
                    <p className="text-xs text-muted-foreground mt-1">Review your selections, then attach the document.</p>
                  </div>
                  <div className="rounded-lg bg-muted/50 border p-3 text-sm space-y-1">
                    <div><span className="text-muted-foreground">Type:</span> {categoryLabel}</div>
                    <div><span className="text-muted-foreground">Applies to:</span> {sellerMap.get(form.sellerId)?.sellerName || "Whole property"}</div>
                    <div><span className="text-muted-foreground">Description:</span> {form.title || "None"}</div>
                    {form.documentDate && <div><span className="text-muted-foreground">Date:</span> {form.documentDate}</div>}
                  </div>
                  <Field label="PDF or image">
                    <Input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                      onChange={(e) => selectFile(e.target.files?.[0] || null)}
                      data-testid="input-document-file"
                    />
                  </Field>
                  <p className="text-xs text-muted-foreground">PDF, JPEG, PNG, or WebP · maximum {PROPERTY_DOCUMENT_MAX_MB} MB. For larger files, use Add cloud link.</p>
                  {fileError && <p role="alert" className="text-xs text-destructive">{fileError}</p>}
                </div>
              )}
              <div className="flex items-center justify-between border-t pt-3">
                <Button size="sm" variant="ghost" disabled={step === 1 || mutation.isPending} onClick={() => setStep((current) => current - 1)}>
                  <ArrowLeft className="h-3.5 w-3.5 mr-1.5" />Back
                </Button>
                {step < 4 ? (
                  <Button size="sm" disabled={(step === 1 && !form.category) || mutation.isPending} onClick={() => setStep((current) => current + 1)} data-testid="button-document-next">
                    Next<ArrowRight className="h-3.5 w-3.5 ml-1.5" />
                  </Button>
                ) : (
                  <Button size="sm" disabled={!file || mutation.isPending} onClick={() => mutation.mutate()} data-testid="button-document-upload">
                    {mutation.isPending ? "Uploading…" : <><Check className="h-3.5 w-3.5 mr-1.5" />Upload document</>}
                  </Button>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>}

      {documents.length === 0 ? (
        <Card><CardContent className="py-10 text-center"><Archive className="h-9 w-9 mx-auto text-muted-foreground/40 mb-2" /><p className="text-sm text-muted-foreground">No property documents added yet.</p></CardContent></Card>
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
                      {document.externalUrl ? ` · Cloud link · ${new URL(document.externalUrl).hostname}` : ` · ${(document.fileSize / 1024).toFixed(0)} KB`}
                    </div>
                  </div>
                  <div className="flex shrink-0">
                    {document.externalUrl
                      ? <Button asChild variant="outline" size="sm" className="h-8"><a href={`/api/real-estate/${propertyId}/documents/${document.id}`} target="_blank" rel="noopener noreferrer" title="Open in cloud"><ExternalLink className="h-3.5 w-3.5 mr-1" />Open document</a></Button>
                      : <>
                        <Button asChild variant="ghost" size="icon" className="h-8 w-8"><a href={`/api/real-estate/${propertyId}/documents/${document.id}`} target="_blank" rel="noreferrer" title="View"><FileText className="h-3.5 w-3.5" /></a></Button>
                        <Button asChild variant="ghost" size="icon" className="h-8 w-8"><a href={`/api/real-estate/${propertyId}/documents/${document.id}?download=true`} title="Download"><Download className="h-3.5 w-3.5" /></a></Button>
                      </>}
                    <Button variant="ghost" size="icon" className="h-8 w-8" title="Edit" onClick={() => {
                      if (document.externalUrl) {
                        resetForm();
                        setCloudDocument(document);
                        setShowCloudForm(true);
                        return;
                      }
                      setShowCloudForm(false);
                      setEditingId(document.id);
                      setStep(1);
                      setFile(null);
                      setForm({
                        category: document.category,
                        sellerId: document.sellerId || "property",
                        title: document.title || "",
                        documentDate: document.documentDate || "",
                        notes: document.notes || "",
                      });
                    }}><Pencil className="h-3.5 w-3.5" /></Button>
                    <DeleteActionMenu itemLabel={document.externalUrl ? "cloud link" : "document"} onDelete={() => deleteDocument(document)} />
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