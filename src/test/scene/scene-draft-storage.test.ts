import { afterEach, describe, expect, it, vi } from 'vitest';

import { readSceneDrafts, writeSceneDraft } from '@/hooks/scene-draft-storage';

const readSceneDraft = (...args: Parameters<typeof readSceneDrafts>) => readSceneDrafts(...args).current;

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
    expect(readSceneDraft(identity, base, baseUpdatedAt)).toEqual(entry);
  });

  it('keeps another editor’s pending text based on the newly saved revision', () => {
    writeSceneDraft(identity, entry, true);

    writeSceneDraft(identity, { ...entry, draft: base }, false);

    expect(readSceneDraft(identity, base, baseUpdatedAt)).toEqual(entry);
  });
});

it('retains the current pending draft when a stale editor writes afterward', () => {
  const current = {
    base: { ...base, content: 'New saved revision' },
    draft: { ...base, content: 'New pending paragraph' },
    baseUpdatedAt: '2026-12-30T14:05:00.000Z',
  };

  writeSceneDraft(identity, current, true);
  writeSceneDraft(identity, entry, true);

  expect(readSceneDraft(identity, current.base, current.baseUpdatedAt)).toEqual(current);
  expect(readSceneDraft(identity, base, baseUpdatedAt)).toEqual(entry);
  writeSceneDraft(identity, { ...entry, draft: base }, false);
  expect(readSceneDraft(identity, current.base, current.baseUpdatedAt)).toEqual(current);
});

it('keeps both pending texts when two editors write against the same revision', () => {
  const second = { ...entry, draft: { ...base, content: 'Other pending paragraph' } };

  writeSceneDraft(identity, entry, true, 'editor-one');
  writeSceneDraft(identity, second, true, 'editor-two');

  const recovered = readSceneDrafts(identity, base, baseUpdatedAt);
  expect(recovered.current).toBeNull();
  expect(recovered.alternatives.map(copy => copy.content)).toEqual(
    expect.arrayContaining(['Pending', 'Other pending paragraph']),
  );
});

it('stages drafts when the browser does not expose randomUUID', async () => {
  vi.resetModules();
  vi.stubGlobal('crypto', {});
  try {
    const storage = await import('@/hooks/scene-draft-storage');

    expect(storage.writeSceneDraft(identity, entry, true)).toBe(true);
    expect(storage.readSceneDrafts(identity, base, baseUpdatedAt).current).toEqual(entry);
  } finally {
    vi.unstubAllGlobals();
  }
});
