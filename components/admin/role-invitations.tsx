"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  adminListRoleInvitations,
  adminResendRoleInvitation,
  adminRevokeRoleInvitation,
} from "@/lib/client";
import { roleLabel } from "@/lib/auth/role-catalog";
import { formatDate } from "./utils";

export const ROLE_INVITATIONS_KEY = ["admin", "role-invitations"];

/** People who were granted a role before they had an account. */
export function RoleInvitations() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ROLE_INVITATIONS_KEY, queryFn: adminListRoleInvitations });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ROLE_INVITATIONS_KEY });

  const resend = useMutation({
    mutationFn: adminResendRoleInvitation,
    onSuccess: async ({ emailed }) => {
      if (emailed) toast.success("Invitation sent again");
      else toast.error("The email did not send. Try again shortly.");
      await refresh();
    },
    onError: (e: Error) => toast.error(e.message || "Could not resend the invitation"),
  });
  const revoke = useMutation({
    mutationFn: adminRevokeRoleInvitation,
    onSuccess: async () => {
      toast.success("Invitation revoked");
      await refresh();
    },
    onError: (e: Error) => toast.error(e.message || "Could not revoke the invitation"),
  });
  const busy = resend.isPending || revoke.isPending;

  return (
    <section className="space-y-3" aria-labelledby="role-invitations-title">
      <h2 id="role-invitations-title" className="text-base font-semibold text-foreground">
        Pending invitations
      </h2>
      {query.isPending ? (
        <p className="text-sm text-muted-foreground">Loading invitations...</p>
      ) : query.isError ? (
        <p className="text-sm text-red-400" role="alert">
          Invitations did not load. Refresh the page to try again.
        </p>
      ) : query.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No invitations are waiting.</p>
      ) : (
        <ul className="space-y-2">
          {query.data.map((invite) => (
            <li
              key={invite.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-muted/60 px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <div className="break-all text-sm font-medium text-foreground">{invite.email}</div>
                <div className="text-xs text-muted-foreground">
                  {roleLabel(invite.role)}, invited by {invite.invitedBy},{" "}
                  {invite.expired ? "expired" : "expires"} {formatDate(invite.expiresAt)}
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11"
                  disabled={busy}
                  onClick={() => resend.mutate(invite.id)}
                >
                  Resend
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-11"
                  disabled={busy}
                  onClick={() => revoke.mutate(invite.id)}
                >
                  Revoke
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
