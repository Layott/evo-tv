"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Users } from "@/components/icons";
import { listTiers } from "@/lib/client";
import { startParty } from "@/lib/parties/client";
import { partyPath, type TargetType } from "@/lib/parties/model";

/**
 * "Watch together". Hidden from a signed-out visitor, who cannot use it (R26). A member on Premium Plus gets a new
 * party; anyone else gets told what it needs, and is offered a plan only while that plan is on sale.
 */
export function WatchTogetherButton({ targetType, targetId }: { targetType: TargetType; targetId: string }) {
  const { user, ready, canHostParty } = useAuth();
  const router = useRouter();
  const [starting, setStarting] = React.useState(false);
  const [prompt, setPrompt] = React.useState(false);

  if (!ready || !user) return null;

  const onClick = async () => {
    if (!canHostParty) {
      setPrompt(true);
      return;
    }
    setStarting(true);
    try {
      const { token } = await startParty(targetType, targetId);
      router.push(partyPath(token));
    } catch (err) {
      setStarting(false);
      toast.error(err instanceof Error ? err.message : "Could not start the party. Try again.");
    }
  };

  return (
    <>
      <Button variant="secondary" onClick={onClick} disabled={starting} className="h-11">
        <Users className="size-4" />
        {starting ? "Starting your party" : "Watch together"}
      </Button>
      {prompt ? <PlusPrompt onClose={() => setPrompt(false)} /> : null}
    </>
  );
}

function PlusPrompt({ onClose }: { onClose: () => void }) {
  const tiers = useQuery({ queryKey: ["tiers"], queryFn: () => listTiers() });
  const plus = tiers.data?.find((t) => t.id === "plus");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="border-0 bg-card text-foreground">
        <DialogHeader>
          <DialogTitle>Hosting needs Premium Plus</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            A Premium Plus member starts the party and up to 20 people watch in step. Anyone signed in can join with
            the invite link.
            {tiers.data && !plus?.onSale ? " Premium Plus is coming. There is nothing to buy yet." : ""}
          </DialogDescription>
        </DialogHeader>
        {plus?.onSale ? (
          <Button asChild className="h-12 w-full">
            <Link href="/upgrade">See Premium Plus</Link>
          </Button>
        ) : (
          <Button className="h-12 w-full" onClick={onClose}>
            Got it
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
