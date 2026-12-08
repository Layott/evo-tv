import { AdminGuard } from "@/components/admin/admin-guard";
import { PlayoutLibraryPage } from "@/components/admin/playout-library-page";

export default function AdminMediaLibraryRoute() {
  return (
    <div className="p-6 lg:p-8">
      <AdminGuard capability="editorial">
        <PlayoutLibraryPage />
      </AdminGuard>
    </div>
  );
}
