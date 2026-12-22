import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/guards";
import { handle, PartyError } from "@/lib/parties/http";
import { tokenSchema } from "@/lib/parties/schema";
import { currentSync, partyPresence, partyTopic, requireMember, touchHost } from "@/lib/parties/service";
import { emit, subscribe } from "@/lib/sse/bus";
import { join, leave, refresh } from "@/lib/sse/presence";

export const dynamic = "force-dynamic";

/**
 * GET /api/sse/party/[token] : host sync, members and chat, for members only. The first frame carries where the
 * host is now, so a reconnect catches up without another request.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  return handle(async () => {
    const user = await getCurrentUser();
    if (!user) throw new PartyError("AUTH_REQUIRED");
    const token = tokenSchema.safeParse((await params).token);
    if (!token.success) throw new PartyError("PARTY_NOT_FOUND");
    const party = await requireMember(token.data, user.id);
    const isHost = party.hostUserId === user.id;
    const encoder = new TextEncoder();
    const topic = partyTopic(party.id);
    let close = () => {};

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let open = true;
        const write = (chunk: string) => {
          if (!open) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            /* closed */
          }
        };
        const send = (frame: unknown) => write(`data: ${JSON.stringify(frame)}\n\n`);
        const announce = () => emit(`${topic}:presence`, { type: "members" });
        const unsubs: Array<() => void> = [];
        const beat = setInterval(() => {
          write(`: ping\n\n`);
          void refresh(partyPresence(party.id), user.id);
          if (isHost) void touchHost(party.id);
        }, 25_000);
        close = () => {
          if (!open) return;
          open = false;
          clearInterval(beat);
          unsubs.forEach((u) => u());
          void leave(partyPresence(party.id), user.id).then(announce);
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        };

        for (const suffix of ["sync", "chat"]) unsubs.push(subscribe(`${topic}:${suffix}`, send));
        unsubs.push(
          subscribe(`${topic}:ended`, (frame) => {
            send(frame);
            close();
          }),
        );
        unsubs.push(
          subscribe(`${topic}:presence`, (frame) => {
            const f = frame as { type?: string; userId?: string };
            send(f);
            // A removed guest hears that they were removed, and nothing after it.
            if (f.type === "removed" && f.userId === user.id) close();
          }),
        );
        req.signal.addEventListener("abort", close);
        send({ type: "hello", sync: currentSync(party) });
        await join(partyPresence(party.id), user.id);
        if (isHost) await touchHost(party.id);
        announce();
      },
      cancel() {
        close();
      },
    });

    return new NextResponse(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  });
}
