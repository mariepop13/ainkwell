import { afterEach, describe, expect, it, vi } from 'vitest';

import { readSceneDraft, writeSceneDraft } from '@/hooks/scene-draft-storage';

const identity = { projectId: 'project-1', sceneId: 'scene-1' };
const baseUpdatedAt = '2026-12-30T14:00:00.000Z';
const base = { content: 'Saved', synopsis: '', status: 'draft' as const, beats: [] };
const entry = { base, draft: { ...base, content: 'Pending' }, baseUpdatedAt };

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('scene draft storage', () => {
  it('falls back to session storage on quota errors', () => {
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Full storage', 'QuotaExceededError');
    });

    expect(writeSceneDraft(identity, entry, true)).toBe(true);
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(1);
    expect(readSceneDraft(identity, base, baseUpdatedAt)).toEqual(entry);
  });

  it('scopes staged edits to both project and scene', () => {
    writeSceneDraft(identity, entry, true);

    expect(readSceneDraft({ ...identity, projectId: 'project-2' }, base, baseUpdatedAt)).toBeNull();
    expect(readSceneDraft({ ...identity, sceneId: 'scene-2' }, base, baseUpdatedAt)).toBeNull();
    expect(readSceneDraft(identity, base, baseUpdatedAt)).toEqual(entry);
  });

  it('rejects an older revision even when the saved content has returned to its original value', () => {
    writeSceneDraft(identity, entry, true);

    expect(readSceneDraft(identity, base, '2026-12-30T14:01:00.000Z')).toBeNull();
    expect(window.localStorage.length).toBe(0);
  });

  it('keeps another editor’s pending text based on the newly saved revision', () => {
    writeSceneDraft(identity, entry, true);

    writeSceneDraft(identity, { ...entry, draft: base }, false);

    expect(readSceneDraft(identity, base, baseUpdatedAt)).toEqual(entry);
  });
});
