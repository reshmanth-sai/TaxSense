// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sanitizeWorkspacePayload } from '../../services/db/authRepository';
import { workspaceSnapshot } from './CloudWorkspaceSync';
import {
  defaultChatHistory,
  defaultConfirmedDeductions,
  defaultIncomeProfile,
  defaultUploadedFiles,
  emptyTaxProfiles,
  MAX_FILING_HISTORY,
  useTaxStore,
  type ChatMessageItem,
  type FilingHistoryItem,
} from '../store/useTaxStore';

function makeFilingItem(index: number): FilingHistoryItem {
  return {
    id: `TXS-${100000 + index}`,
    date: '15 Jul 2026',
    grossSalary: 2_400_000,
    totalDeductions: 405_000,
    netTaxPaid: 195_000,
    recommendedRegime: index % 2 === 0 ? 'OLD' : 'NEW',
    formType: 'ITR-1',
  };
}

function resetTaxStore() {
  useTaxStore.setState({
    incomeProfile: { ...defaultIncomeProfile },
    confirmedDeductions: { ...defaultConfirmedDeductions },
    chatHistory: [...defaultChatHistory],
    formType: 'ITR-1',
    multiHouse: false,
    foreignAssets: false,
    filingHistory: [],
    uploadedFiles: [...defaultUploadedFiles],
    taxProfiles: emptyTaxProfiles.map((profile) => ({
      ...profile,
      incomeProfile: { ...profile.incomeProfile },
      confirmedDeductions: { ...profile.confirmedDeductions },
      uploadedFiles: [...profile.uploadedFiles],
    })),
    activeProfileId: 'self',
    user: null,
    authMode: null,
  });
}

describe('workspaceSnapshot and store history limits', () => {
  beforeEach(() => {
    resetTaxStore();
  });

  afterEach(() => {
    resetTaxStore();
  });

  it('caps chatHistory to the newest 100 messages and 16,000 chars per message so sanitizeWorkspacePayload succeeds', () => {
    const longIndex = 550;
    const longContent = `long-msg-${'x'.repeat(20_000 - 9)}`;
    expect(longContent.length).toBe(20_000);

    const chatHistory: ChatMessageItem[] = Array.from({ length: 600 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: i === longIndex ? longContent : `message-${i}`,
    }));

    useTaxStore.setState({ chatHistory });

    const snapshot = workspaceSnapshot(useTaxStore.getState());
    expect(snapshot.chatHistory).toHaveLength(100);
    expect(useTaxStore.getState().chatHistory).toHaveLength(600);

    const sanitized = sanitizeWorkspacePayload(snapshot);
    const sanitizedChat = sanitized.chatHistory as ChatMessageItem[];

    expect(sanitizedChat).toHaveLength(100);
    expect(sanitizedChat[0]).toEqual({ role: 'user', content: 'message-500' });
    expect(sanitizedChat[99]).toEqual({ role: 'assistant', content: 'message-599' });

    const expectedKept = chatHistory.slice(-100).map((msg) => ({
      role: msg.role,
      content: msg.content.slice(0, 16_000),
    }));
    expect(sanitizedChat).toEqual(expectedKept);
    expect(sanitizedChat[longIndex - 500].content).toHaveLength(16_000);
    expect(sanitizedChat[longIndex - 500].role).toBe('user');
  });

  it('rejects adding a 51st filing when 50 already exist, leaving state unchanged, and accepts the 50th when 49 exist', () => {
    expect(MAX_FILING_HISTORY).toBe(50);

    const fiftyFilings = Array.from({ length: MAX_FILING_HISTORY }, (_, i) => makeFilingItem(i));
    useTaxStore.setState({ filingHistory: fiftyFilings });

    const extraFiling = makeFilingItem(50);
    const rejected = useTaxStore.getState().addFilingHistory(extraFiling);
    expect(rejected).toBe(false);
    expect(useTaxStore.getState().filingHistory).toHaveLength(50);
    expect(useTaxStore.getState().filingHistory).toEqual(fiftyFilings);

    const fortyNineFilings = Array.from({ length: MAX_FILING_HISTORY - 1 }, (_, i) => makeFilingItem(i));
    useTaxStore.setState({ filingHistory: fortyNineFilings });

    const fiftiethFiling = makeFilingItem(49);
    const accepted = useTaxStore.getState().addFilingHistory(fiftiethFiling);
    expect(accepted).toBe(true);
    expect(useTaxStore.getState().filingHistory).toHaveLength(50);
    expect(useTaxStore.getState().filingHistory[49]).toEqual(fiftiethFiling);
  });

  it('produces a valid snapshot accepted by sanitizeWorkspacePayload when filingHistory has 50 items', () => {
    const fortyNineFilings = Array.from({ length: MAX_FILING_HISTORY - 1 }, (_, i) => makeFilingItem(i));
    useTaxStore.setState({ filingHistory: fortyNineFilings });

    const added = useTaxStore.getState().addFilingHistory(makeFilingItem(49));
    expect(added).toBe(true);

    const snapshot = workspaceSnapshot(useTaxStore.getState());
    expect(snapshot.filingHistory).toHaveLength(50);

    const sanitized = sanitizeWorkspacePayload(snapshot);
    expect(sanitized.filingHistory).toHaveLength(50);
    expect((sanitized.filingHistory as FilingHistoryItem[])[0].id).toBe('TXS-100000');
    expect((sanitized.filingHistory as FilingHistoryItem[])[49].id).toBe('TXS-100049');
  });
});
