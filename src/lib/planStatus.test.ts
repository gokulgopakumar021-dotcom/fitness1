import { describe, expect, it } from 'vitest';
import { planStatusLabel } from './planStatus';
import type { BillingStatus } from './billingApi';

const status = (state: string, accessEndsAt: string | null = null): BillingStatus =>
  ({
    enforcement: 'on',
    emailVerified: true,
    trial: { eligible: true, days: 3, firstChargePreviewAt: null, verificationDebit: { amountPaise: 0, refundedAutomatically: false } },
    plans: [],
    entitlement: { state, hasAccess: state === 'active', accessEndsAt },
    subscription: null
  }) as BillingStatus;

describe('planStatusLabel', () => {
  it('returns null until a real status is known (nothing is invented)', () => {
    expect(planStatusLabel(null)).toBeNull();
  });
  it('reads each known entitlement state', () => {
    expect(planStatusLabel(status('active'))).toBe('Subscription active');
    expect(planStatusLabel(status('none'))).toBe('No active plan');
    expect(planStatusLabel(status('trial_expired'))).toBe('Trial ended');
    expect(planStatusLabel(status('payment_failed'))).toBe('Payment failed');
    expect(planStatusLabel(status('payment_pending'))).toBe('Payment pending');
    expect(planStatusLabel(status('cancelled'))).toBe('Subscription cancelled');
  });
  it('shows the end date only when the status carries one', () => {
    expect(planStatusLabel(status('trialing'))).toBe('Trial active');
    expect(planStatusLabel(status('trialing', '2026-12-10T00:00:00.000Z'))).toMatch(/^Trial active, ends .*2026/);
    expect(planStatusLabel(status('cancelled_active', '2026-12-10T00:00:00.000Z'))).toMatch(/^Cancelled, access until .*2026/);
  });
  it('returns null for a state it does not recognise rather than guessing', () => {
    expect(planStatusLabel(status('something_new'))).toBeNull();
  });
});
