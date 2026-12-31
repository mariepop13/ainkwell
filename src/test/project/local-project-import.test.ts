import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LocalBibleRepository } from '@/data/bible/local-bible-repository';
import { importProjectToStorage } from '@/data/project/local-project-import';
import { LocalProjectRepository, PROJECT_STORAGE_KEY, workspaceStorageKey } from '@/data/project/local-project-repository';
import { LocalWritingSessionRepository, WRITING_SESSION_STORAGE_KEY } from '@/data/writing-session/local-writing-session-repository';
import type { ProjectExport } from '@/domain/project/types';
import * as utilities from '@/lib/utils';

const importedId = '22222222-2222-4222-8222-222222222222';
const timestamp = '2025-01-01T00:00:00.000Z';
const bibleKey = (id: string) => `ainkwell:projects:${id}:bible:v1`;
const snapshot = () => Object.fromEntries(
  Array.from({ length: window.localStorage.length }, (_, index) => window.localStorage.key(index)!)
    .sort().map((key) => [key, window.localStorage.getItem(key)]),
);

function controlledStorage(): Storage {
  const backing = window.localStorage;
  const storage: Storage = {
    get length() { return backing.length; },
    key: backing.key.bind(backing),
    getItem: backing.getItem.bind(backing),
    setItem: backing.setItem.bind(backing),
    removeItem: backing.removeItem.bind(backing),
    clear: backing.clear.bind(backing),
  };
  vi.spyOn(window, 'localStorage', 'get').mockReturnValue(storage);
  return storage;
}

