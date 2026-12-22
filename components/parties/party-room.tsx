"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { MediaImage } from "@/components/ui/media-image";
import { Skeleton } from "@/components/ui/skeleton";
import { UserAvatar } from "@/components/ui/user-avatar";
import { PrerollAd, usePreroll } from "@/components/stream/preroll-ad";
import { useStreamHeartbeat } from "@/hooks/use-stream-heartbeat";
import { LogOut, Share2, X } from "@/components/icons";
import {
  endRoom,
  fetchRoom,
  joinRoom,
  leaveRoom,
  partyEventsUrl,
  PartyRequestError,
  removeGuest,
} from "@/lib/parties/client";
import { LOCK_SENTENCE, partyPath, type PartyFrame, type PartyRoom } from "@/lib/parties/model";
import { newerState } from "@/lib/parties/sync";

import { PartyChat, usePartyMessages } from "./party-chat";
import { PartyPlayer, type Received } from "./party-player";

/**
 * The watch party room, and what an invite link shows before you are in it. The server decides who is in, what they
 * may play and what the host is doing; this draws it.
 */
export function PartyRoomView({ token }: { token: string }) {
  const { user, ready } = useAuth();
  const queryClient = useQueryClient();
  const key = React.useMemo(() => ["party", token, user?.id ?? null] as const, [token, user?.id]);
  const room = useQuery({
    queryKey: key,
    queryFn: () => fetchRoom(token),
    enabled: ready,
    refetchInterval: 30_000,
    retry: (count, err) => !(err instanceof PartyRequestError && err.status < 500) && count < 2,
  });
  const [joining, setJoining] = React.useState(false);

  const refetch = React.useCallback(() => void queryClient.invalidateQueries({ queryKey: key }), [queryClient, key]);

  const join = async () => {
    setJoining(true);
    try {
      queryClient.setQueryData(key, await joinRoom(token));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not join. Try again.");
      refetch();
    } finally {
      setJoining(false);
    }
  };

  if (!ready || room.isPending) {
    return (
      <Shell>
        <Skeleton className="aspect-video w-full rounded-xl" />
        <Skeleton className="mt-4 h-6 w-1/2" />
      </Shell>
    );
  }

  if (!room.data) {
    const missing = room.error instanceof PartyRequestError && room.error.status === 404;
    return (
      <Shell>
        <h1 className="text-2xl font-bold">{missing ? "That watch party does not exist" : "The party did not load"}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {missing ? "Check the link with the person who sent it." : "Check your connection and try again."}
        </p>
        <div className="mt-6 flex gap-3">
          {missing ? null : <Button onClick={() => room.refetch()}>Try again</Button>}
          <Button asChild variant="secondary">
            <Link href="/discover">Find something to watch</Link>
          </Button>
        </div>
      </Shell>
    );
  }

  const data = room.data;
  if (data.viewer.isMember) return <Room data={data} refetch={refetch} />;
  if (joining) {
    return (
      <Shell>
        <p className="text-sm text-muted-foreground">Joining {data.name}</p>
        <Skeleton className="mt-3 aspect-video w-full rounded-xl" />
      </Shell>
    );
  }
  return <Invite data={data} onJoin={join} />;
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-2xl px-4 py-6">{children}</div>;
}

