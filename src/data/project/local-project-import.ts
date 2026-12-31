import { z } from 'zod';

import { bibleStorageSchema } from '@/domain/bible/schemas';
import { importCopyTitle } from '@/domain/project/import-title';
import { MissingCodexLinkReferenceError } from '@/domain/project/import-error';
import {
  legacyProjectStorageSchema,
  projectExportSchema,
  projectStorageSchema,
  v2ProjectStorageSchema,
  writingProjectSchema,
} from '@/domain/project/schemas';
import type { ProjectExport, WritingProject } from '@/domain/project/types';
import { projectSessionDataSchema, sessionStorageSchema } from '@/domain/writing-session/schemas';
import { generateProjectId } from '@/lib/utils';
import { WRITING_SESSION_STORAGE_KEY } from '@/data/writing-session/local-writing-session-repository';

import {
  mergeLegacyWorkspaceIntoProjectStorage,
  parseLegacyWorkspace,
  parseProjectStorageValue,
  sortProjectsByUpdatedAt,
} from './local-project-repository-helpers';

const projectStorageKey = 'ainkwell.projects.v1';
const workspaceStorageKey = 'ainkwell:workspace:v1';
type StorageChange = { key: string; value: string | null };

function validateUniqueIds(records: Array<{ id: string }>): void {
  if (new Set(records.map(({ id }) => id)).size !== records.length) {
    throw new Error('Import contains duplicate record IDs.');
  }
}

function cloneProject(project: WritingProject, projectId: string, title: string): WritingProject {
  for (const [key, chapter] of Object.entries(project.chapters)) {
    if (chapter.id !== key) throw new Error('Imported chapter ID does not match its key.');
  }
  return writingProjectSchema.parse({
    ...project,
    id: projectId,
    title,
    scenes: Object.fromEntries(Object.entries(project.scenes).map(([id, scene]) => [
      id, { ...scene, projectId },
    ])),
    chapters: Object.fromEntries(Object.entries(project.chapters).map(([id, chapter]) => [
      id, { ...chapter, projectId },
    ])),
  });
}

function normalizeCodexReferences(
  bible: z.infer<typeof bibleStorageSchema>,
  project: WritingProject,
  newProjectId: string,
): void {
  const entityIds = new Set(bible.entities.map(({ id }) => id));
  for (const { fromEntityId, toEntityId } of bible.relationships) {
    if (!entityIds.has(fromEntityId) || !entityIds.has(toEntityId)) {
      throw new Error('Imported relationship references a missing entity.');
    }
  }
  const seededScenes = new Map<string, string>([1, 2, 3].map(number => [
    `${project.id}-scene-${number}`, `${newProjectId}-scene-${number}`,
  ]));
  for (const link of bible.sceneLinks) {
    if (!entityIds.has(link.entityId)) throw new MissingCodexLinkReferenceError('entity');
    if (Object.hasOwn(project.scenes, link.sceneId)) continue;
    const seededSceneId = seededScenes.get(link.sceneId);
    if (!seededSceneId) throw new MissingCodexLinkReferenceError('scene');
    link.sceneId = seededSceneId;
  }
}

function prepareAuxiliaryData(parsed: z.infer<typeof projectExportSchema>, projectId: string): {
  bible: z.infer<typeof bibleStorageSchema> | null;
  sessions: z.infer<typeof projectSessionDataSchema> | null;
} {
  const bible = parsed.bible === null ? null : bibleStorageSchema.parse(parsed.bible);
  const sessions = parsed.sessions === null ? null : projectSessionDataSchema.parse(parsed.sessions);
  if (bible) {
    normalizeCodexReferences(bible, parsed.project, projectId);
    for (const records of [bible.entities, bible.relationships, bible.sceneLinks]) {
      validateUniqueIds(records);
      for (const record of records) record.projectId = projectId;
    }
  }
  if (sessions) {
    validateUniqueIds(sessions.sessions);
    for (const session of sessions.sessions) session.projectId = projectId;
  }
  return { bible, sessions };
}