async function fixture(): Promise<ProjectExport> {
  const repository = new LocalProjectRepository();
  const project = await repository.create({ title: 'Synthetic story', description: '' });
  const [scene] = Object.values(project.scenes);
  await repository.saveScene({
    ...scene, sceneId: scene.id, content: 'Synthetic prose for round trip.', synopsis: 'A meeting.',
    beats: [{ id: 'beat-1', content: 'Ada arrives.', type: 'setup' }],
  });
  const entity = {
    id: 'character-1', projectId: project.id, category: 'character', name: 'Ada',
    summary: '', details: '', tags: [], createdAt: timestamp, updatedAt: timestamp,
  };
  window.localStorage.setItem(bibleKey(project.id), JSON.stringify({
    entities: [entity, { ...entity, id: 'character-2', name: 'Bea' }],
    relationships: [{
      id: 'relationship-1', projectId: project.id, type: 'ally_of', fromEntityId: 'character-1',
      toEntityId: 'character-2', notes: '', createdAt: timestamp, updatedAt: timestamp,
    }],
    sceneLinks: [{
      id: 'link-1', projectId: project.id, sceneId: Object.keys(project.scenes)[0],
      entityId: 'character-1', notes: '', createdAt: timestamp, updatedAt: timestamp,
    }],
  }));
  const sessions = new LocalWritingSessionRepository();
  sessions.saveSession({
    id: 'session-1', projectId: project.id, startedAt: timestamp, endedAt: timestamp,
    durationSeconds: 60, wordsWritten: 20,
  });
  sessions.setDailyGoal({ projectId: project.id, goal: 500 });
  return repository.exportProject(project.id);
}

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('JSON import validation', () => {
  it.each([false, 0, '', { entities: 'invalid' }])('rejects malformed bible %j without writes', async (bible) => {
    const data = await fixture();
    const before = snapshot();
    await expect(new LocalProjectRepository().importProject({ ...data, bible })).rejects.toThrow();
    expect(snapshot()).toEqual(before);
  });

  it.each([false, 0, '', { dailyGoal: -1 }, { dailyGoal: null, sessions: [{}] }])(
    'rejects malformed sessions %j without writes', async (sessions) => {
      const data = await fixture();
      const before = snapshot();
      await expect(new LocalProjectRepository().importProject({ ...data, sessions })).rejects.toThrow();
      expect(snapshot()).toEqual(before);
    },
  );

  it.each(['entities', 'relationships', 'sceneLinks', 'sessions'])('rejects duplicate %s IDs', async (kind) => {
    const data = await fixture();
    const target = (kind === 'sessions' ? data.sessions : data.bible) as Record<string, unknown[]>;
    target[kind].push(target[kind][0]);
    const before = snapshot();
    await expect(new LocalProjectRepository().importProject(data)).rejects.toThrow('duplicate');
    expect(snapshot()).toEqual(before);
  });

  async function expectRejectedWithoutWrites(data: ProjectExport, reason: string) {
    const storage = controlledStorage();
    const write = vi.spyOn(storage, 'setItem');
    const remove = vi.spyOn(storage, 'removeItem');
    await expect(new LocalProjectRepository().importProject(data)).rejects.toThrow(reason);
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  }

  it('rejects two chapter keys sharing one internal ID', async () => {
    const data = await fixture();
    const { chapters, chapterOrder } = data.project;
    const first = chapters[chapterOrder[0]];
    chapters.second = { ...first, sceneOrder: [], wordCount: 0 };
    chapterOrder.push('second');
    await expectRejectedWithoutWrites(data, 'chapter ID');
  });

  it('rejects a unique chapter ID that differs from its key', async () => {
    const data = await fixture();
    data.project.chapters[data.project.chapterOrder[0]].id = 'wrong-id';
    await expectRejectedWithoutWrites(data, 'chapter ID');
  });

  it.each(['fromEntityId', 'toEntityId'])('rejects a relationship with missing %s', async (field) => {
    const data = await fixture();
    const bible = data.bible as { relationships: Record<string, string>[] };
    bible.relationships[0][field] = 'missing';
    await expectRejectedWithoutWrites(data, 'missing entity');
  });

  it.each([
    ['entityId', 'missing entity'],
    ['sceneId', 'missing scene'],
  ])('rejects a Codex link with an orphaned %s before writing', async (field, message) => {
    const data = await fixture();
    const bible = data.bible as { sceneLinks: Record<string, string>[] };
    bible.sceneLinks[0][field] = 'missing';
    await expectRejectedWithoutWrites(data, message);
  });

  it.each(['scene-0', 'scene-4', 'scene-01'])('rejects non-seeded legacy suffix %s', async (suffix) => {
    const data = await fixture();
    const bible = data.bible as { sceneLinks: { sceneId: string }[] };
    bible.sceneLinks[0].sceneId = `${data.project.id}-${suffix}`;
    await expectRejectedWithoutWrites(data, 'missing scene');
  });

  it('rejects a seeded scene reference belonging to another project', async () => {
    const data = await fixture();
    const bible = data.bible as { sceneLinks: { sceneId: string }[] };
    bible.sceneLinks[0].sceneId = `${importedId}-scene-1`;
    await expectRejectedWithoutWrites(data, 'missing scene');
  });

  it('rejects a seeded scene link to a missing Codex entity', async () => {
    const data = await fixture();
    const bible = data.bible as { sceneLinks: { sceneId: string; entityId: string }[] };
    bible.sceneLinks[0].sceneId = `${data.project.id}-scene-1`;
    bible.sceneLinks[0].entityId = 'missing';
    await expectRejectedWithoutWrites(data, 'missing entity');
  });

  it('rejects duplicate scene references', async () => {
    const data = await fixture();
    const [chapter] = Object.values(data.project.chapters);
    chapter.sceneOrder.push(chapter.sceneOrder[0]);
    const before = snapshot();
    await expect(new LocalProjectRepository().importProject(data)).rejects.toThrow();
    expect(snapshot()).toEqual(before);
  });

  it.each(['project', 'bible', 'sessions', 'scenes'])('preserves occupied generated IDs in %s storage', async (kind) => {
    const data = await fixture();
    const { id: sourceId } = data.project;
    const id = kind === 'project' ? sourceId : importedId;
    if (kind !== 'project') window.localStorage.setItem(`ainkwell:projects:${id}:${kind}:v1`, 'existing orphan');
    vi.spyOn(utilities, 'generateProjectId').mockReturnValue(id);
    const before = snapshot();
    await expect(new LocalProjectRepository().importProject(data)).rejects.toThrow('already exists');
    expect(snapshot()).toEqual(before);
  });

  it('preserves corrupt shared session storage without writing anything', async () => {
    const data = await fixture();
    window.localStorage.setItem(WRITING_SESSION_STORAGE_KEY, '{corrupt');
    const before = snapshot();
    await expect(new LocalProjectRepository().importProject(data)).rejects.toThrow();
    expect(snapshot()).toEqual(before);
  });

  it('preserves corrupt existing project storage instead of replacing it', async () => {
    const data = await fixture();
    window.localStorage.setItem(PROJECT_STORAGE_KEY, '{corrupt');
    const before = snapshot();
    await expect(new LocalProjectRepository().importProject(data)).rejects.toThrow();
    expect(snapshot()).toEqual(before);
  });
});

