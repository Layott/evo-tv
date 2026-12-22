"use client";

import * as React from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UserAvatar } from "@/components/ui/user-avatar";
import { Send } from "@/components/icons";
import { fetchPartyMessages, sendPartyChat } from "@/lib/parties/client";
import { PARTY_MESSAGE_MAX, type PartyMessage } from "@/lib/parties/model";

/** Messages already shown, plus one that arrived, each once. */
export function addMessage(list: PartyMessage[], message: PartyMessage): PartyMessage[] {
  return list.some((m) => m.id === message.id) ? list : [...list, message].slice(-200);
}

export function usePartyMessages(token: string, enabled: boolean, reloadKey: number) {
  const [messages, setMessages] = React.useState<PartyMessage[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetchPartyMessages(token)
      .then((list) => {
        if (cancelled) return;
        setFailed(false);
        setMessages((prev) => (prev ?? []).reduce(addMessage, list));
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [token, enabled, reloadKey]);
  const append = React.useCallback((m: PartyMessage) => setMessages((prev) => addMessage(prev ?? [], m)), []);
  return { messages, failed, append };
}

export function PartyChat({
  token,
  messages,
  failed,
  onSent,
}: {
  token: string;
  messages: PartyMessage[] | null;
  failed: boolean;
  onSent: (m: PartyMessage) => void;
}) {
  const [text, setText] = React.useState("");
  const [sending, setSending] = React.useState<string | null>(null);
  const end = React.useRef<HTMLDivElement>(null);
  const list = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages, sending]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setText("");
    setSending(body);
    try {
      onSent(await sendPartyChat(token, body));
    } catch (err) {
      setText(body);
      toast.error(err instanceof Error ? err.message : "Not sent. Try again.");
    } finally {
      setSending(null);
    }
  };

  return (
    <section aria-label="Party chat" className="flex h-[420px] flex-col rounded-xl bg-card lg:h-full">
      <h2 className="px-4 pt-3 text-sm font-semibold">Party chat</h2>
      <div ref={list} className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {messages === null ? (
          <p className="text-sm text-muted-foreground">{failed ? "Chat did not load. Reload the page." : "Loading chat"}</p>
        ) : messages.length === 0 && !sending ? (
          <p className="text-sm text-muted-foreground">Nobody has said anything yet.</p>
        ) : null}
        {messages?.map((m) => (
          <div key={m.id} className="flex items-start gap-2">
            <UserAvatar name={m.userName} src={m.userAvatarUrl} className="size-7" />
            <p className="min-w-0 break-words text-sm">
              <span className="font-semibold">{m.userName} </span>
              {m.body}
            </p>
          </div>
        ))}
        {sending ? <p className="break-words text-sm text-muted-foreground">{sending}</p> : null}
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="flex gap-2 p-3">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={PARTY_MESSAGE_MAX}
          placeholder="Say something"
          aria-label="Message"
          className="h-11 border-0 bg-muted"
        />
        <Button type="submit" variant="secondary" className="h-11 w-11" aria-label="Send" disabled={!text.trim()}>
          <Send className="size-4" />
        </Button>
      </form>
    </section>
  );
}