function readImportStorage(storage: Storage) {
  const raw = storage.getItem(projectStorageKey);
  if (raw !== null) {
    z.union([projectStorageSchema, v2ProjectStorageSchema, legacyProjectStorageSchema]).parse(JSON.parse(raw));
  }
  return mergeLegacyWorkspaceIntoProjectStorage({
    projectStorage: parseProjectStorageValue(raw).storage,
    legacyWorkspace: parseLegacyWorkspace(storage.getItem(workspaceStorageKey)),
    importedAt: new Date().toISOString(),
  });
}

function applyChange(storage: Storage, change: StorageChange): void {
  if (change.value === null) storage.removeItem(change.key);
  else storage.setItem(change.key, change.value);
}

function persistChanges(storage: Storage, changes: StorageChange[]): void {
  const snapshots = changes.map(({ key }) => ({ key, value: storage.getItem(key) }));
  let completed = 0;
  try {
    for (const change of changes) {
      applyChange(storage, change);
      completed += 1;
    }
  } catch (error) {
    const failures: unknown[] = [];
    const completedSnapshots = snapshots.slice(0, completed).reverse();
    const recovery = [
      ...completedSnapshots.filter(({ value }) => value === null),
      ...completedSnapshots.filter(({ value }) => value !== null),
    ];
    for (const snapshot of recovery) {
      try {
        applyChange(storage, snapshot);
      } catch (rollbackError) {
        failures.push(rollbackError);
      }
    }
    if (failures.length) {
      throw new AggregateError([error, ...failures], 'Import failed and storage recovery was incomplete.');
    }
    throw error;
  }
}

export function importProjectToStorage(storage: Storage, data: ProjectExport): void {
  const parsed = projectExportSchema.parse(data);
  const projectId = generateProjectId();
  const { bible, sessions } = prepareAuxiliaryData(parsed, projectId);
  const existing = readImportStorage(storage);
  const title = importCopyTitle(parsed.project.title, existing.storage.projects.map(project => project.title));
  const importedProject = cloneProject(parsed.project, projectId, title);
  const sessionRaw = storage.getItem(WRITING_SESSION_STORAGE_KEY);
  const sessionStorage = sessionStorageSchema.parse(sessionRaw === null ? { version: 1 } : JSON.parse(sessionRaw));
  const occupied = existing.storage.projects.some(({ id }) => id === projectId)
    || sessionStorage.projects[projectId] !== undefined
    || ['bible', 'scenes', 'sessions'].some((kind) =>
      storage.getItem(`ainkwell:projects:${projectId}:${kind}:v1`) !== null);
  if (occupied) throw new Error('Imported project ID already exists. Please retry the import.');
  const changes: StorageChange[] = [];
  if (bible) changes.push({ key: `ainkwell:projects:${projectId}:bible:v1`, value: JSON.stringify(bible) });
  if (sessions) {
    sessionStorage.projects[projectId] = sessions;
    changes.push({ key: WRITING_SESSION_STORAGE_KEY, value: JSON.stringify(sessionStorage) });
  }
  changes.push({ key: projectStorageKey, value: JSON.stringify(projectStorageSchema.parse({
    version: 3,
    projects: sortProjectsByUpdatedAt([importedProject, ...existing.storage.projects]),
  })) });
  if (existing.didMerge) changes.push({ key: workspaceStorageKey, value: null });
  persistChanges(storage, changes);
}

export function readExportSessions(storage: Storage | null, projectId: string): unknown | null {
  const raw = storage?.getItem(WRITING_SESSION_STORAGE_KEY) ?? null;
  const sessions = raw === null ? null : sessionStorageSchema.parse(JSON.parse(raw)).projects[projectId];
  if (sessions) return sessions;
  const legacyRaw = storage?.getItem(`ainkwell:projects:${projectId}:sessions:v1`) ?? null;
  return legacyRaw === null ? null : projectSessionDataSchema.parse(JSON.parse(legacyRaw));
}