describe('JSON import recovery', () => {
  it.each([1, 2, 3])('restores exact bytes after storage failure at write %i and permits retry', async (failure) => {
    const data = await fixture();
    const before = snapshot();
    const storage = controlledStorage();
    const original = storage.setItem.bind(storage);
    let writes = 0;
    const spy = vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
      writes += 1;
      if (writes === failure) throw new Error('Synthetic storage failure');
      original(key, value);
    });
    await expect(new LocalProjectRepository().importProject(data)).rejects.toThrow('Synthetic storage failure');
    expect(snapshot()).toEqual(before);
    spy.mockRestore();
    await new LocalProjectRepository().importProject(data);
    expect(await new LocalProjectRepository().list()).toHaveLength(2);
  });

  it.each([1, 2, 3])('recovers under a persistent capacity limit at write %i', async (failure) => {
    const data = await fixture();
    vi.spyOn(utilities, 'generateProjectId').mockReturnValue(importedId);
    const before = snapshot();
    const storage = controlledStorage();
    const original = storage.setItem.bind(storage);
    const size = () => Object.entries(snapshot()).reduce((sum, [key, value]) => sum + key.length + value!.length, 0);
    let writes = 0;
    let capacity = Number.POSITIVE_INFINITY;
    vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
      writes += 1;
      if (writes === failure) capacity = size();
      const previous = storage.getItem(key);
      const nextSize = size() - (previous === null ? 0 : key.length + previous.length) + key.length + value.length;
      if (nextSize > capacity) throw new window.DOMException('Quota full', 'QuotaExceededError');
      original(key, value);
    });
    await expect(new LocalProjectRepository().importProject(data)).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(snapshot()).toEqual(before);
  });

  it('removes auxiliary keys after a first import fails with no prior project index', async () => {
    const data = await fixture();
    window.localStorage.clear();
    const storage = controlledStorage();
    const original = storage.setItem.bind(storage);
    vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
      if (key === PROJECT_STORAGE_KEY) throw new Error('Index unavailable');
      original(key, value);
    });
    await expect(new LocalProjectRepository().importProject(data)).rejects.toThrow('Index unavailable');
    expect(snapshot()).toEqual({});
  });

  it('frees staged keys before restoring original bytes after capacity decreases', async () => {
    const data = await fixture();
    const originalSessions = window.localStorage.getItem(WRITING_SESSION_STORAGE_KEY)!;
    window.localStorage.setItem(WRITING_SESSION_STORAGE_KEY, `${' '.repeat(1200)}${originalSessions}`);
    const before = snapshot();
    const storage = controlledStorage();
    const original = storage.setItem.bind(storage);
    const size = () => Object.entries(snapshot()).reduce((sum, [key, value]) => sum + key.length + value!.length, 0);
    const originalSize = size();
    let capacity = Number.POSITIVE_INFINITY;
    vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
      if (key === PROJECT_STORAGE_KEY) {
        capacity = originalSize;
        throw new window.DOMException('Quota full', 'QuotaExceededError');
      }
      const previous = storage.getItem(key);
      const nextSize = size() - (previous === null ? 0 : key.length + previous.length) + key.length + value.length;
      if (nextSize > capacity) throw new window.DOMException('Quota full', 'QuotaExceededError');
      original(key, value);
    });
    await expect(new LocalProjectRepository().importProject(data)).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(snapshot()).toEqual(before);
  });

  it('restores migrated v1 bytes after an import write fails', async () => {
    const data = await fixture();
    const { id, title, description, createdAt, updatedAt, stats, settings } = data.project;
    window.localStorage.setItem(PROJECT_STORAGE_KEY, JSON.stringify({
      version: 1, projects: [{ id, title, description, createdAt, updatedAt, stats, settings }],
    }));
    const before = snapshot();
    const storage = controlledStorage();
    const original = storage.setItem.bind(storage);
    vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
      if (key === PROJECT_STORAGE_KEY) throw new Error('Index denied');
      original(key, value);
    });
    await expect(new LocalProjectRepository().importProject(data)).rejects.toThrow('Index denied');
    expect(snapshot()).toEqual(before);
  });

  it('restores all keys when legacy workspace removal fails after the index write', async () => {
    const data = await fixture();
    const scene = Object.values(data.project.scenes)[0];
    window.localStorage.setItem(workspaceStorageKey, JSON.stringify({
      version: 1, projects: { [data.project.id]: {
        id: data.project.id, title: data.project.title, sceneOrder: [scene.id], scenes: { [scene.id]: scene },
      } },
    }));
    const before = snapshot();
    const storage = controlledStorage();
    const original = storage.removeItem.bind(storage);
    vi.spyOn(storage, 'removeItem').mockImplementation((key) => {
      if (key === workspaceStorageKey) throw new Error('Removal denied');
      original(key);
    });
    await expect(new LocalProjectRepository().importProject(data)).rejects.toThrow('Removal denied');
    expect(snapshot()).toEqual(before);
  });

  it('performs no mutations when storage reads fail', async () => {
    const data = await fixture();
    const before = snapshot();
    const spy = vi.spyOn(controlledStorage(), 'getItem').mockImplementation(() => { throw new Error('Read denied'); });
    expect(() => importProjectToStorage(window.localStorage, data)).toThrow('Read denied');
    spy.mockRestore();
    expect(snapshot()).toEqual(before);
  });

  it('performs no writes when preparing rollback snapshots fails', async () => {
    const data = await fixture();
    vi.spyOn(utilities, 'generateProjectId').mockReturnValue(importedId);
    const before = snapshot();
    const storage = controlledStorage();
    const original = storage.getItem.bind(storage);
    let bibleReads = 0;
    const spy = vi.spyOn(storage, 'getItem').mockImplementation((key) => {
      if (key === bibleKey(importedId)) bibleReads += 1;
      if (bibleReads === 2) throw new Error('Snapshot denied');
      return original(key);
    });
    await expect(new LocalProjectRepository().importProject(data)).rejects.toThrow('Snapshot denied');
    spy.mockRestore();
    expect(snapshot()).toEqual(before);
  });

  it('reports incomplete recovery and still attempts all remaining cleanup', async () => {
    const data = await fixture();
    vi.spyOn(utilities, 'generateProjectId').mockReturnValue(importedId);
    const storage = controlledStorage();
    const original = storage.setItem.bind(storage);
    vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
      if (key === PROJECT_STORAGE_KEY) throw new Error('Index denied');
      original(key, value);
    });
    const remove = storage.removeItem.bind(storage);
    vi.spyOn(storage, 'removeItem').mockImplementation((key) => {
      if (key === bibleKey(importedId)) throw new Error('Removal denied');
      remove(key);
    });
    await expect(new LocalProjectRepository().importProject(data)).rejects.toThrow('recovery was incomplete');
    expect(new LocalWritingSessionRepository().getProjectData(importedId).sessions).toEqual([]);
    expect(await new LocalProjectRepository().getById(importedId)).toBeNull();
  });
});