function Invite({ data, onJoin }: { data: PartyRoom; onJoin: () => void }) {
  const { media, viewer } = data;
  const { full } = data;
  const next = encodeURIComponent(partyPath(data.token));
  return (
    <Shell>
      <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-card">
        {media.thumbnailUrl ? (
          <MediaImage src={media.thumbnailUrl} alt="" className="absolute inset-0 size-full object-cover" />
        ) : null}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">Watch party hosted by {data.host.name}</p>
      <h1 className="mt-1 text-2xl font-bold">{data.name}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {media.title}. {data.memberCount} of {data.maxMembers} watching.
      </p>

      {data.ended ? (
        <>
          <p className="mt-6 font-semibold">This watch party has ended.</p>
          <Button asChild className="mt-4 h-12 w-full">
            <Link href={media.href}>Watch it on your own</Link>
          </Button>
        </>
      ) : viewer.removed ? (
        <>
          <p className="mt-6 font-semibold">The host removed you from this watch party.</p>
          <Button asChild variant="secondary" className="mt-4 h-12 w-full">
            <Link href={media.href}>Watch it on your own</Link>
          </Button>
        </>
      ) : (
        <>
          <p className="mt-4 text-sm">
            Everyone watches on their own screen, in step with the host, with a chat beside it. Any plan can join, and
            your own plan decides your picture quality and ads.
          </p>
          {media.isPremium || (media.locked && media.locked !== "sign_in") ? (
            <p className="mt-3 rounded-lg bg-card p-3 text-sm">
              {media.locked && media.locked !== "sign_in"
                ? LOCK_SENTENCE[media.locked]
                : "This is premium content. You need your own plan to watch it; joining does not open it."}
            </p>
          ) : null}
          {!viewer.signedIn ? (
            <>
              <Button asChild className="mt-6 h-12 w-full">
                <Link href={`/login?next=${next}`}>Sign in to join</Link>
              </Button>
              <Button asChild variant="ghost" className="mt-2 h-11 w-full">
                <Link href={`/signup?next=${next}`}>Create an account</Link>
              </Button>
              <OpenInApp token={data.token} />
            </>
          ) : (
            <>
              <Button onClick={onJoin} disabled={full && !viewer.isHost} className="mt-6 h-12 w-full">
                {full && !viewer.isHost ? "This party is full" : "Join the party"}
              </Button>
              <OpenInApp token={data.token} />
            </>
          )}
        </>
      )}
    </Shell>
  );
}

/** The invite in the Android app, through its own scheme. There is no iPhone app to send anybody to. */
function OpenInApp({ token }: { token: string }) {
  const [android, setAndroid] = React.useState(false);
  React.useEffect(() => setAndroid(/android/i.test(navigator.userAgent)), []);
  if (!android) return null;
  return (
    <Button asChild variant="secondary" className="mt-2 h-12 w-full">
      <a href={`evotv://${partyPath(token).slice(1)}`}>Open in the app</a>
    </Button>
  );
}

