// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { nextFocusIndex, pickInitialFocus, shouldHandleStageKey } from './useDialog';

describe('nextFocusIndex', () => {
  it('wraps forward from the last item to 0', () => {
    expect(nextFocusIndex(3, 2, false)).toBe(0);
  });

  it('advances forward within bounds', () => {
    expect(nextFocusIndex(3, 0, false)).toBe(1);
    expect(nextFocusIndex(3, 1, false)).toBe(2);
  });

  it('wraps backward from 0 to count - 1', () => {
    expect(nextFocusIndex(3, 0, true)).toBe(2);
  });

  it('moves backward within bounds', () => {
    expect(nextFocusIndex(3, 2, true)).toBe(1);
    expect(nextFocusIndex(3, 1, true)).toBe(0);
  });

  it('enters from -1 at 0 on Tab and count - 1 on Shift+Tab', () => {
    expect(nextFocusIndex(3, -1, false)).toBe(0);
    expect(nextFocusIndex(3, -1, true)).toBe(2);
  });

  it('returns -1 when count is 0 or negative', () => {
    expect(nextFocusIndex(0, -1, false)).toBe(-1);
    expect(nextFocusIndex(0, 0, true)).toBe(-1);
    expect(nextFocusIndex(-1, 0, false)).toBe(-1);
  });
});

describe('shouldHandleStageKey', () => {
  const bodyTarget = { tagName: 'BODY', isContentEditable: false };

  it('returns true for a plain key on BODY when no dialog is open', () => {
    expect(
      shouldHandleStageKey(
        { metaKey: false, ctrlKey: false, altKey: false, target: bodyTarget },
        false
      )
    ).toBe(true);
  });

  it('returns false when a dialog is open', () => {
    expect(
      shouldHandleStageKey(
        { metaKey: false, ctrlKey: false, altKey: false, target: bodyTarget },
        true
      )
    ).toBe(false);
  });

  it('returns false when metaKey, ctrlKey, or altKey is held', () => {
    expect(
      shouldHandleStageKey(
        { metaKey: true, ctrlKey: false, altKey: false, target: bodyTarget },
        false
      )
    ).toBe(false);
    expect(
      shouldHandleStageKey(
        { metaKey: false, ctrlKey: true, altKey: false, target: bodyTarget },
        false
      )
    ).toBe(false);
    expect(
      shouldHandleStageKey(
        { metaKey: false, ctrlKey: false, altKey: true, target: bodyTarget },
        false
      )
    ).toBe(false);
  });

  it('returns false when target is SELECT, INPUT, TEXTAREA, or contentEditable', () => {
    expect(
      shouldHandleStageKey(
        { metaKey: false, ctrlKey: false, altKey: false, target: { tagName: 'SELECT', isContentEditable: false } },
        false
      )
    ).toBe(false);
    expect(
      shouldHandleStageKey(
        { metaKey: false, ctrlKey: false, altKey: false, target: { tagName: 'INPUT', isContentEditable: false } },
        false
      )
    ).toBe(false);
    expect(
      shouldHandleStageKey(
        { metaKey: false, ctrlKey: false, altKey: false, target: { tagName: 'TEXTAREA', isContentEditable: false } },
        false
      )
    ).toBe(false);
    expect(
      shouldHandleStageKey(
        { metaKey: false, ctrlKey: false, altKey: false, target: { tagName: 'DIV', isContentEditable: true } },
        false
      )
    ).toBe(false);
  });
});

describe('pickInitialFocus', () => {
  it('returns -1 when candidates is empty', () => {
    expect(pickInitialFocus([])).toBe(-1);
  });

  it('returns 0 when no candidate has autofocus', () => {
    expect(
      pickInitialFocus([{ autofocus: false }, { autofocus: false }])
    ).toBe(0);
  });

  it('returns the index of the first autofocus candidate', () => {
    expect(
      pickInitialFocus([
        { autofocus: false },
        { autofocus: true },
        { autofocus: true },
      ])
    ).toBe(1);
  });

  it('returns 0 when the first candidate has autofocus', () => {
    expect(
      pickInitialFocus([{ autofocus: true }, { autofocus: false }])
    ).toBe(0);
  });
});
