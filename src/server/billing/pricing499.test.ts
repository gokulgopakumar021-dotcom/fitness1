// @vitest-environment node
// Pricing update: monthly INR 499 (49,900 paise), annual INR 2,999 (299,900 paise), trial unchanged at 3 days.
// Existing subscribers keep the price stored on their row; nothing here migrates anything.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../security/errors';
import { loadBillingConfig, VERIFICATION_DEBIT_PAISE } from './config';
import { createBillingService } from './service';
import { discountedFirstChargePaise, REFERRAL_DISCOUNT_BPS } from './referralDiscount';
import { FakeClock, FakeGateway, FakeStore, TEST_ENV, testBillingConfig } from './testFakes';

const userA = { id: 'user-a', email: 'alice@example.com', emailVerified: true };
const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof ApiError ? e.code : `other:${(e as Error).message}`; } };
function setup(over: Record<string, string> = {}) {
  const clock = new FakeClock();
  const config = testBillingConfig(over);
  const store = new FakeStore(clock);
  const gateway = new FakeGateway(config);
  return { clock, config, store, gateway, svc: createBillingService({ config, store, gateway, now: clock.now }) };
}

describe('server price source (code defaults)', () => {
  it('monthly is INR 499 = 49,900 paise and annual is INR 2,999 = 299,900 paise', () => {
    const c = loadBillingConfig(TEST_ENV);
    expect(c.plans.monthly.amountPaise).toBe(49_900);
    expect(c.plans.annual.amountPaise).toBe(299_900);
    expect(c.plans.monthly.amountPaise / 100).toBe(499);
    expect(c.plans.annual.amountPaise / 100).toBe(2999);
    expect(c.plans.monthly.period).toBe('monthly');
    expect(c.plans.annual.period).toBe('yearly');
  });
  it('the 3-day trial and the INR 5 verification debit are unchanged', () => {
    const c = loadBillingConfig(TEST_ENV);
    expect(c.trialDays).toBe(3);
    expect(VERIFICATION_DEBIT_PAISE).toBe(500);
  });
  it('the old prices are no longer the defaults', () => {
    const c = loadBillingConfig(TEST_ENV);
    expect([c.plans.monthly.amountPaise, c.plans.annual.amountPaise]).not.toContain(39_900);
    expect([c.plans.monthly.amountPaise, c.plans.annual.amountPaise]).not.toContain(149_900);
  });
});

describe('fail-closed against Razorpay plan ids still tied to the old amounts', () => {
  it('refuses a monthly checkout while the configured plan id is still the old INR 399 plan, and creates nothing', async () => {
    const t = setup();
    t.gateway.plans.get('plan_MonthlyTest01')!.item.amount = 39_900;
    expect(await code(t.svc.createSubscription(userA, 'monthly'))).toBe('plan_mismatch');
    expect(t.gateway.created).toHaveLength(0);
    expect(t.store.subs).toHaveLength(0);
  });
  it('refuses an annual checkout while the configured plan id is still the old INR 1,499 plan, and creates nothing', async () => {
    const t = setup();
    t.gateway.plans.get('plan_AnnualTest001')!.item.amount = 149_900;
    expect(await code(t.svc.createSubscription(userA, 'annual'))).toBe('plan_mismatch');
    expect(t.gateway.created).toHaveLength(0);
  });
  it('accepts plans whose Razorpay amounts equal 49,900 and 299,900', async () => {
    const t = setup();
    expect((await t.svc.createSubscription(userA, 'monthly')).amountPaise).toBe(49_900);
    const t2 = setup();
    expect((await t2.svc.createSubscription(userA, 'annual')).amountPaise).toBe(299_900);
  });
});

describe('referral maths at the new price', () => {
  it('discount is 20% off the first monthly charge: INR 499 -> INR 399.20 (39,920 paise), renewals INR 499', async () => {
    expect(REFERRAL_DISCOUNT_BPS).toBe(2000);
    expect(discountedFirstChargePaise(49_900)).toBe(39_920);
    expect(49_900 * REFERRAL_DISCOUNT_BPS / 10_000 / 100).toBeCloseTo(99.8, 10); // nominal 20% = INR 99.80
  });
});

describe('existing subscriptions are not migrated', () => {
  it('a row created at the old price keeps its stored amount after the price change; status shows the new plans only for new checkouts', async () => {
    const clock = new FakeClock();
    const store = new FakeStore(clock);
    const oldCfg = testBillingConfig({ BILLING_PRICE_MONTHLY_PAISE: '39900', BILLING_PRICE_ANNUAL_PAISE: '149900' });
    const oldSvc = createBillingService({ config: oldCfg, store, gateway: new FakeGateway(oldCfg), now: clock.now });
    await oldSvc.createSubscription(userA, 'monthly');
    expect(store.subs[0].amount_paise).toBe(39_900);

    const newCfg = testBillingConfig();
    const newSvc = createBillingService({ config: newCfg, store, gateway: new FakeGateway(newCfg), now: clock.now });
    const s = await newSvc.getStatus(userA);
    expect(store.subs[0].amount_paise).toBe(39_900); // untouched
    expect(s.subscription?.amountPaise).toBe(39_900);
    expect(s.plans.map((p) => [p.key, p.amountPaise])).toEqual([['monthly', 49_900], ['annual', 299_900]]);
  });
});
