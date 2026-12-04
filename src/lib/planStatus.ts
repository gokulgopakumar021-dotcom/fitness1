import type { BillingStatus } from './billingApi';

const shortDate = (iso: string | null | undefined): string | null => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

/**
 * Plain-language plan line for the account menu, read ONLY from the existing billing status (entitlement state and access end).
 * Nothing here is hardcoded per account: no status yet returns null, and an unrecognised state returns null rather than a guess.
 */
export function planStatusLabel(status: BillingStatus | null): string | null {
  if (!status) return null;
  const end = shortDate(status.entitlement.accessEndsAt);
  switch (status.entitlement.state) {
    case 'trialing':
      return end ? `Trial active, ends ${end}` : 'Trial active';
    case 'active':
      return 'Subscription active';
    case 'cancelled_active':
      return end ? `Cancelled, access until ${end}` : 'Cancelled, access continues for now';
    case 'payment_pending':
      return 'Payment pending';
    case 'payment_failed':
      return 'Payment failed';
    case 'trial_expired':
      return 'Trial ended';
    case 'cancelled':
      return 'Subscription cancelled';
    case 'none':
      return 'No active plan';
    default:
      return null;
  }
}
