import type { ChatMessageItem } from '../../store/useTaxStore';

export class ConversationMemory {
  /**
   * Formats the local chat history into the structure expected by the Gemini API
   */
  // Must stay <= MAX_MESSAGES in api/chat.ts, which rejects longer payloads.
  // Older turns are dropped from the front; the system prompt carries the
  // user's tax context separately, so nothing load-bearing is lost.
  static readonly MAX_HISTORY = 30;
  // Must match MAX_MESSAGE_CHARS in api/chat.ts, which rejects longer messages.
  static readonly MAX_MESSAGE_CHARS = 4000;

  static formatForAPI(history: ChatMessageItem[]): Array<{ role: string; content: string }> {
    const recent = history.slice(-ConversationMemory.MAX_HISTORY);

    // Filter out the initial welcome message or any leading assistant messages
    // to ensure the conversation history sent to Gemini starts with a user turn.
    let startIndex = 0;
    while (startIndex < recent.length && recent[startIndex].role === 'assistant') {
      startIndex++;
    }

    return recent.slice(startIndex).map(msg => ({
      role: msg.role === 'assistant' ? 'assistant' : 'user',
      content:
        typeof msg.content === 'string'
          ? msg.content.slice(0, ConversationMemory.MAX_MESSAGE_CHARS)
          : '',
    }));
  }
}
