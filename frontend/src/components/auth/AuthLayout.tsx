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
    <div className="min-h-screen bg-gradient-to-br from-[#F6F7FB] via-[#F6F7FB] to-[#EDE9FE]/50 text-[#1E293B] flex flex-col">
      <header className="flex items-center justify-between px-4 py-4 sm:px-6 border-b border-[#E2E8F0] bg-[#FFFFFF]/88 backdrop-blur-md">
        <BrandMark />
        <BackendHealthBadge />
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8 sm:px-6">
        <div className="w-full max-w-md space-y-6">
          <div className="rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-6 sm:p-7 shadow-[0_18px_40px_-14px_rgba(15,23,42,0.1)] space-y-6">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[#DDD6FE] bg-[#EDE9FE] px-2.5 py-0.5 text-[11px] font-medium text-[#5145CD]">
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span>Private AI Workspace</span>
              </div>
              <h1 className="text-xl font-semibold tracking-tight text-[#1E293B]">{title}</h1>
              <p className="text-sm text-[#64748B]">{subtitle}</p>
            </div>

            {children}

            {footer ? (
              <div className="pt-4 border-t border-[#E2E8F0] text-sm text-[#64748B]">
                {footer}
              </div>
            ) : null}
          </div>

          <p className="text-center text-xs text-[#64748B]">
            All workflows, knowledge bases, and execution logs are isolated per user account.
          </p>
        </div>
      </main>
    </div>
  );
}
