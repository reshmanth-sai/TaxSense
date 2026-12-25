// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { uploadViewState } from './DocumentVault';
import type { TaxStoreState } from '../store/useTaxStore';

type IngestionState = TaxStoreState['ingestionState'];

describe('uploadViewState', () => {
  it('maps COMPLETED to completed', () => {
    const completedState: IngestionState = 'COMPLETED';
    expect(uploadViewState(completedState)).toBe('completed');
  });

  it('maps IDLE and ERROR to empty so the drop zone is usable for retry', () => {
    const emptyStates: IngestionState[] = ['IDLE', 'ERROR'];
    for (const state of emptyStates) {
      expect(uploadViewState(state)).toBe('empty');
    }
  });

  const uploadingStates: IngestionState[] = [
    'UPLOADING',
    'OCR',
    'EXTRACTING',
    'VERIFYING',
    'GENERATING_RETURN',
  ];

  for (const state of uploadingStates) {
    it(`maps ${state} to uploading`, () => {
      expect(uploadViewState(state)).toBe('uploading');
    });
  }
});
