"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Copy, Plus, Trash2 } from "@/components/icons";
import { PageHeader } from "@/components/admin/page-header";
import { HowTo } from "@/components/admin/how-to";
import { StatusBadge } from "@/components/admin/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiGet, apiSend } from "@/lib/client/_fetch";

/**
 * Playout keys: who may publish a channel's schedule from outside the website.
 *
 * A key is shown once, in the dialog that follows creating it, and never again:
 * the server keeps only a hash. Revoking stops it at once and the row stays on
 * the list, so "what was that key and when did it stop" still has an answer.
 */

interface KeyView {
  id: string;
  label: string;
  hint: string;
  streamId: string;
  channelName: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  status: "active" | "revoked";
}
interface Listing {
  keys: KeyView[];
  channels: { id: string; name: string; isMain: boolean }[];
  scopes: string[];
}

const SCOPE_TEXT: Record<string, { label: string; detail: string }> = {
  schedule: { label: "Publish the schedule", detail: "Send the channel's real programme list to the guide." },
  "now-airing": { label: "Report what is on air", detail: "Update the live now-airing line on the channel." },
  library: { label: "Share the media list", detail: "Send the names and lengths of the videos the PC may play (never the files)." },
  sync: { label: "Sync the schedule both ways", detail: "Pull the schedule set on the website and push changes made on the PC. The latest change wins." },
};

const KEY = ["admin", "playout-keys"] as const;

