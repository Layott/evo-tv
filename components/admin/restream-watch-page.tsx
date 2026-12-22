"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/components/providers";
import { apiGet, apiSend } from "@/lib/client";
import { hasMinRole } from "@/lib/auth/role-catalog";
import { HowTo } from "./how-to";
import { PageHeader } from "./page-header";
import { StatusBadge } from "./status-badge";
import { formatDateTime } from "./utils";

/** Restream watch: which watchers are on, who may be feeding a restream, and copies found elsewhere. */

interface Flag {
  subject: string;
  userId: string | null;
  score: number;
  reasons: string[];
  detail: {
    accountName?: string | null;
    email?: string | null;
    viewerCode?: string | null;
    networks: string[];
    userAgents: string[];
    minutes: number;
  };
  status: "open" | "dismissed" | "actioned";
  lastSeenAt: string;
}

interface Suspect {
  id: string;
  platform: "youtube" | "twitch" | "telegram";
  url: string;
  title: string;
  channelName: string;
  score: number | null;
  theirImage: string | null;
  ourImage: string | null;
  status: "open" | "match";
  firstSeenAt: string;
  takedown: { where: string; address: string; text: string } | null;
}

interface Overview {
  watchers: { sourceAlarm: boolean; youtube: boolean; twitch: boolean; telegram: boolean };
  quota: { used: number; budget: number };
  lastSearchAt: number | null;
  lastTelegramAt: number | null;
  activeWatchIds: string[];
  watches: Array<{ id: string; kind: "event" | "stream"; label: string; startsAt: string | null; endsAt: string | null }>;
  keywords: Array<{ id: string; term: string; kind: string }>;
  events: Array<{ id: string; title: string; startsAt: string; endsAt: string }>;
  streams: Array<{ id: string; title: string; isLive: boolean }>;
  allowedChannels: string[];
  telegramChannels: string[];
  flags: Flag[];
  suspects: Suspect[];
}

type Action = Record<string, unknown> & { action: string };

const KINDS = ["game", "tournament", "team", "player", "show", "brand"] as const;
const PLATFORM = { youtube: "YouTube", twitch: "Twitch", telegram: "Telegram" } as const;
const QUERY_KEY = ["admin", "restream-watch"];
const field = "h-11 rounded-md border-0 bg-muted px-3 text-sm text-foreground";
const card = "rounded-xl bg-card/60 p-4";

const CHECKLIST = [
  "Before the event: add a watch with its start and end, and add the tournament, team, player and show names.",
  "Check that the channels allowed to carry it are on the allowed list.",
  "Name one person who is allowed to sign and send takedown notices.",
  "During the event: keep this page open and also search Kick, Facebook, TikTok and X by hand, where no watcher looks.",
  "On a match: open the link, confirm it, send the notice, then look up any code on their picture under Sign-in forensics.",
  "After the event: end or dismiss what is left in the alarm list.",
];

export function RestreamWatchPage() {
  const { role } = useAuth();
  const admin = hasMinRole(role ?? "user", "admin");
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => (await apiGet<{ data: Overview }>("/api/admin/restream-watch"))?.data ?? null,
    refetchInterval: 30_000,
  });
  const act = useMutation({
    mutationFn: async (body: Action) => {
      try {
        return await apiSend("POST", "/api/admin/restream-watch", body);
      } catch (e) {
        // A staff account: ask once more before doing it.
        const message = (e as Error).message;
        if (!message.startsWith("This is a staff account") || !window.confirm(message)) throw e;
        return apiSend("POST", "/api/admin/restream-watch", { ...body, confirmStaff: true });
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: QUERY_KEY }),
    onError: (e: Error) => toast.error(e.message || "That did not save"),
  });
  const data = q.data;

  return (
    <div className="space-y-8">
      <PageHeader title="Restream watch" description="Who may be feeding a restream, and copies of our picture found elsewhere." />
      <HowTo page="restreamWatch" />

      {q.isError ? (
        <p className="text-sm text-muted-foreground">
          This page did not load.{" "}
          <Button variant="link" className="h-11 px-0" onClick={() => void q.refetch()}>
            Try again
          </Button>
        </p>
      ) : !data ? (
        <div className="h-40 animate-pulse rounded-xl bg-card/60 motion-reduce:animate-none" aria-label="Loading" />
      ) : (
        <>
          <Watchers data={data} />
          <Alarm flags={data.flags} admin={admin} busy={act.isPending} run={act.mutate} />
          <Suspects suspects={data.suspects} busy={act.isPending} run={act.mutate} />
          <Setup data={data} run={act.mutate} />
          <section className={card}>
            <h2 className="text-base font-semibold text-foreground">Event day</h2>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
              {CHECKLIST.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </section>
        </>
      )}
    </div>
  );
}

