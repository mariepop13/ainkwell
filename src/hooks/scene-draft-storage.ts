import { z } from 'zod';

import { changedSceneEdits } from '@/domain/scene/scene-edits';
import { sceneEditFieldsSchema, type SceneEditFields } from '@/domain/scene/schemas';

const sessionDraftSchema = z.object({
  base: sceneEditFieldsSchema,
  draft: sceneEditFieldsSchema,
});

type SceneDraft = { base: SceneEditFields; draft: SceneEditFields };
type DraftIdentity = { projectId: string; sceneId: string };

function storageKey({ projectId, sceneId }: DraftIdentity): string {
  return `ainkwell:scene-draft:v1:${encodeURIComponent(projectId)}:${encodeURIComponent(sceneId)}`;
}

export function readSceneDraft(identity: DraftIdentity): SceneDraft | null {
  try {
    const raw = window.sessionStorage.getItem(storageKey(identity));
    return raw === null ? null : sessionDraftSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeSceneDraft(identity: DraftIdentity, draft: SceneDraft | null): boolean {
  try {
    const key = storageKey(identity);
    if (draft) window.sessionStorage.setItem(key, JSON.stringify(draft));
    else window.sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function recoverSceneDraft(stored: SceneEditFields, recovery: SceneDraft | null): SceneDraft {
  if (!recovery) return { base: stored, draft: stored };

  const draft = { ...stored, ...changedSceneEdits(recovery.draft, recovery.base) };
  const pending = changedSceneEdits(draft, stored);
  const base = { ...stored };

  for (const field of Object.keys(pending) as Array<keyof SceneEditFields>) {
    Object.assign(base, { [field]: recovery.base[field] });
  }
  return { base, draft };
}
