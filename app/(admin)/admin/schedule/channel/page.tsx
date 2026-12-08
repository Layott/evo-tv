import { PLAYOUT_PLANNING } from "@/lib/auth/capabilities";
import { AdminGuard } from "@/components/admin/admin-guard";
import { PlayoutSchedulePage } from "@/components/admin/playout-schedule-page";

export default function AdminChannelScheduleRoute() {
  return (
    <div className="p-6 lg:p-8">
      <AdminGuard capability={PLAYOUT_PLANNING}>
        <PlayoutSchedulePage />
      </AdminGuard>
    </div>
  );
}
