import { describe, it, expect } from 'vitest';
import { ConversationMemory } from './ConversationMemory';
import type { ChatMessageItem } from '../../store/useTaxStore';

describe('ConversationMemory.formatForAPI', () => {
  it('caps MAX_MESSAGE_CHARS at 4000 to match the server limit', () => {
    expect(ConversationMemory.MAX_HISTORY).toBe(30);
    expect(ConversationMemory.MAX_MESSAGE_CHARS).toBe(4000);
  });

  it('truncates a 5,000-character assistant reply to the first 4,000 characters while keeping following turns', () => {
    const longReply = 'A'.repeat(2000) + 'B'.repeat(2000) + 'C'.repeat(1000);
    expect(longReply).toHaveLength(5000);

    const history: ChatMessageItem[] = [
      { role: 'user', content: 'How can I save more tax?' },
      { role: 'assistant', content: longReply },
      { role: 'user', content: 'Should I switch regimes?' },
    ];

    const result = ConversationMemory.formatForAPI(history);

    expect(result).toHaveLength(3);
    for (const msg of result) {
      expect(msg.content.length).toBeLessThanOrEqual(4000);
    }
    expect(result[1].role).toBe('assistant');
    expect(result[1].content).toBe(longReply.slice(0, 4000));
    expect(result[1].content).toHaveLength(4000);
    expect(result[2]).toEqual({ role: 'user', content: 'Should I switch regimes?' });
  });

  it('truncates a 40-message alternating history to at most 30 messages starting with a user turn', () => {
    const userFirstHistory: ChatMessageItem[] = Array.from({ length: 40 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Turn ${i}`,
    }));

    const userFirstResult = ConversationMemory.formatForAPI(userFirstHistory);
    expect(userFirstResult.length).toBeLessThanOrEqual(30);
    expect(userFirstResult).toHaveLength(30);
    expect(userFirstResult[0].role).toBe('user');
    expect(userFirstResult[0].content).toBe('Turn 10');
    expect(userFirstResult[userFirstResult.length - 1].content).toBe('Turn 39');

    const assistantFirstHistory: ChatMessageItem[] = Array.from({ length: 40 }, (_, i) => ({
      role: i % 2 === 0 ? 'assistant' : 'user',
      content: `Turn ${i}`,
    }));

    const assistantFirstResult = ConversationMemory.formatForAPI(assistantFirstHistory);
    expect(assistantFirstResult.length).toBeLessThanOrEqual(30);
    expect(assistantFirstResult).toHaveLength(29);
    expect(assistantFirstResult[0].role).toBe('user');
    expect(assistantFirstResult[0].content).toBe('Turn 11');
  });

  it('passes short messages through unchanged while dropping leading assistant turns', () => {
    const shortHistory: ChatMessageItem[] = [
      { role: 'user', content: 'What is Section 80C?' },
      { role: 'assistant', content: 'Section 80C covers deductions up to Rs 1.5 lakh.' },
      { role: 'user', content: 'Does ELSS qualify?' },
    ];

    expect(ConversationMemory.formatForAPI(shortHistory)).toEqual(shortHistory);

    const exactBoundary = 'Z'.repeat(4000);
    const withLeadingAssistant: ChatMessageItem[] = [
      { role: 'assistant', content: 'Welcome to TaxSense!' },
      { role: 'user', content: exactBoundary },
    ];

    expect(ConversationMemory.formatForAPI(withLeadingAssistant)).toEqual([
      { role: 'user', content: exactBoundary },
    ]);
  });
});
