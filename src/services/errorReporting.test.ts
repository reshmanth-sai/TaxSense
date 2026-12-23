import { describe, expect, it } from 'vitest';
import { toSafeReport } from './errorReporting';

const event = (type: string, value: string) =>
  ({
    type: undefined,
    event_id: 'e1',
    timestamp: 1,
    platform: 'javascript',
    level: 'error',
    environment: 'production',
    message: 'chat: my salary is 1234567',
    user: { email: 'asha@example.com', ip_address: '1.2.3.4' },
    request: { url: 'https://x.test/vault?name=Asha', headers: { Cookie: 'session=1' } },
    breadcrumbs: [{ message: 'Asha Rao typed 1234567' }],
    extra: { state: 'ABCDE1234F' },
    contexts: { react: { componentStack: 'Asha Rao' } },
    exception: {
      values: [
        {
          type,
          value,
          stacktrace: {
            frames: [
              { filename: 'https://x.test/assets/index-a1.js?u=Asha', function: 'save', lineno: 3, colno: 9, vars: { pan: 'ABCDE1234F' }, context_line: 'Asha Rao' },
            ],
          },
        },
      ],
    },
  }) as any;

describe('toSafeReport', () => {
  it('keeps what is needed to find the bug', () => {
    expect(toSafeReport(event('TypeError', 'x.map is not a function'))).toEqual({
      type: undefined,
      event_id: 'e1',
      timestamp: 1,
      platform: 'javascript',
      level: 'error',
      environment: 'production',
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'x.map is not a function',
            stacktrace: { frames: [{ filename: 'https://x.test/assets/index-a1.js', function: 'save', lineno: 3, colno: 9 }] },
          },
        ],
      },
    });
  });

  it.each([
    ['TypeError', `Cannot create property 'a' on string 'Asha O'Neil ABCDE1234F'`],
    ['TypeError', 'Cannot read 12,34,567 of undefined'],
    ['SyntaxError', 'Unexpected token A, Asha Rao earns 1234567 is not valid JSON'],
    ['Error', 'Could not save Asha Rao, ABCDE1234F, asha@example.com, salary 1234567'],
    ['UnhandledRejection', 'Non-Error promise rejection captured with value: Asha Rao'],
  ])('sends no name, PAN, email or amount from a %s', (type, value) => {
    const sent = JSON.stringify(toSafeReport(event(type, value)));
    expect(sent).not.toMatch(/Asha|Neil|Rao|ABCDE|1234F|example\.com|12,34|34567|1\.2\.3\.4|session=/);
    expect(sent).toContain(type);
  });
});