describe('JSON import round trip', () => {
  it('imports live bible and sessions with remapped ownership while preserving the source', async () => {
    const data = await fixture();
    const source = structuredClone(data);
    const before = snapshot();
    const repository = new LocalProjectRepository();
    await repository.importProject(data);
    const imported = (await repository.list()).find(({ id }) => id !== data.project.id)!;
    expect(imported.title).toBe('Synthetic story (imported)');
    expect(imported.scenes).toEqual(Object.fromEntries(Object.entries(data.project.scenes).map(([id, scene]) => [
      id, { ...scene, projectId: imported.id },
    ])));
    expect(Object.values(imported.chapters).every(({ projectId }) => projectId === imported.id)).toBe(true);
    const bible = JSON.parse(window.localStorage.getItem(bibleKey(imported.id))!);
    for (const records of Object.values(bible) as Array<Array<{ projectId: string }>>) {
      expect(records.every(({ projectId }) => projectId === imported.id)).toBe(true);
    }
    expect(new LocalBibleRepository().listEntities(imported.id)).toHaveLength(2);
    const sessions = new LocalWritingSessionRepository().getProjectData(imported.id);
    expect(sessions).toMatchObject({ dailyGoal: 500, sessions: [{ projectId: imported.id, wordsWritten: 20 }] });
    expect(await repository.exportProject(imported.id)).toMatchObject({ project: imported, bible, sessions });
    expect(await repository.exportProject(data.project.id)).toMatchObject({
      project: source.project, bible: source.bible, sessions: source.sessions,
    });
    expect(window.localStorage.getItem(bibleKey(data.project.id))).toBe(before[bibleKey(data.project.id)]);
    expect(data).toEqual(source);
  });

  it.each(['scen-0001-0000-0000-000000000001', 'source-scene-1'])(
    'preserves a canonical scene and its Codex link for legacy ID %s', async (id) => {
      const data = await fixture();
      const [scene] = Object.values(data.project.scenes);
      const legacyId = id.replace('source', data.project.id);
      data.project.scenes = { [legacyId]: { ...scene, id: legacyId } };
      data.project.chapters[data.project.chapterOrder[0]].sceneOrder = [legacyId];
      const bible = data.bible as { sceneLinks: { sceneId: string }[] };
      bible.sceneLinks[0].sceneId = legacyId;

      const repository = new LocalProjectRepository();
      await repository.importProject(data);

      const imported = (await repository.list()).find(({ id }) => id !== data.project.id)!;
      expect(imported.scenes[legacyId]).toMatchObject({ id: legacyId, projectId: imported.id });
      expect(new LocalBibleRepository().listSceneLinks(imported.id)).toMatchObject([
        { sceneId: legacyId, entityId: 'character-1', projectId: imported.id },
      ]);
    });

  it.each([1, 2, 3])('reimports a backup containing seeded Codex scene %s', async (index) => {
    const data = await fixture();
    const legacyId = `${data.project.id}-scene-${index}`;
    const bible = data.bible as { sceneLinks: { sceneId: string; notes: string }[] };
    bible.sceneLinks[0].sceneId = legacyId;
    bible.sceneLinks[0].notes = 'Keep this link for reassociation.';
    const expectedLink = { id: 'link-1', entityId: 'character-1', notes: bible.sceneLinks[0].notes };

    const repository = new LocalProjectRepository();
    await repository.importProject(data);
    const imported = (await repository.list()).find(({ id }) => id !== data.project.id)!;
    expect(imported.scenes[legacyId]).toBeUndefined();
    expect(new LocalBibleRepository().listSceneLinks(imported.id)).toMatchObject([
      { ...expectedLink, sceneId: `${imported.id}-scene-${index}`, projectId: imported.id },
    ]);

    await repository.importProject(await repository.exportProject(imported.id));

    const reimported = (await repository.list()).find(({ id }) => id !== data.project.id && id !== imported.id)!;
    expect(new LocalBibleRepository().listSceneLinks(reimported.id)).toMatchObject([
      { ...expectedLink, sceneId: `${reimported.id}-scene-${index}`, projectId: reimported.id },
    ]);
    expect(bible.sceneLinks[0].sceneId).toBe(legacyId);
  });

  it('creates independent copies on repeated import', async () => {
    const data = await fixture();
    const repository = new LocalProjectRepository();
    await repository.importProject(data);
    await repository.importProject(data);
    const projects = await repository.list();
    expect(new Set(projects.map(({ id }) => id)).size).toBe(3);
    expect(projects.map(project => project.title)).toEqual(expect.arrayContaining([
      'Synthetic story (imported)', 'Synthetic story (imported 2)',
    ]));
    expect(await repository.exportProject(data.project.id)).toMatchObject({ project: data.project });
  });

  it('accepts null auxiliary data and bounds long titles', async () => {
    const data = await fixture();
    data.project.title = 'x'.repeat(120);
    await new LocalProjectRepository().importProject({ ...data, bible: null, sessions: null });
    const imported = (await new LocalProjectRepository().list()).find(({ id }) => id !== data.project.id)!;
    expect(imported.title).toHaveLength(120);
    expect(imported.title.endsWith(' (imported)')).toBe(true);
    expect(window.localStorage.getItem(bibleKey(imported.id))).toBeNull();
  });

  it('reads legacy per-project session exports', async () => {
    const data = await fixture();
    window.localStorage.removeItem(WRITING_SESSION_STORAGE_KEY);
    window.localStorage.setItem(`ainkwell:projects:${data.project.id}:sessions:v1`, JSON.stringify(data.sessions));
    expect((await new LocalProjectRepository().exportProject(data.project.id)).sessions).toEqual(data.sessions);
  });

  it('does not migrate legacy workspace while validating malformed input', async () => {
    const data = await fixture();
    window.localStorage.setItem(workspaceStorageKey, JSON.stringify({ version: 1, projects: {} }));
    const before = snapshot();
    await expect(new LocalProjectRepository().importProject({ ...data, bible: false })).rejects.toThrow();
    expect(snapshot()).toEqual(before);
  });
});
