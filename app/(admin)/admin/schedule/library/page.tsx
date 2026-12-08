import { PLAYOUT_PLANNING } from "@/lib/auth/capabilities";
import { AdminGuard } from "@/components/admin/admin-guard";
import { PlayoutLibraryPage } from "@/components/admin/playout-library-page";

export default function AdminMediaLibraryRoute() {
  return (
    <div className="p-6 lg:p-8">
      <AdminGuard capability={PLAYOUT_PLANNING}>
        <PlayoutLibraryPage />
      </AdminGuard>
    </div>
  );
}
