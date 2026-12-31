import type { MutableRefObject } from 'react';

import type { SceneEditorServicePort } from '@/application/scene/scene-editor-service';
import { changedSceneEdits, readSceneEdits } from '@/domain/scene/scene-edits';
import type { SaveSceneInput, SceneBeat, SceneEditFields } from '@/domain/scene/schemas';
import type { Scene, SceneStatus } from '@/domain/scene/types';

import { clearRecoveredDraft, readSceneDrafts, writeSceneDraft, type RecoveredDraftSource } from './scene-draft-storage';

export type SceneEditorLoadState =
  | 'loading'
  | 'ready'
  | 'project-not-found'
  | 'scene-not-found'
  | 'error';

export type SceneViewState = {
  scene: Scene | null;
  projectLanguage: string | null;
  content: string;
  status: SceneStatus;
  synopsis: string;
  beats: SceneBeat[];
  isDirty: boolean;
  isSaving: boolean;
  saveError: string | null;
  lastSavedAt: string | null;
  recoveryDrafts: SceneEditFields[];
  previousSceneId: string | null;
  nextSceneId: string | null;
  loadState: SceneEditorLoadState;
};

export type SceneRuntimeRefs = {
  sceneRef: MutableRefObject<Scene | null>;
  baseRef: MutableRefObject<SceneEditFields | null>;
  draftStoredRef: MutableRefObject<boolean>;
  recoveredDraftRef: MutableRefObject<RecoveredDraftSource | null>;
  contentRef: MutableRefObject<string>;
  statusRef: MutableRefObject<SceneStatus>;
  synopsisRef: MutableRefObject<string>;
  beatsRef: MutableRefObject<SceneBeat[]>;
  isDirtyRef: MutableRefObject<boolean>;
  latestRequestRef: MutableRefObject<number>;
  latestAppliedRequestRef: MutableRefObject<number>;
  inFlightRequestCountRef: MutableRefObject<number>;
  inFlightSaveRef: MutableRefObject<Promise<void> | null>;
  isMountedRef: MutableRefObject<boolean>;
  autosaveTimeoutRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
};

export type ViewStateSetter = (patch: Partial<SceneViewState>) => void;
export type ViewStateReplacer = (state: SceneViewState) => void;

type SavePayload = SaveSceneInput;

type SaveSuccessInput = {
  runtimeRefs: SceneRuntimeRefs;
  patchViewState: ViewStateSetter;
  requestId: number;
  payload: SavePayload;
  savedScene: Scene;
  wordsDelta?: number;
  onWordsSaved?: (delta: number) => void;
};

type SaveFailureInput = {
  runtimeRefs: SceneRuntimeRefs;
  patchViewState: ViewStateSetter;
  service: SceneEditorServicePort;
  requestId: number;
  error: unknown;
};

type ApplyLoadedInput = {
  runtimeRefs: SceneRuntimeRefs;
  replaceViewState: ViewStateReplacer;
  scene: Scene;
  projectLanguage: string;
  previousSceneId: string | null;
  nextSceneId: string | null;
};

export const initialViewState: SceneViewState = {
  scene: null,
  projectLanguage: null,
  content: '',
  status: 'draft',
  synopsis: '',
  beats: [],
  isDirty: false,
  isSaving: false,
  saveError: null,
  lastSavedAt: null,
  recoveryDrafts: [],
  previousSceneId: null,
  nextSceneId: null,
  loadState: 'loading',
};

export const assignRef = <T>(ref: MutableRefObject<T>, value: T): void => {
  ref.current = value;
};

export const incrementRef = (ref: MutableRefObject<number>): number => {
  ref.current += 1;
  return ref.current;
};

export const decrementRef = (ref: MutableRefObject<number>): number => {
  ref.current = Math.max(ref.current - 1, 0);
  return ref.current;
};

export const clearAutosaveTimeout = (
  autosaveTimeoutRef: MutableRefObject<ReturnType<typeof setTimeout> | null>,
): void => {
  if (!autosaveTimeoutRef.current) {
    return;
  }

  clearTimeout(autosaveTimeoutRef.current);
  assignRef(autosaveTimeoutRef, null);
};

export const resetRuntimeRefs = (runtimeRefs: SceneRuntimeRefs): void => {
  assignRef(runtimeRefs.sceneRef, null);
  assignRef(runtimeRefs.recoveredDraftRef, null);
  assignRef(runtimeRefs.baseRef, null);
  assignRef(runtimeRefs.draftStoredRef, false);
  assignRef(runtimeRefs.contentRef, '');
  assignRef(runtimeRefs.statusRef, 'draft');
  assignRef(runtimeRefs.synopsisRef, '');
  assignRef(runtimeRefs.beatsRef, []);
  assignRef(runtimeRefs.isDirtyRef, false);
  assignRef(runtimeRefs.latestRequestRef, 0);
  assignRef(runtimeRefs.latestAppliedRequestRef, 0);
  assignRef(runtimeRefs.inFlightRequestCountRef, 0);
};

export const buildUnavailableViewState = (
  loadState: Extract<SceneEditorLoadState, 'project-not-found' | 'scene-not-found'>,
): SceneViewState => ({
  ...initialViewState,
  loadState,
});

function readRuntimeEdits(runtime: SceneRuntimeRefs): SceneEditFields {
  return {
    content: runtime.contentRef.current,
    status: runtime.statusRef.current,
    synopsis: runtime.synopsisRef.current,
    beats: runtime.beatsRef.current,
  };
}

function applyRuntimeEdits(runtime: SceneRuntimeRefs, edits: SceneEditFields): void {
  assignRef(runtime.contentRef, edits.content);
  assignRef(runtime.statusRef, edits.status);
  assignRef(runtime.synopsisRef, edits.synopsis);
  assignRef(runtime.beatsRef, edits.beats);
}

