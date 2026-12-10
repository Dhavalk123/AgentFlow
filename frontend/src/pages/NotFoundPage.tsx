import { ArrowLeft, Compass } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { buttonStyles, EmptyState, PageHeader, StatusIndicator } from '../components/ui';

export function NotFoundPage() {
  const { pathname } = useLocation();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Page Not Found"
        description="The requested workspace route is not registered."
        badge={<StatusIndicator status="warning" label="HTTP 404" showDot={false} />}
      />

      <EmptyState
        icon={<Compass className="h-5 w-5 text-[#818cf8]" aria-hidden="true" />}
        title="Workspace route not found"
        description={`No view is registered for "${pathname}". Select a module from the sidebar or return to Overview.`}
        action={
          <Link
            to="/"
            className={buttonStyles({ variant: 'primary', size: 'md' })}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Return to Overview
          </Link>
        }
      />
    </div>
  );
}
