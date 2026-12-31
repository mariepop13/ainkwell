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

function storageKey({ projectId, sceneId }: DraftIdentity): string {
  return `ainkwell:scene-draft:v1:${encodeURIComponent(projectId)}:${encodeURIComponent(sceneId)}`;
}

function readDraft(area: StorageArea, key: string): SceneDraft | null {
  try {
    const raw = window[area].getItem(key);
    return raw === null ? null : sceneDraftSchema.parse(JSON.parse(raw));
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
} {
  const pending: SceneDraft[] = [];
  for (const area of ['sessionStorage', 'localStorage'] as const) {
    for (const key of sceneKeys(area, identity)) {
      const entry = readDraft(area, key);
      if (entry && !matches(entry.draft, saved)
        && !pending.some(other => other.baseUpdatedAt === entry.baseUpdatedAt && matches(other.draft, entry.draft))) {
        pending.push(entry);
      }
    }
  }
  const candidates = pending.filter(entry => isCurrent(entry, saved, updatedAt));
  const current = candidates.length === 1 ? candidates[0] : null;
  return { current, alternatives: pending.filter(entry => entry !== current).map(entry => entry.draft) };
}

function clearMatchingDraft(identity: DraftIdentity, entry: SceneDraft & { baseUpdatedAt: string }): void {
  const [revision, legacy] = revisionKeys(identity, entry.baseUpdatedAt);
  for (const area of ['localStorage', 'sessionStorage'] as const) {
    for (const key of sceneKeys(area, identity)) {
      if (key !== legacy && key !== revision && !key.startsWith(revision + ':editor:')) continue;
      const pending = readDraft(area, key);
      if (pending && isCurrent(pending, entry.base, entry.baseUpdatedAt) && matches(pending.draft, entry.draft)) {
        updateDraft(area, key, null);
      }
    }
  }
}

let documentEditorId: string | undefined;

export function writeSceneDraft(
  identity: DraftIdentity, entry: SceneDraft & { baseUpdatedAt: string }, isDirty: boolean, editorId?: string,
): boolean {
  if (!isDirty) {
    clearMatchingDraft(identity, entry);
    return false;
  }

  const [revision] = revisionKeys(identity, entry.baseUpdatedAt);
  const writer = editorId ?? (documentEditorId ??= generateProjectId());
  const key = revision + ':editor:' + encodeURIComponent(writer);
  if (updateDraft('localStorage', key, entry)) {
    updateDraft('sessionStorage', key, null);
    return true;
  }
  return updateDraft('sessionStorage', key, entry);
}
