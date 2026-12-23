// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const { streamMock } = vi.hoisted(() => ({ streamMock: vi.fn() }));

vi.mock('../../services/security/http', () => ({
  runApiSecurityGate: async () => ({ ok: true, requestId: 'r', correlationId: 'c' }),
  sendJson: vi.fn(),
}));
vi.mock('../../services/ai/googleClient', async (original) => ({
  ...(await original<typeof import('../../services/ai/googleClient')>()),
  generateContentStreamWithLogging: streamMock,
}));

import chatHandler from '../../api/chat';

const context = {
  grossSalary: 1, tdsDeducted: 0, otherIncome: 0, deductions: {}, formType: 'ITR-1', hasCapitalGains: false,
  uploadedFilesCount: 0, currentStep: 'CHAT_QA', oldRegimeTax: 0, newRegimeTax: 0, recommendedRegime: 'NEW', savings: 0,
};

async function chat(finishReason: string) {
  streamMock.mockResolvedValue((async function* () {
    yield { text: 'Half an ans', candidates: [{ finishReason }] };
  })());
  let sent = '';
  const res = { setHeader() {}, flushHeaders() {}, on() {}, once() {}, write: (s: string) => { sent += s; }, end() {} };
  await chatHandler({ body: { messages: [{ role: 'user', content: 'Hi' }], context } } as any, res as any);
  return sent;
}

describe('chat reply length', () => {
  it('caps the reply', async () => {
    await chat('STOP');
    expect(streamMock.mock.calls[0][0].config.maxOutputTokens).toBe(8192);
  });

  it('says so when a reply was cut short, and only then', async () => {
    expect(await chat('MAX_TOKENS')).toMatch(/Half an ans.*cut short.*\[DONE\]/s);
    expect(await chat('STOP')).not.toContain('cut short');
  });
});
