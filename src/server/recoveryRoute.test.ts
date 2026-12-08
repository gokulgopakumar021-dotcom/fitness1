// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const generate = vi.hoisted(() => vi.fn());
vi.mock('@google/genai', () => ({ GoogleGenAI: class { models = { generateContent: generate }; } }));

import { createApp } from '../../server';
import { fakeToken, listen, mockVerifier, testConfig } from './security/testUtils';
import { VALID } from './security/aiRequestFixtures';

let srv: Awaited<ReturnType<typeof listen>>;
const good = () => structuredClone(VALID['POST /ai-recovery-insights']) as any;
const post = (body: unknown) => fetch(`${srv.base}/api/ai-recovery-insights`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fakeToken()}` },
  body: JSON.stringify(body)
});

describe('/api/ai-recovery-insights evidence checks', () => {
  beforeEach(async () => {
    process.env.GEMINI_API_KEY = 'test-key-not-real';
    generate.mockReset();
    generate.mockResolvedValue({ text: '{"suggestions":["Rest."]}' });
    srv = await listen(createApp({ verifyToken: mockVerifier, config: testConfig({ rateUserPerMin: 10_000, rateIpPerMin: 10_000 }) }));
  });
  afterEach(() => srv.close());

  it.each([
    ['no readiness', (b: any) => delete b.readiness],
    ['unavailable readiness', (b: any) => (b.readiness.available = false)],
    ['contradictory readiness', (b: any) => (b.readiness.consecutiveTrainingDays = 5)],
    ['no sessions', (b: any) => (b.sessions = [])],
    ['no sets', (b: any) => (b.sessions[0].exercises[0].sets = [])],
    ['missing weight', (b: any) => delete b.sessions[0].exercises[0].sets[0].weight],
    ['string reps', (b: any) => (b.sessions[0].exercises[0].sets[0].reps = '8')],
    ['warm-up marker', (b: any) => (b.sessions[0].exercises[0].sets[0].type = 'warmup')],
    ['impossible calendar date', (b: any) => (b.sessions[0].date = '2026-02-30')],
    ['null exercise', (b: any) => (b.sessions[0].exercises = [null])]
  ])('rejects %s before calling the AI', async (_label, damage) => {
    const body = good();
    damage(body);
    expect((await post(body)).status).toBe(400);
    expect(generate).not.toHaveBeenCalled();
  });
  it('keeps client wording out of the prompt', async () => {
    const body = good();
    Object.assign(body.readiness, { label: 'FORGED', explanation: 'FORGED', limitations: ['FORGED'] });
    expect((await post(body)).status).toBe(200);
    expect(JSON.stringify(generate.mock.calls[0][0])).not.toContain('FORGED');
  });
});
