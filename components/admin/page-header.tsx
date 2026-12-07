"use client";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">{title}</h1>
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/**
 * A page header that can be embedded in a tabbed page.
 *
 * Embedded, the title and description belong to the host page (one header for
 * the whole page, following the active tab), so only the page's own actions
 * are kept, as a right-aligned row.
 */
export function SectionHeader({
  embedded,
  title,
  description,
  actions,
}: {
  embedded?: boolean;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  if (!embedded) return <PageHeader title={title} description={description} actions={actions} />;
  if (!actions) return null;
  return <div className="mb-4 flex flex-wrap items-center justify-end gap-2">{actions}</div>;
}
