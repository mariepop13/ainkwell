import type { SaveSceneInput, SceneEditFields } from '@/domain/scene/schemas';

const fields = ['content', 'status', 'synopsis', 'beats'] as const;
type SceneEditField = typeof fields[number];

export class SceneEditConflict extends Error {
  public constructor(public readonly field: SceneEditField) {
    super(`Conflicting scene change: ${field}`);
    this.name = 'SceneEditConflict';
  }
}

export function readSceneEdits(scene: Pick<SaveSceneInput, SceneEditField>): SceneEditFields {
  return {
    content: scene.content,
    status: scene.status,
    synopsis: scene.synopsis ?? '',
    beats: scene.beats ?? [],
  };
}

const sameField = (left: SceneEditFields, right: SceneEditFields, field: SceneEditField): boolean =>
  field === 'beats' ? JSON.stringify(left.beats) === JSON.stringify(right.beats) : left[field] === right[field];

export function changedSceneEdits(current: SceneEditFields, base: SceneEditFields): Partial<SceneEditFields> {
  const changes: Partial<SceneEditFields> = {};
  for (const field of fields) {
    if (!sameField(current, base, field)) Object.assign(changes, { [field]: current[field] });
  }
  return changes;
}

export function mergeSceneEdits(existing: Pick<SaveSceneInput, SceneEditField>, request: SaveSceneInput): Partial<SceneEditFields> {
  const { base, content, status, synopsis, beats } = request;
  if (!base) {
    return {
      content,
      status,
      ...(synopsis === undefined ? {} : { synopsis }),
      ...(beats === undefined ? {} : { beats }),
    };
  }

  const stored = readSceneEdits(existing);
  const requested = readSceneEdits(request);
  for (const field of fields) {
    if (sameField(requested, base, field)) continue;
    if (!sameField(stored, base, field) && !sameField(stored, requested, field)) {
      throw new SceneEditConflict(field);
    }
  }
  return changedSceneEdits(requested, base);
}
