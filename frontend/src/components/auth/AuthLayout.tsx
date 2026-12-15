import type { ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { BackendHealthBadge } from '../shared/BackendHealthBadge';
import { BrandMark } from '../shared/BrandMark';

export interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function AuthLayout({ title, subtitle, children, footer }: AuthLayoutProps) {
  return (
    <div className="min-h-screen bg-[#0b1120] text-[#e2e8f0] flex flex-col">
      <header className="flex items-center justify-between px-4 py-4 sm:px-6 border-b border-[rgba(148,163,184,0.12)] bg-[#0f172a]/80">
        <BrandMark />
        <BackendHealthBadge />
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8 sm:px-6">
        <div className="w-full max-w-md space-y-6">
          <div className="rounded-xl border border-[rgba(148,163,184,0.18)] bg-[#0f172a] p-6 sm:p-7 shadow-2xl space-y-6">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(129,140,248,0.28)] bg-[rgba(129,140,248,0.1)] px-2.5 py-0.5 text-[11px] font-medium text-[#a5b4fc]">
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span>Private AI Workspace</span>
              </div>
              <h1 className="text-xl font-semibold tracking-tight text-[#f8fafc]">{title}</h1>
              <p className="text-sm text-[#94a3b8]">{subtitle}</p>
            </div>

            {children}

            {footer ? (
              <div className="pt-4 border-t border-[rgba(148,163,184,0.14)] text-sm text-[#94a3b8]">
                {footer}
              </div>
            ) : null}
          </div>

          <p className="text-center text-xs text-[#64748b]">
            All workflows, knowledge bases, and execution logs are isolated per user account.
          </p>
        </div>
      </main>
    </div>
  );
}