function Room({ data, refetch }: { data: PartyRoom; refetch: () => void }) {
  // Guests the host just removed, hidden before the server answers.
  const [removing, setRemoving] = React.useState<readonly string[]>([]);
  const members = data.members.filter((m) => !removing.includes(m.userId));
  const router = useRouter();
  const { adFree, ready } = useAuth();
  const { token, media, viewer } = data;
  const [received, setReceived] = React.useState<Received | null>(() =>
    data.sync ? { state: data.sync, at: Date.now() } : null,
  );
  const [reloadChat, setReloadChat] = React.useState(0);
  const [confirming, setConfirming] = React.useState(false);
  const chat = usePartyMessages(token, true, reloadChat);
  const append = chat.append;

  useStreamHeartbeat(media.id, media.type === "stream");
  const preroll = usePreroll(ready && !adFree && media.type === "stream" && !media.locked, media.id);

  React.useEffect(() => {
    const source = new EventSource(partyEventsUrl(token));
    let opened = false;
    source.onmessage = (event) => {
      let frame: PartyFrame;
      try {
        frame = JSON.parse(event.data) as PartyFrame;
      } catch {
        return;
      }
      if (frame.type === "hello") {
        // Fresh from the server, on the first connect and after every drop.
        if (frame.sync) setReceived({ state: frame.sync, at: Date.now() });
        if (opened) {
          setReloadChat((n) => n + 1);
          refetch();
        }
        opened = true;
      } else if (frame.type === "sync") {
        const next = { playing: frame.playing, positionSec: frame.positionSec, seq: frame.seq };
        setReceived((prev) => {
          const state = newerState(prev?.state ?? null, next);
          return state === next ? { state, at: Date.now() } : prev;
        });
      } else if (frame.type === "message") {
        append(frame.message);
      } else {
        refetch();
      }
    };
    return () => source.close();
  }, [token, refetch, append]);

  const share = async () => {
    const url = `${window.location.origin}${partyPath(token)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: data.name, text: `Watch ${media.title} with me on EVO TV`, url });
      } else {
        await navigator.clipboard.writeText(url);
        toast.success("Invite link copied");
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") toast.error(`Copy this link: ${url}`);
    }
  };

  const leave = async () => {
    if (viewer.isHost && !confirming) {
      setConfirming(true);
      return;
    }
    try {
      await (viewer.isHost ? endRoom(token) : leaveRoom(token));
      refetch();
      router.push(media.href);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That did not work. Try again.");
    }
  };

  const remove = async (userId: string) => {
    setRemoving((ids) => [...ids, userId]);
    try {
      await removeGuest(token, userId);
      refetch();
    } catch (err) {
      setRemoving((ids) => ids.filter((id) => id !== userId));
      toast.error(err instanceof Error ? err.message : "Could not remove them. Try again.");
    }
  };

  return (
    <div className="mx-auto grid max-w-[1600px] gap-4 px-3 py-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-4">
        {preroll.ad ? (
          <div className="overflow-hidden rounded-xl">
            <PrerollAd ad={preroll.ad} timeLeft={preroll.timeLeft} skippable={preroll.skippable} onSkip={preroll.skip} />
          </div>
        ) : media.src ? (
          <PartyPlayer
            key={media.id}
            token={token}
            media={{ ...media, src: media.src }}
            isHost={viewer.isHost}
            received={received}
          />
        ) : (
          <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl bg-card">
            {media.thumbnailUrl ? (
              <MediaImage src={media.thumbnailUrl} alt="" className="absolute inset-0 size-full object-cover opacity-25" />
            ) : null}
            <p className="relative max-w-sm px-6 text-center text-sm font-semibold">
              {media.locked ? LOCK_SENTENCE[media.locked] : "Nothing to play yet."}
            </p>
          </div>
        )}

        <div>
          <h1 className="text-xl font-bold">{data.name}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {viewer.isHost
              ? media.isLive
                ? "You are hosting. Everyone is at the live edge."
                : "You are hosting. Your play, pause and seek move everyone."
              : `Hosted by ${data.host.name}.${media.isLive ? " Everyone is at the live edge." : ""}`}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {viewer.isHost ? (
            <Button onClick={share} className="h-12 flex-1 sm:flex-none">
              <Share2 className="size-4" />
              Invite friends
            </Button>
          ) : null}
          <Button variant="secondary" onClick={leave} className="h-12">
            <LogOut className="size-4" />
            {viewer.isHost ? (confirming ? "Tap again to end it for everyone" : "End party") : "Leave"}
          </Button>
        </div>

        <section aria-label="People watching">
          <h2 className="text-sm font-semibold">
            Watching, {members.length} of {data.maxMembers}
          </h2>
          <ul className="mt-2 flex flex-wrap gap-2">
            {members.map((m) => (
              <li key={m.userId} className="flex h-11 items-center gap-2 rounded-full bg-card pl-2 pr-3">
                <UserAvatar name={m.name} src={m.avatarUrl} seed={m.userId} className="size-7" decorative />
                <span className="text-sm">
                  {m.name}
                  {m.isHost ? <span className="text-muted-foreground"> (host)</span> : null}
                  {!m.here ? <span className="text-muted-foreground"> (away)</span> : null}
                </span>
                {viewer.isHost && !m.isHost ? (
                  <button
                    type="button"
                    onClick={() => remove(m.userId)}
                    aria-label={`Remove ${m.name}`}
                    className="-mr-3 flex size-11 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-4" />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <aside className="lg:sticky lg:top-16 lg:h-[calc(100vh-5rem)]">
        <PartyChat token={token} messages={chat.messages} failed={chat.failed} onSent={append} />
      </aside>
    </div>
  );
}
