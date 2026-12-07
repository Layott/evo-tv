import { Suspense } from "react";

import { AdminGuard } from "@/components/admin/admin-guard";
import { ContentHubPage } from "@/components/admin/content-hub-page";

export default function AdminContentRoute() {
  return (
    <div className="p-6 lg:p-8">
      <AdminGuard capability="editorial">
        <Suspense fallback={null}>
          <ContentHubPage />
        </Suspense>
      </AdminGuard>
    </div>
  );
}
