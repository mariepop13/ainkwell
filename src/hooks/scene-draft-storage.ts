import { z } from 'zod';

import { changedSceneEdits } from '@/domain/scene/scene-edits';
import { sceneEditFieldsSchema, type SceneEditFields } from '@/domain/scene/schemas';
import { generateProjectId } from '@/lib/utils';

const sceneDraftSchema = z.object({
  base: sceneEditFieldsSchema,
  draft: sceneEditFieldsSchema,
  baseUpdatedAt: z.string().datetime({ offset: true }).optional(),
});

type SceneDraft = z.infer<typeof sceneDraftSchema>;
type DraftIdentity = { projectId: string; sceneId: string };
type StorageArea = 'localStorage' | 'sessionStorage';
export type RecoveredDraftSource = { area: StorageArea; key: string; value: string };
type StoredDraft = { entry: SceneDraft; source: RecoveredDraftSource };

function storageKey({ projectId, sceneId }: DraftIdentity): string {
  return `ainkwell:scene-draft:v1:${encodeURIComponent(projectId)}:${encodeURIComponent(sceneId)}`;
}

function readDraft(area: StorageArea, key: string): StoredDraft | null {
  try {
    const raw = window[area].getItem(key);
    if (raw === null) return null;
    return { entry: sceneDraftSchema.parse(JSON.parse(raw)), source: { area, key, value: raw } };
  } catch {
    return null;
  }
}

function updateDraft(area: StorageArea, key: string, draft: SceneDraft | null): boolean {
  try {
    if (draft) window[area].setItem(key, JSON.stringify(draft));
    else window[area].removeItem(key);
    return true;
  } catch {
    return false;
  }
}

function isCurrent(entry: SceneDraft, saved: SceneEditFields, updatedAt: string): boolean {
  return (entry.baseUpdatedAt === undefined || entry.baseUpdatedAt === updatedAt)
    && matches(entry.base, saved);
}

function revisionKeys(identity: DraftIdentity, updatedAt: string): string[] {
  const legacy = storageKey(identity);
  return [`${legacy}:revision:${encodeURIComponent(updatedAt)}`, legacy];
}

function matches(left: SceneEditFields, right: SceneEditFields): boolean {
  return Object.keys(changedSceneEdits(left, right)).length === 0;
}

function sceneKeys(area: StorageArea, identity: DraftIdentity): string[] {
  const prefix = storageKey(identity);
  try {
    const storage = window[area];
    return Array.from({ length: storage.length }, (_, index) => storage.key(index))
      .filter((key): key is string => key === prefix || key?.startsWith(prefix + ':revision:') === true);
  } catch {
    return [];
  }
}

export function readSceneDrafts(identity: DraftIdentity, saved: SceneEditFields, updatedAt: string): {
  current: SceneDraft | null;
  alternatives: SceneEditFields[];
  source: RecoveredDraftSource | null;
} {
  const pending: StoredDraft[] = [];
  for (const area of ['sessionStorage', 'localStorage'] as const) {
    for (const key of sceneKeys(area, identity)) {
      const record = readDraft(area, key);
      if (!record || matches(record.entry.draft, saved)) continue;
      const { entry } = record;
      if (!pending.some(other => other.entry.baseUpdatedAt === entry.baseUpdatedAt && matches(other.entry.draft, entry.draft))) {
        pending.push(record);
      }
    }
  }
  const candidates = pending.filter(({ entry }) => isCurrent(entry, saved, updatedAt));
  const selected = candidates.length === 1 ? candidates[0] : null;
  return {
    current: selected?.entry ?? null,
    source: selected?.source ?? null,
    alternatives: pending.filter(record => record !== selected).map(({ entry }) => entry.draft),
  };
}

export function clearRecoveredDraft({ area, key, value }: RecoveredDraftSource): void {
  try {
    const storage = window[area];
    if (storage.getItem(key) === value) storage.removeItem(key);
  } catch {
    return;
  }
}

function clearMatchingDraft(key: string, entry: SceneDraft & { baseUpdatedAt: string }): void {
  for (const area of ['localStorage', 'sessionStorage'] as const) {
    const record = readDraft(area, key);
    if (record && isCurrent(record.entry, entry.base, entry.baseUpdatedAt) && matches(record.entry.draft, entry.draft)) {
      clearRecoveredDraft(record.source);
    }
  }
}

let documentEditorId: string | undefined;

export function writeSceneDraft(
  identity: DraftIdentity, entry: SceneDraft & { baseUpdatedAt: string }, isDirty: boolean, editorId?: string,
): boolean {
  const [revision] = revisionKeys(identity, entry.baseUpdatedAt);
  const writer = editorId ?? (documentEditorId ??= generateProjectId());
  const key = revision + ':editor:' + encodeURIComponent(writer);
  if (!isDirty) {
    clearMatchingDraft(key, entry);
    return false;
  }

  if (updateDraft('localStorage', key, entry)) {
    updateDraft('sessionStorage', key, null);
    return true;
  }
  return updateDraft('sessionStorage', key, entry);
}
