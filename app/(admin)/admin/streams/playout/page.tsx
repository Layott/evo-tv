import { AdminGuard } from "@/components/admin/admin-guard";
import { PlayoutKeysPage } from "@/components/admin/playout-keys-page";

export default function AdminPlayoutKeysRoute() {
  return (
    <div className="p-6 lg:p-8">
      <AdminGuard capability="broadcast">
        <PlayoutKeysPage />
      </AdminGuard>
    </div>
  );
}
