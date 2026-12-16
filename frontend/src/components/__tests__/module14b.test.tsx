import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ApiError } from '../../api/client';
import { describeFriendlyBackendError } from '../../lib/executionUtils';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';

describe('Module 14B: Concurrency 429 Messaging & FriendlyErrorCard', () => {
  it('distinguishes per-user concurrency, global concurrency, rate limit, and Gemini 429 codes', () => {
    const userCap = describeFriendlyBackendError(
      new ApiError({
        message: 'Too many concurrent AI requests.',
        status: 429,
        code: 'AI_CONCURRENCY_LIMIT',
      }),
      'Agent Execution',
    );
    expect(userCap.title).toBe('Too many concurrent AI tasks');
    expect(userCap.friendlyMessage).toMatch(/maximum number of active AI requests/i);
    expect(userCap.technicalCode).toBe('AI_CONCURRENCY_LIMIT');

    const globalCap = describeFriendlyBackendError(
      new ApiError({
        message: 'Server at peak capacity.',
        status: 429,
        code: 'SYSTEM_CONCURRENCY_LIMIT',
      }),
      'Workflow Execution',
    );
    expect(globalCap.title).toBe('Server AI capacity busy');
    expect(globalCap.technicalCode).toBe('SYSTEM_CONCURRENCY_LIMIT');

    const rpmCap = describeFriendlyBackendError(
      new ApiError({
        message: 'Rate limit exceeded.',
        status: 429,
        code: 'RATE_LIMITED',
      }),
      'AI Workbench',
    );
    expect(rpmCap.title).toBe('Request rate limit reached');

    const geminiCap = describeFriendlyBackendError(
      new ApiError({
        message: 'Quota exhausted.',
        status: 429,
        code: 'RATE_LIMIT',
      }),
      'AI Workbench',
    );
    expect(geminiCap.title).toBe('AI rate limit reached');
  });

  it('renders user-friendly concurrency 429 banner cleanly via FriendlyErrorCard', () => {
    render(
      <FriendlyErrorCard
        error={
          new ApiError({
            message: 'Too many concurrent AI requests.',
            status: 429,
            code: 'AI_CONCURRENCY_LIMIT',
          })
        }
        resourceLabel="Agent Execution"
      />,
    );

    expect(screen.getByText('Too many concurrent AI tasks')).toBeInTheDocument();
    expect(screen.getByText(/maximum number of active AI requests/i)).toBeInTheDocument();
  });
});
