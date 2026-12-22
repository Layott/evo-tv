import { AdminGuard } from "@/components/admin/admin-guard";
import { DiscountsPage } from "@/components/admin/discounts-page";

export default function AdminDiscountsRoute() {
  return (
    <div className="p-6 lg:p-8">
      <AdminGuard capability="commerce">
        <DiscountsPage />
      </AdminGuard>
    </div>
  );
}