function when(iso: string | null): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "Unknown" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function PlayoutKeysPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => apiGet<Listing>("/api/admin/playout-keys"), refetchInterval: 15000 });
  const [creating, setCreating] = React.useState(false);
  const [shown, setShown] = React.useState<{ key: string; record: KeyView } | null>(null);
  const [revoking, setRevoking] = React.useState<KeyView | null>(null);

  const revoke = useMutation({
    mutationFn: (id: string) => apiSend("DELETE", `/api/admin/playout-keys/${encodeURIComponent(id)}`),
    onSuccess: () => {
      toast.success("Key revoked. It stopped working immediately.");
      setRevoking(null);
      qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e: Error) => toast.error(e.message || "Could not revoke that key"),
  });

  const data = q.data;
  return (
    <div className="max-w-4xl">
      <PageHeader
        title="Playout keys"
        description="Let the OBS plugin, or any program that follows the playout API, publish a channel's real schedule. Only people with a key can."
        actions={
          <Button onClick={() => setCreating(true)} disabled={!data}>
            <Plus className="mr-1 h-4 w-4" /> New key
          </Button>
        }
      />

      <HowTo page="playout" />

      {q.isLoading ? (
        <p className="rounded-lg bg-card p-4 text-sm text-muted-foreground">Loading keys</p>
      ) : !data ? (
        <p className="rounded-lg bg-red-500/10 p-4 text-sm text-red-300">
          Could not load the keys. {(q.error as Error | null)?.message ?? ""}
        </p>
      ) : data.keys.length === 0 ? (
        <p className="rounded-lg bg-card p-6 text-sm text-muted-foreground">
          No keys yet. Make one, paste it into the plugin, and the guide on the site will follow what the channel actually plays.
        </p>
      ) : (
        <ul className="space-y-2">
          {data.keys.map((k) => (
            <li key={k.id} className="rounded-lg bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">{k.label}</span>
                    <StatusBadge tone={k.status === "active" ? "emerald" : "neutral"}>
                      {k.status === "active" ? "Active" : "Revoked"}
                    </StatusBadge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Channel: <span className="text-foreground">{k.channelName}</span> · Key{" "}
                    <code className="font-mono">{k.hint}</code>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Can: {k.scopes.map((s) => SCOPE_TEXT[s]?.label ?? s).join(", ") || "nothing"}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Last used: {when(k.lastUsedAt)}
                    {k.lastUsedIp ? ` from ${k.lastUsedIp}` : ""} · Made {when(k.createdAt)}
                    {k.revokedAt ? ` · Revoked ${when(k.revokedAt)}` : ""}
                  </p>
                </div>
                {k.status === "active" ? (
                  <Button variant="secondary" size="sm" onClick={() => setRevoking(k)}>
                    <Trash2 className="mr-1 h-4 w-4" /> Revoke
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-6 text-xs text-muted-foreground">
        The plugin needs two things: the address <code className="font-mono">https://api.evotv.co</code> and the key. The
        full steps are in docs/PLAYOUT-API.md.
      </p>

      {data ? (
        <CreateDialog
          open={creating}
          onClose={() => setCreating(false)}
          channels={data.channels}
          onCreated={(r) => {
            setCreating(false);
            setShown(r);
            qc.invalidateQueries({ queryKey: KEY });
          }}
        />
      ) : null}

      <Dialog open={!!shown} onOpenChange={(o) => (!o ? setShown(null) : undefined)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Copy this key now</DialogTitle>
            <DialogDescription>
              This is the only time it is shown. We keep a scrambled copy that cannot be turned back into the key, so if it is lost, revoke it and make a new one.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg bg-background p-3">
            <code className="block break-all font-mono text-xs text-foreground" data-testid="new-playout-key">
              {shown?.key}
            </code>
          </div>
          <DialogFooter>
            <Button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(shown?.key ?? "");
                  toast.success("Key copied");
                } catch {
                  toast.error("Could not copy. Select the key and copy it by hand.");
                }
              }}
            >
              <Copy className="mr-1 h-4 w-4" /> Copy key
            </Button>
            <Button variant="secondary" onClick={() => setShown(null)}>
              I have saved it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!revoking} onOpenChange={(o) => (!o ? setRevoking(null) : undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke &quot;{revoking?.label}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              Anything using this key stops being able to publish right away. This cannot be undone; you would need to make a new key.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => revoking && revoke.mutate(revoking.id)}>Revoke key</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function CreateDialog({
  open,
  onClose,
  channels,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  channels: Listing["channels"];
  onCreated: (r: { key: string; record: KeyView }) => void;
}) {
  const [label, setLabel] = React.useState("");
  const [streamId, setStreamId] = React.useState("");
  const [scopes, setScopes] = React.useState<string[]>(["schedule", "now-airing", "library", "sync"]);

  React.useEffect(() => {
    if (open) {
      setLabel("");
      setStreamId(channels.find((c) => c.isMain)?.id ?? "");
      setScopes(["schedule", "now-airing", "library", "sync"]);
    }
  }, [open, channels]);

  const create = useMutation({
    mutationFn: () => apiSend<{ key: string; record: KeyView }>("POST", "/api/admin/playout-keys", { label, streamId, scopes }),
    onSuccess: onCreated,
    onError: (e: Error) => toast.error(e.message || "Could not make the key"),
  });
  const ready = label.trim().length > 0 && !!streamId && scopes.length > 0;

  return (
    <Dialog open={open} onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New playout key</DialogTitle>
          <DialogDescription>A key can publish to one channel only. Make one per machine so a lost laptop means revoking one key.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-foreground">Name</span>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Office streaming PC" maxLength={80} />
          </label>
          <div className="space-y-1.5">
            <span className="text-sm font-medium text-foreground">Channel</span>
            <Select value={streamId} onValueChange={setStreamId}>
              <SelectTrigger>
                <SelectValue placeholder="Pick a channel" />
              </SelectTrigger>
              <SelectContent>
                {channels.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                    {c.isMain ? " (main channel)" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <span className="text-sm font-medium text-foreground">What it may do</span>
            {Object.entries(SCOPE_TEXT).map(([id, t]) => (
              <label key={id} className="flex items-start gap-2 rounded-lg bg-background p-3">
                <Checkbox
                  checked={scopes.includes(id)}
                  onCheckedChange={(c) => setScopes((s) => (c ? [...s, id] : s.filter((x) => x !== id)))}
                />
                <span>
                  <span className="block text-sm text-foreground">{t.label}</span>
                  <span className="block text-xs text-muted-foreground">{t.detail}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!ready || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? "Making" : "Make key"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
