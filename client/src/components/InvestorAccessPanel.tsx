import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Link = { id: string; label: string; entityId: string; status: string; username: string | null; path: string };
function AccessLink({ link }: { link: Link }) {
  const client = useQueryClient();
  const [username, setUsername] = useState(link.username || "");
  const [message, setMessage] = useState("");
  const change = useMutation({
    mutationFn: async (action: "enable" | "revoke") => (await apiRequest("PATCH", `/api/investor-access/${link.id}`,
      action === "enable" ? { action, username } : { action })).json(),
    onSuccess: data => { setMessage(data.message); client.invalidateQueries({ queryKey: ["/api/investor-access"] }); },
    onError: (e: Error) => setMessage(e.message),
  });
  const url = new URL(link.path, window.location.origin).href;
  return <div className="rounded-lg border p-4 space-y-3" data-testid={`investor-link-${link.id}`}>
    <div className="flex flex-wrap items-center gap-3">
      <strong className="flex-1">{link.label}</strong>
      <span className="text-xs uppercase text-muted-foreground">{link.status}</span>
      <a className="text-sm font-medium underline" href={link.path} target="_blank" rel="noopener noreferrer">Preview as investor</a>
      {link.status === "active" && <details className="relative">
        <summary className="cursor-pointer rounded px-3 py-1" aria-label={`${link.label} access actions`}>⋯</summary>
        <div className="absolute right-0 z-10 w-44 rounded border bg-background p-2 shadow">
          <button className="text-sm text-destructive p-2" disabled={change.isPending} onClick={() => {
            if (window.confirm(`Revoke ${link.label}'s investor access? Your workspace access is unchanged.`)) change.mutate("revoke");
          }}>Revoke access</button>
        </div>
      </details>}
    </div>
    <div className="flex flex-wrap gap-2">
      <Input aria-label={`${link.label} invitation link`} readOnly value={url} className="flex-1 min-w-48" />
      <Button variant="outline" onClick={async () => {
        try { await navigator.clipboard.writeText(url); setMessage("Link copied. Only the bound recipient can open an enabled link."); }
        catch { setMessage("Select and copy the link from the field."); }
      }}>Copy link</Button>
    </div>
    {link.status !== "active" && <div className="flex flex-wrap gap-2">
      <Input aria-label={`${link.label} recipient username`} placeholder="Recipient's exact app username"
        value={username} disabled={!!link.username} onChange={e => setUsername(e.target.value)} className="flex-1 min-w-48" />
      <Button disabled={!username.trim() || change.isPending} onClick={() => {
        if (window.confirm(`Enable read-only access for app account "${username}" to ${link.label}'s assigned investments only?`)) change.mutate("enable");
      }}>{link.status === "revoked" ? "Re-enable recipient" : "Enable recipient"}</Button>
    </div>}
    {link.status === "active" && <p className="text-sm text-muted-foreground">Bound account: {link.username} · Read only</p>}
    {message && <p role="status" className="text-sm">{message}</p>}
  </div>;
}

export default function InvestorAccessPanel() {
  const client = useQueryClient();
  const [entityId, setEntityId] = useState("");
  const [label, setLabel] = useState("");
  const entities = useQuery<Array<{ id: string; name: string }>>({ queryKey: ["/api/entities"] });
  const links = useQuery<Link[]>({ queryKey: ["/api/investor-access"] });
  const create = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/investor-access", { entityId, label })).json(),
    onSuccess: () => { client.invalidateQueries({ queryKey: ["/api/investor-access"] }); setLabel(""); setEntityId(""); },
  });
  return <Card data-testid="restricted-investor-access">
    <CardHeader><CardTitle>Restricted investor links</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm text-muted-foreground">Share one investment owner's portfolio only. Draft links work for your preview but grant nobody access.
        Preview first, then enable the recipient's account. Existing workspace memberships and your permissions are never changed.</p>
      <details className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
        <summary className="cursor-pointer text-sm font-medium text-slate-800">How to test restricted access</summary>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-slate-600">
          <li>Create a separate test account that is not an administrator.</li>
          <li>Create a draft link for the exact investment owner, then preview it and compare the holdings with what you expect that owner to see.</li>
          <li>Bind the test account’s exact username with <strong>Enable recipient</strong>.</li>
          <li>In a separate private browser, sign in as the test user and run <strong>Run access checks</strong> on the investor page.</li>
          <li>There must be no <strong>Failed</strong> checks. Any <strong>Not tested</strong> items require manual owner comparison, another-account forwarding checks, and revocation checks.</li>
          <li>Keep the test recipient signed in while an administrator revokes access from the link’s three-dot menu. Refresh the investor page; access must be denied.</li>
          <li>Revoke the test link. To enable the real recipient, create a <strong>new link</strong>—links cannot be reassigned.</li>
        </ol>
        <p className="mt-3 border-t border-slate-200 pt-3 text-xs leading-relaxed text-slate-600">
          Do not add general workspace membership for this test. These steps are not a full database-isolation certification.
        </p>
      </details>
      <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); create.mutate(); }}>
        <select aria-label="Investment owner" className="h-9 rounded-md border bg-background px-3 flex-1 min-w-48"
          value={entityId} onChange={e => {
            setEntityId(e.target.value);
            if (!label) setLabel(entities.data?.find(entity => entity.id === e.target.value)?.name || "");
          }} required>
          <option value="">Choose exact investment owner</option>
          {(entities.data || []).map(entity => <option key={entity.id} value={entity.id}>{entity.name}</option>)}
        </select>
        <Input aria-label="Investor display name" value={label} onChange={e => setLabel(e.target.value)} required maxLength={100} placeholder="Display name" className="flex-1 min-w-48" />
        <Button disabled={!entityId || !label.trim() || create.isPending}>Create draft link</Button>
      </form>
      {(create.error || links.error || entities.error) && <p role="alert" className="text-sm text-destructive">
        {(create.error || links.error || entities.error)?.message}
      </p>}
      <p className="text-xs text-muted-foreground">The recipient must first create an app account. Use a separate account if they already have full workspace access.
        A copied link is not a password and grants no access by itself. Create and share links from your published app.</p>
      {links.isLoading ? <p>Loading access links…</p> : (links.data || []).map(link => <AccessLink key={link.id} link={link} />)}
      {links.data?.length === 0 && <p className="text-sm text-muted-foreground">No restricted links yet.</p>}
    </CardContent>
  </Card>;
}