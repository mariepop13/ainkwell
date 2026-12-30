import { z } from 'zod';

import { changedSceneEdits } from '@/domain/scene/scene-edits';
import { sceneEditFieldsSchema, type SceneEditFields } from '@/domain/scene/schemas';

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
    && Object.keys(changedSceneEdits(entry.base, saved)).length === 0;
}

export function readSceneDraft(identity: DraftIdentity, saved: SceneEditFields, updatedAt: string): SceneDraft | null {
  const key = storageKey(identity);
  for (const area of ['sessionStorage', 'localStorage'] as const) {
    const entry = readDraft(area, key);
    if (entry && isCurrent(entry, saved, updatedAt)) return entry;
    if (entry) updateDraft(area, key, null);
  }
  return null;
}

export function writeSceneDraft(identity: DraftIdentity, entry: SceneDraft, isDirty: boolean): boolean {
  const key = storageKey(identity);
  if (!isDirty) {
    for (const area of ['localStorage', 'sessionStorage'] as const) {
      const pending = readDraft(area, key);
      if (pending && entry.baseUpdatedAt && isCurrent(pending, entry.base, entry.baseUpdatedAt)
        && Object.keys(changedSceneEdits(pending.draft, entry.base)).length > 0) continue;
      updateDraft(area, key, null);
    }
    return false;
  }

  if (updateDraft('localStorage', key, entry)) {
    updateDraft('sessionStorage', key, null);
    return true;
  }
  return updateDraft('sessionStorage', key, entry);
}
