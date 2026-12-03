/**
 * The playground's view mode (Iso | 2D | 3D) as a per-browser preference:
 * localStorage under a versioned key, never in the document (the document
 * schema stays view-agnostic) and not in the per-document camera. A stored
 * value that is not a known mode, or storage that throws (privacy mode),
 * falls back to `iso`.
 */

import { isViewMode, type ViewMode } from '@holodeck/editor-2.5d-react';
import { Store } from '@tanstack/react-store';

export const VIEW_MODE_KEY = 'holodeck-studio:playground-view-mode:v1';
export const DEFAULT_VIEW_MODE: ViewMode = 'iso';

export function parseViewMode(raw: string | null): ViewMode {
  return isViewMode(raw) ? raw : DEFAULT_VIEW_MODE;
}

type Store_ = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * `storage` defaults to `localStorage`, resolved INSIDE the try: the
 * `localStorage` getter itself throws `SecurityError` when storage is blocked,
 * and this runs at module load (the router imports the playground eagerly),
 * so a throw here would take every Studio route down (review of holodeck#353).
 * `null` means "no storage".
 */
export function loadViewMode(storage?: Pick<Storage, 'getItem'> | null): ViewMode {
  try {
    const s = storage === undefined ? (globalThis.localStorage as Store_ | undefined) : storage;
    return parseViewMode(s?.getItem(VIEW_MODE_KEY) ?? null);
  } catch {
    return DEFAULT_VIEW_MODE;
  }
}

export function saveViewMode(mode: ViewMode, storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const s = storage === undefined ? (globalThis.localStorage as Store_ | undefined) : storage;
    s?.setItem(VIEW_MODE_KEY, mode);
  } catch {
    // Not remembering the view is harmless.
  }
}

export const viewModeStore = new Store<ViewMode>(loadViewMode());
viewModeStore.subscribe((state) => saveViewMode(state));

export const setPlaygroundViewMode = (mode: ViewMode) => viewModeStore.setState(() => mode);
