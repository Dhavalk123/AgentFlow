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
    <div className="min-h-screen bg-[#F6F7FB] text-[#1E293B] flex flex-col relative overflow-x-clip">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-gradient-to-b from-[#EDE9FE]/55 via-[#DBEAFE]/25 to-transparent"
      />

      <header className="relative z-10 flex items-center justify-between px-4 py-3.5 sm:px-6 border-b border-[#E2E8F0] bg-[#FFFFFF]/90 backdrop-blur-md">
        <BrandMark />
        <BackendHealthBadge />
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-8 sm:px-6">
        <div className="w-full max-w-md space-y-5">
          <div className="relative overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-6 sm:p-8 shadow-[0_18px_40px_-14px_rgba(15,23,42,0.1)] space-y-6">
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#635BDB] via-[#8B5CF6] to-[#0284C7]"
            />
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[#DDD6FE] bg-[#EDE9FE] px-2.5 py-0.5 text-[11px] font-semibold text-[#5145CD]">
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span>Private AI Workspace</span>
              </div>
              <h1 className="text-xl font-semibold tracking-tight text-[#1E293B]">{title}</h1>
              <p className="text-sm text-[#64748B] leading-relaxed">{subtitle}</p>
            </div>

            {children}

            {footer ? (
              <div className="pt-4 border-t border-[#E2E8F0] text-sm text-[#64748B]">
                {footer}
              </div>
            ) : null}
          </div>

          <p className="text-center text-xs text-[#64748B]">
            Workflows, Knowledge Bases, and activity logs are isolated per user account.
          </p>
        </div>
      </main>
    </div>
  );
}
