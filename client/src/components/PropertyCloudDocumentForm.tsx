import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { RealEstateSeller } from "@shared/schema";
import { normalizePropertyCloudUrl, type PropertyVaultDocument } from "@shared/property-cloud-link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";

const categories = [
  ["PURCHASE_DEED", "Purchase Deed"], ["SALE_DEED", "Sale Deed"],
  ["TITLE_PAPERS", "Title Papers"], ["OTHER", "Others"],
];

export function PropertyCloudDocumentForm({ propertyId, sellers, document, onSaved, onCancel }: {
  propertyId: string;
  sellers: RealEstateSeller[];
  document: PropertyVaultDocument | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { toast } = useToast();
  const [form, setForm] = useState({
    title: document?.title || "", category: document?.category || "",
    sellerId: document?.sellerId || "property", externalUrl: document?.externalUrl || "",
    documentDate: document?.documentDate || "", notes: document?.notes || "",
  });
  const mutation = useMutation({
    mutationFn: async () => {
      const externalUrl = normalizePropertyCloudUrl(form.externalUrl);
      const response = await fetch(`/api/real-estate/${propertyId}/documents${document ? `/${document.id}` : ""}`, {
        method: document ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form, externalUrl, sellerId: form.sellerId === "property" ? null : form.sellerId,
        }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(error?.message || "Could not save cloud link");
      }
      return response.json();
    },
    onSuccess: () => {
      toast({ title: document ? "Cloud link updated" : "Cloud link added" });
      onSaved();
    },
    onError: (error: Error) => toast({ title: "Cloud link not saved", description: error.message, variant: "destructive" }),
  });
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{document ? "Edit cloud link" : "Add cloud link"}</CardTitle></CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={event => { event.preventDefault(); if (!mutation.isPending) mutation.mutate(); }}>
          <div className="space-y-1">
            <Label htmlFor="cloud-document-name">Document name *</Label>
            <Input id="cloud-document-name" required maxLength={300} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} data-testid="input-cloud-document-name" />
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="cloud-document-type">Document type *</Label>
              <Select value={form.category} onValueChange={category => setForm({ ...form, category })}>
                <SelectTrigger id="cloud-document-type"><SelectValue placeholder="Choose type" /></SelectTrigger>
                <SelectContent>{categories.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="cloud-document-seller">Applies to</Label>
              <Select value={form.sellerId} onValueChange={sellerId => setForm({ ...form, sellerId })}>
                <SelectTrigger id="cloud-document-seller"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="property">Whole property</SelectItem>
                  {sellers.map(seller => <SelectItem key={seller.id} value={seller.id}>{seller.sellerName}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="cloud-document-url">Cloud document link *</Label>
            <Input id="cloud-document-url" type="url" required maxLength={8192} value={form.externalUrl} onChange={e => setForm({ ...form, externalUrl: e.target.value })} placeholder="https://drive.google.com/…" data-testid="input-cloud-document-url" />
            <p className="text-xs text-muted-foreground">Google Drive, OneDrive, Dropbox or another HTTPS cloud link. Files stay in the cloud, including files over 50 MB. Access still depends on the provider’s sharing permissions.</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="cloud-document-date">Document date (optional)</Label>
            <Input id="cloud-document-date" value={form.documentDate} onChange={e => setForm({ ...form, documentDate: e.target.value })} placeholder="DD-MM-YY" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="cloud-document-notes">Notes (optional)</Label>
            <Textarea id="cloud-document-notes" rows={2} maxLength={2000} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} />
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={mutation.isPending || !form.title.trim() || !form.category || !form.externalUrl.trim()} data-testid="button-save-cloud-document">{mutation.isPending ? "Saving…" : "Save cloud link"}</Button>
            <Button type="button" size="sm" variant="ghost" disabled={mutation.isPending} onClick={onCancel}>Cancel</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
