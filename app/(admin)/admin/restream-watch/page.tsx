import { AdminGuard } from "@/components/admin/admin-guard";
import { RestreamWatchPage } from "@/components/admin/restream-watch-page";

export default function AdminRestreamWatchRoute() {
  return (
    <div className="p-6 lg:p-8">
      <AdminGuard capability="broadcast">
        <RestreamWatchPage />
      </AdminGuard>
    </div>
  );
}
