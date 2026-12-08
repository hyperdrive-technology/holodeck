import { describe, expect, it } from 'vitest';
import { DEFAULT_VIEW_MODE, loadViewMode, parseViewMode, saveViewMode, setPlaygroundViewMode, VIEW_MODE_KEY, viewModeStore } from './view-mode-pref';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
}

describe('playground view-mode preference', () => {
  it('parses known modes and falls back to iso for anything else', () => {
    expect(parseViewMode('3d')).toBe('3d');
    expect(parseViewMode('2d')).toBe('2d');
    expect(parseViewMode('iso')).toBe('iso');
    expect(parseViewMode(null)).toBe(DEFAULT_VIEW_MODE);
    expect(parseViewMode('2.5d')).toBe('iso');
    expect(parseViewMode('"3d"')).toBe('iso');
  });

  it('round-trips through storage under a versioned key', () => {
    const storage = memoryStorage();
    saveViewMode('3d', storage);
    expect(storage.data.get(VIEW_MODE_KEY)).toBe('3d');
    expect(loadViewMode(storage)).toBe('3d');
  });

  it('survives storage that throws (privacy mode) or is missing', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(loadViewMode(broken)).toBe('iso');
    expect(() => saveViewMode('2d', broken)).not.toThrow();
    expect(loadViewMode(null)).toBe('iso');
    expect(() => saveViewMode('3d', null)).not.toThrow();
  });

  it('a localStorage getter that throws (blocked storage, SecurityError) falls back instead of throwing', () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    try {
      expect(loadViewMode()).toBe('iso');
      expect(() => saveViewMode('3d')).not.toThrow();
    } finally {
      if (real) Object.defineProperty(globalThis, 'localStorage', real);
    }
  });

  it('the store persists every change', () => {
    setPlaygroundViewMode('3d');
    expect(viewModeStore.state).toBe('3d');
    expect(localStorage.getItem(VIEW_MODE_KEY)).toBe('3d');
    setPlaygroundViewMode('iso');
    expect(localStorage.getItem(VIEW_MODE_KEY)).toBe('iso');
  });
});