function persistDraft(runtime: SceneRuntimeRefs, isDirty: boolean): void {
  const scene = runtime.sceneRef.current;
  const base = runtime.baseRef.current;
  if (!scene || !base) return;

  const identity = { projectId: scene.projectId, sceneId: scene.id };
  const stored = writeSceneDraft(identity, { base, draft: readRuntimeEdits(runtime), baseUpdatedAt: scene.updatedAt }, isDirty);
  assignRef(runtime.draftStoredRef, isDirty && stored);
}

export const markDirty = (runtimeRefs: SceneRuntimeRefs, patchViewState: ViewStateSetter): void => {
  assignRef(runtimeRefs.isDirtyRef, true);
  persistDraft(runtimeRefs, true);
  patchViewState({ isDirty: true });
};

export const applyUnavailableScene = (
  runtimeRefs: SceneRuntimeRefs,
  replaceViewState: ViewStateReplacer,
  loadState: Extract<SceneEditorLoadState, 'project-not-found' | 'scene-not-found'>,
): void => {
  resetRuntimeRefs(runtimeRefs);
  replaceViewState(buildUnavailableViewState(loadState));
};

export const applyLoadedScene = (input: ApplyLoadedInput): void => {
  const { runtimeRefs, replaceViewState, scene, projectLanguage, previousSceneId, nextSceneId } = input;

  const stored = readSceneEdits(scene);
  const { current: recovery, source, alternatives } = readSceneDrafts({ projectId: scene.projectId, sceneId: scene.id }, stored, scene.updatedAt);
  const edits = recovery?.draft ?? stored;
  const isDirty = Object.keys(changedSceneEdits(edits, stored)).length > 0;

  assignRef(runtimeRefs.sceneRef, scene);
  assignRef(runtimeRefs.baseRef, stored);
  assignRef(runtimeRefs.recoveredDraftRef, source);
  applyRuntimeEdits(runtimeRefs, edits);
  assignRef(runtimeRefs.isDirtyRef, isDirty);
  if (recovery) persistDraft(runtimeRefs, isDirty);
  else assignRef(runtimeRefs.draftStoredRef, false);
  assignRef(runtimeRefs.latestRequestRef, 0);
  assignRef(runtimeRefs.latestAppliedRequestRef, 0);
  assignRef(runtimeRefs.inFlightRequestCountRef, 0);

  replaceViewState({
    scene,
    projectLanguage,
    ...edits,
    isDirty,
    isSaving: false,
    saveError: null,
    lastSavedAt: scene.updatedAt,
    recoveryDrafts: alternatives,
    previousSceneId,
    nextSceneId,
    loadState: 'ready',
  });
};

export const createSavePayload = (runtimeRefs: SceneRuntimeRefs): SavePayload | null => {
  const scene = runtimeRefs.sceneRef.current;
  const base = runtimeRefs.baseRef.current;
  if (!scene || !base) return null;

  return {
    projectId: scene.projectId,
    sceneId: scene.id,
    ...readRuntimeEdits(runtimeRefs),
    base,
    updatedAt: new Date().toISOString(),
  };
};

export const applySaveSuccess = (input: SaveSuccessInput): void => {
  const { runtimeRefs, patchViewState, requestId, payload, savedScene, wordsDelta, onWordsSaved } = input;
  if (!runtimeRefs.isMountedRef.current || requestId < runtimeRefs.latestAppliedRequestRef.current) {
    return;
  }

  if (requestId !== runtimeRefs.latestRequestRef.current) {
    return;
  }

  const stored = readSceneEdits(savedScene);
  const submitted = readSceneEdits(payload);
  const previousScene = runtimeRefs.sceneRef.current;
  const previousPending = readRuntimeEdits(runtimeRefs);
  const editsAfterSubmission = changedSceneEdits(previousPending, submitted);
  const edits = { ...stored, ...editsAfterSubmission };
  const isDirty = Object.keys(changedSceneEdits(edits, stored)).length > 0;

  assignRef(runtimeRefs.latestAppliedRequestRef, requestId);
  assignRef(runtimeRefs.sceneRef, savedScene);
  assignRef(runtimeRefs.baseRef, stored);
  applyRuntimeEdits(runtimeRefs, edits);
  assignRef(runtimeRefs.isDirtyRef, isDirty);
  persistDraft(runtimeRefs, isDirty);
  const source = runtimeRefs.recoveredDraftRef.current;
  if (source && (!isDirty || runtimeRefs.draftStoredRef.current)) {
    clearRecoveredDraft(source);
    assignRef(runtimeRefs.recoveredDraftRef, null);
  }
  if (previousScene && payload.base && (!isDirty || runtimeRefs.draftStoredRef.current)
    && (!isDirty || previousScene.updatedAt !== savedScene.updatedAt)) {
    writeSceneDraft(
      { projectId: savedScene.projectId, sceneId: savedScene.id },
      { base: payload.base, draft: previousPending, baseUpdatedAt: previousScene.updatedAt },
      false,
    );
  }
  patchViewState({
    ...edits,
    scene: savedScene,
    lastSavedAt: savedScene.updatedAt,
    saveError: null,
    isDirty,
  });

  if (onWordsSaved && wordsDelta !== undefined && wordsDelta !== 0) {
    onWordsSaved(wordsDelta);
  }
};

export const applySaveFailure = (input: SaveFailureInput): void => {
  const { runtimeRefs, patchViewState, service, requestId, error } = input;
  if (!runtimeRefs.isMountedRef.current || requestId !== runtimeRefs.latestRequestRef.current) {
    return;
  }

  markDirty(runtimeRefs, patchViewState);
  patchViewState({ saveError: service.toUserErrorMessage(error) });
};