function Watchers({ data }: { data: Overview }) {
  const rows = [
    { name: "Source alarm", on: data.watchers.sourceAlarm, how: "On unless the restream_source_alarm flag is switched off." },
    { name: "YouTube", on: data.watchers.youtube, how: "Needs YOUTUBE_API_KEY on the server." },
    { name: "Twitch", on: data.watchers.twitch, how: "Needs TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET on the server." },
    { name: "Telegram", on: data.watchers.telegram, how: "Put aside. Needs the three TELEGRAM settings and its own worker." },
  ];
  return (
    <section className={card}>
      <h2 className="text-base font-semibold text-foreground">Watchers</h2>
      <ul className="mt-3 space-y-3">
        {rows.map((r) => (
          <li key={r.name} className="flex flex-wrap items-center gap-3 text-sm">
            <StatusBadge tone={r.on ? "emerald" : "neutral"}>{r.on ? "On" : "Off"}</StatusBadge>
            <span className="text-foreground">{r.name}</span>
            <span className="text-muted-foreground">{r.how}</span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-sm text-muted-foreground">
        YouTube allowance used today: {data.quota.used} of {data.quota.budget} units.{" "}
        {data.lastSearchAt ? `Last search ${formatDateTime(new Date(data.lastSearchAt).toISOString())}.` : "No search yet."}{" "}
        {data.activeWatchIds.length ? "A watch window is open now." : "No watch window is open, so no searching."}
        {data.lastTelegramAt ? ` Telegram worker last asked ${formatDateTime(new Date(data.lastTelegramAt).toISOString())}.` : ""}
      </p>
    </section>
  );
}

function Alarm({ flags, admin, busy, run }: { flags: Flag[]; admin: boolean; busy: boolean; run: (a: Action) => void }) {
  return (
    <section>
      <h2 className="text-base font-semibold text-foreground">Restream alarm</h2>
      {flags.length === 0 ? (
        <p className={`${card} mt-3 text-sm text-muted-foreground`}>Nothing has looked like a restream source in the last 7 days.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {flags.map((f) => (
            <li key={f.subject} className={card}>
              <div className="flex flex-wrap items-center gap-3">
                <StatusBadge tone={f.score >= 70 ? "red" : "amber"}>Score {f.score}</StatusBadge>
                <span className="text-sm text-foreground">
                  {f.userId ? (f.detail.accountName ?? f.detail.email ?? "Account") : "Nobody signed in"}
                </span>
                {f.detail.email ? <span className="text-sm text-muted-foreground">{f.detail.email}</span> : null}
                {f.detail.viewerCode ? <span className="font-mono text-sm text-muted-foreground">Code {f.detail.viewerCode}</span> : null}
                {f.status !== "open" ? <StatusBadge>{f.status === "dismissed" ? "Dismissed" : "Dealt with"}</StatusBadge> : null}
              </div>
              <p className="mt-2 text-sm text-foreground">{f.reasons.join(". ")}.</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {f.detail.networks.join(", ")}. {f.detail.minutes} minutes without a break, last seen {formatDateTime(f.lastSeenAt)}.
              </p>
              <p className="mt-1 break-all text-xs text-muted-foreground">{f.detail.userAgents.join(" | ")}</p>
              {f.status === "open" ? (
                <div className="mt-3 flex flex-wrap gap-3">
                  {f.userId && admin ? (
                    <>
                      <Button className="h-11" disabled={busy} onClick={() => {
                        if (window.confirm("Sign this account out everywhere?")) run({ action: "flag", subject: f.subject, do: "end_sessions" });
                      }}>
                        End sessions
                      </Button>
                      <Button
                        variant="destructive"
                        className="h-11"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm("Ban this account and sign it out everywhere?")) run({ action: "flag", subject: f.subject, do: "ban" });
                        }}
                      >
                        Ban
                      </Button>
                    </>
                  ) : null}
                  <Button variant="secondary" className="h-11" disabled={busy} onClick={() => run({ action: "flag", subject: f.subject, do: "dismiss" })}>
                    Dismiss
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Picture({ src, label }: { src: string | null; label: string }) {
  return (
    <figure>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={label} className="aspect-video w-full rounded-lg bg-muted object-contain" />
      ) : (
        <div className="flex aspect-video w-full items-center justify-center rounded-lg bg-muted text-xs text-muted-foreground">No picture</div>
      )}
      <figcaption className="mt-1 text-xs text-muted-foreground">{label}</figcaption>
    </figure>
  );
}

function Suspects({ suspects, busy, run }: { suspects: Suspect[]; busy: boolean; run: (a: Action) => void }) {
  return (
    <section>
      <h2 className="text-base font-semibold text-foreground">Found elsewhere</h2>
      {suspects.length === 0 ? (
        <p className={`${card} mt-3 text-sm text-muted-foreground`}>No stream or post elsewhere is waiting for a decision.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {suspects.map((s) => (
            <li key={s.id} className={card}>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <StatusBadge tone={s.status === "match" ? "red" : "amber"}>
                  {s.status === "match" ? "Confirmed copy" : s.score === null ? "Not compared" : `Picture match ${Math.round(s.score * 100)}%`}
                </StatusBadge>
                <span className="text-muted-foreground">{PLATFORM[s.platform]}</span>
                <span className="text-foreground">{s.channelName}</span>
                <span className="text-muted-foreground">first seen {formatDateTime(s.firstSeenAt)}</span>
              </div>
              <p className="mt-2 text-sm text-foreground">{s.title}</p>
              <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="mt-1 block break-all text-sm text-sky-400 hover:underline">
                {s.url}
              </a>
              <div className="mt-3 grid max-w-2xl grid-cols-2 gap-3">
                <Picture src={s.theirImage} label="Their picture" />
                <Picture src={s.ourImage} label="Our feed" />
              </div>
              {s.status === "open" ? (
                <div className="mt-3 flex flex-wrap gap-3">
                  <Button className="h-11" disabled={busy} onClick={() => run({ action: "suspect", id: s.id, status: "match" })}>
                    It is ours
                  </Button>
                  <Button variant="secondary" className="h-11" disabled={busy} onClick={() => run({ action: "suspect", id: s.id, status: "not_ours" })}>
                    Not ours
                  </Button>
                </div>
              ) : s.takedown ? (
                <div className="mt-3 space-y-2">
                  <p className="text-sm text-muted-foreground">
                    {s.takedown.where}: <span className="break-all">{s.takedown.address}</span>
                  </p>
                  <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs text-foreground">{s.takedown.text}</pre>
                  <Button
                    className="h-11"
                    onClick={() =>
                      void navigator.clipboard.writeText(s.takedown!.text).then(
                        () => toast.success("Notice copied"),
                        () => toast.error("Select the text and copy it by hand"),
                      )
                    }
                  >
                    Copy the notice
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Setup({ data, run }: { data: Overview; run: (a: Action) => void }) {
  const [kind, setKind] = React.useState<"event" | "stream">("event");
  const [targetId, setTargetId] = React.useState("");
  const [startsAt, setStartsAt] = React.useState("");
  const [endsAt, setEndsAt] = React.useState("");
  const [term, setTerm] = React.useState("");
  const [termKind, setTermKind] = React.useState<(typeof KINDS)[number]>("tournament");

  /** An ISO time as the value a datetime-local box takes, in this browser's zone. */
  const local = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  };
  const iso = (value: string) => (value ? new Date(value).toISOString() : null);
  const targets = kind === "event" ? data.events : data.streams;

  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold text-foreground">What to watch</h2>

      <form
        className={`${card} space-y-3`}
        onSubmit={(e) => {
          e.preventDefault();
          if (!targetId) return;
          run({ action: "add_watch", kind, targetId, startsAt: iso(startsAt), endsAt: iso(endsAt) });
          setTargetId("");
        }}
      >
        <div className="flex flex-wrap gap-3">
          <select
            aria-label="Kind of watch"
            className={field}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as "event" | "stream");
              setTargetId("");
              setStartsAt("");
              setEndsAt("");
            }}
          >
            <option value="event">Event</option>
            <option value="stream">Live channel</option>
          </select>
          <select
            aria-label={kind === "event" ? "Event" : "Channel"}
            className={`${field} min-w-52`}
            value={targetId}
            onChange={(e) => {
              setTargetId(e.target.value);
              const event = data.events.find((x) => x.id === e.target.value);
              if (event) {
                setStartsAt(local(event.startsAt));
                setEndsAt(local(event.endsAt));
              }
            }}
          >
            <option value="">{kind === "event" ? "Pick an event" : "Pick a channel"}</option>
            {targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            From
            <Input type="datetime-local" className={field} value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
          </label>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            To
            <Input type="datetime-local" className={field} value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
          </label>
          <Button type="submit" className="h-11" disabled={!targetId || (kind === "event" && !(startsAt && endsAt))}>
            Watch it
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">A channel with no times is watched whenever it is live.</p>
        <ul className="space-y-2">
          {data.watches.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center gap-3 text-sm">
              <StatusBadge tone={data.activeWatchIds.includes(w.id) ? "emerald" : "neutral"}>
                {data.activeWatchIds.includes(w.id) ? "Open now" : "Waiting"}
              </StatusBadge>
              <span className="text-foreground">{w.label}</span>
              <span className="text-muted-foreground">
                {w.startsAt && w.endsAt ? `${formatDateTime(w.startsAt)} to ${formatDateTime(w.endsAt)}` : "While live"}
              </span>
              <Button type="button" variant="ghost" className="ml-auto h-11" onClick={() => run({ action: "remove_watch", id: w.id })}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      </form>

      <form
        className={`${card} space-y-3`}
        onSubmit={(e) => {
          e.preventDefault();
          if (term.trim().length < 2) return;
          run({ action: "add_keyword", term: term.trim(), kind: termKind });
          setTerm("");
        }}
      >
        <p className="text-sm text-muted-foreground">
          Words to search for. Keep them broad: game, tournament, team, player and show names, and other spellings of EVO TV.
        </p>
        <div className="flex flex-wrap gap-3">
          <Input aria-label="Word to search for" className={`${field} w-56`} value={term} maxLength={60} onChange={(e) => setTerm(e.target.value)} />
          <select aria-label="Kind of word" className={field} value={termKind} onChange={(e) => setTermKind(e.target.value as typeof termKind)}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k[0]!.toUpperCase() + k.slice(1)}
              </option>
            ))}
          </select>
          <Button type="submit" className="h-11" disabled={term.trim().length < 2}>
            Add word
          </Button>
        </div>
        {data.keywords.length === 0 ? (
          <p className="text-sm text-muted-foreground">No words yet, so nothing is searched.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {data.keywords.map((k) => (
              <li key={k.id}>
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11"
                  aria-label={`Remove ${k.term}`}
                  onClick={() => run({ action: "remove_keyword", id: k.id })}
                >
                  {k.term} <span className="text-muted-foreground">{k.kind}</span> <span aria-hidden>x</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </form>

      <ListBox
        title="Channels allowed to show our picture"
        help="One per line: a YouTube channel id (starts with UC), or a Twitch or Telegram username. Ours included. They are never listed as copies."
        items={data.allowedChannels}
        onSave={(items) => run({ action: "set_list", list: "allowed-channels", items })}
      />
      <ListBox
        title="Telegram channels and groups to read"
        help="One public username per line. Used only when the Telegram worker is running."
        items={data.telegramChannels}
        onSave={(items) => run({ action: "set_list", list: "telegram-channels", items })}
      />
    </section>
  );
}

function ListBox({ title, help, items, onSave }: { title: string; help: string; items: string[]; onSave: (items: string[]) => void }) {
  const stored = items.join("\n");
  const [text, setText] = React.useState(stored);
  React.useEffect(() => setText(stored), [stored]);
  return (
    <div className={`${card} space-y-3`}>
      <label className="block text-sm text-foreground">
        {title}
        <span className="mt-1 block text-muted-foreground">{help}</span>
        <textarea className="mt-2 block w-full max-w-md rounded-md border-0 bg-muted p-3 text-sm text-foreground" rows={4} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <Button className="h-11" disabled={text === stored} onClick={() => onSave(text.split("\n"))}>
        Save list
      </Button>
    </div>
  );
}
