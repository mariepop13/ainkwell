import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import type { SceneEditorServicePort } from '@/application/scene/scene-editor-service';
import type { SceneBeat, SceneEditFields } from '@/domain/scene/schemas';
import type { Scene, SceneStatus } from '@/domain/scene/types';

import type { RecoveredDraftSource } from './scene-draft-storage';

import {
  applyLoadedScene,
  applySaveFailure,
  applySaveSuccess,
  applyUnavailableScene,
  assignRef,
  clearAutosaveTimeout,
  createSavePayload,
  decrementRef,
  incrementRef,
  initialViewState,
  markDirty,
  type SceneEditorLoadState,
  type SceneRuntimeRefs,
  type SceneViewState,
  type ViewStateReplacer,
  type ViewStateSetter,
} from './use-scene-editor-runtime';

type UseSceneEditorInput = {
  projectId: string;
  sceneId: string;
  service: SceneEditorServicePort;
  onWordsSaved?: (delta: number) => void;
};

export type UseSceneEditorResult = {
  scene: Scene | null;
  projectLanguage: string | null;
  content: string;
  status: SceneStatus;
  synopsis: string;
  beats: SceneBeat[];
  wordCount: number;
  isDirty: boolean;
  isSaving: boolean;
  saveError: string | null;
  lastSavedAt: string | null;
  recoveryDrafts?: SceneViewState['recoveryDrafts'];
  previousSceneId: string | null;
  nextSceneId: string | null;
  loadState: SceneEditorLoadState;
  setContent: (value: string) => void;
  setStatus: (value: SceneStatus) => void;
  setSynopsis: (value: string) => void;
  setBeats: (beats: SceneBeat[]) => void;
  retrySave: () => Promise<void>;
};

const autosaveDelayInMilliseconds = 800;

function useViewState(): {
  viewState: SceneViewState;
  patchViewState: ViewStateSetter;
  replaceViewState: ViewStateReplacer;
} {
  const [viewState, setViewState] = useState<SceneViewState>(initialViewState);

  const patchViewState = useCallback((patch: Partial<SceneViewState>): void => {
    setViewState((previousState) => ({ ...previousState, ...patch }));
  }, []);

  const replaceViewState = useCallback((nextState: SceneViewState): void => {
    setViewState(nextState);
  }, []);

  return { viewState, patchViewState, replaceViewState };
}

function useRuntimeRefs(): SceneRuntimeRefs {
  const sceneRef = useRef<Scene | null>(null);
  const baseRef = useRef<SceneEditFields | null>(null);
  const draftStoredRef = useRef(false);
  const recoveredDraftRef = useRef<RecoveredDraftSource | null>(null);
  const contentRef = useRef<string>('');
  const statusRef = useRef<SceneStatus>('draft');
  const synopsisRef = useRef<string>('');
  const beatsRef = useRef<SceneBeat[]>([]);
  const isDirtyRef = useRef<boolean>(false);
  const latestRequestRef = useRef<number>(0);
  const latestAppliedRequestRef = useRef<number>(0);
  const inFlightRequestCountRef = useRef<number>(0);
  const inFlightSaveRef = useRef<Promise<void> | null>(null);
  const isMountedRef = useRef<boolean>(false);
  const autosaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  return useMemo(
    () => ({
      sceneRef,
      baseRef,
      draftStoredRef,
      recoveredDraftRef,
      contentRef,
      statusRef,
      synopsisRef,
      beatsRef,
      isDirtyRef,
      latestRequestRef,
      latestAppliedRequestRef,
      inFlightRequestCountRef,
      inFlightSaveRef,
      isMountedRef,
      autosaveTimeoutRef,
    }),
    [],
  );
}

type SaveAttemptInput = {
  input: UseSceneEditorInput;
  runtimeRefs: SceneRuntimeRefs;
  patchViewState: ViewStateSetter;
  payload: ReturnType<typeof createSavePayload> & object;
  requestId: number;
  previousWordCount: number;
};

async function executeSave(attempt: SaveAttemptInput): Promise<void> {
  const { input, runtimeRefs, patchViewState, payload, requestId, previousWordCount } = attempt;
  const isCurrentScene = (): boolean => {
    const current = runtimeRefs.sceneRef.current;
    return current?.id === payload.sceneId && current.projectId === payload.projectId;
  };
  try {
    const savedScene = await input.service.saveScene(payload);
    if (!isCurrentScene()) return;
    const wordsDelta = payload.content === payload.base?.content
      ? 0
      : input.service.countWords(savedScene.content) - previousWordCount;
    applySaveSuccess({
      runtimeRefs, patchViewState, requestId, payload, savedScene, wordsDelta, onWordsSaved: input.onWordsSaved,
    });
  } catch (error) {
    if (isCurrentScene()) {
      applySaveFailure({ runtimeRefs, patchViewState, service: input.service, requestId, error });
    }
  } finally {
    const inFlightCount = decrementRef(runtimeRefs.inFlightRequestCountRef);
    if (runtimeRefs.isMountedRef.current && inFlightCount === 0) {
      patchViewState({ isSaving: false });
    }
  }
}

function useRunSaveCycle(
  input: UseSceneEditorInput,
  runtimeRefs: SceneRuntimeRefs,
  patchViewState: ViewStateSetter,
): () => Promise<void> {
  const { projectId, sceneId, service, onWordsSaved } = input;
  return useCallback(async (): Promise<void> => {
    while (runtimeRefs.inFlightSaveRef.current) await runtimeRefs.inFlightSaveRef.current;

    const scene = runtimeRefs.sceneRef.current;
    if (!runtimeRefs.isMountedRef.current || !runtimeRefs.isDirtyRef.current) return;
    if (!scene || scene.id !== sceneId || scene.projectId !== projectId) return;

    const payload = createSavePayload(runtimeRefs);
    if (!payload) return;

    const previousWordCount = service.countWords(payload.base?.content ?? scene.content);
    const requestId = incrementRef(runtimeRefs.latestRequestRef);
    incrementRef(runtimeRefs.inFlightRequestCountRef);
    patchViewState({ isSaving: true });
    const save = executeSave({
      input: { projectId, sceneId, service, onWordsSaved }, runtimeRefs, patchViewState, payload, requestId, previousWordCount,
    });
    assignRef(runtimeRefs.inFlightSaveRef, save);
    try {
      await save;
    } finally {
      assignRef(runtimeRefs.inFlightSaveRef, null);
    }
  }, [projectId, sceneId, service, onWordsSaved, patchViewState, runtimeRefs]);
}

function useSaveBeforeNavigation(runtime: SceneRuntimeRefs, save: () => Promise<void>): void {
  useEffect(() => {
    const follow = async (event: MouseEvent): Promise<void> => {
      if (!runtime.isDirtyRef.current || event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
      event.preventDefault();
      event.stopPropagation();
      clearAutosaveTimeout(runtime.autosaveTimeoutRef);
      await save();
      if (!runtime.isDirtyRef.current && link.isConnected) link.click();
    };
    const warn = (event: BeforeUnloadEvent): void => {
      if (runtime.isDirtyRef.current) event.preventDefault();
    };
    const saveWithoutDraft = (): void => {
      if (runtime.isDirtyRef.current && !runtime.draftStoredRef.current) void save();
    };
    document.addEventListener('click', follow, true);
    window.addEventListener('popstate', saveWithoutDraft, true);
    window.addEventListener('beforeunload', warn);
    return () => {
      document.removeEventListener('click', follow, true);
      window.removeEventListener('popstate', saveWithoutDraft, true);
      window.removeEventListener('beforeunload', warn);
    };
  }, [runtime, save]);
}

function useMountLifecycle(runtimeRefs: SceneRuntimeRefs): void {
  useEffect(() => {
    assignRef(runtimeRefs.isMountedRef, true);

    return () => {
      assignRef(runtimeRefs.isMountedRef, false);
      clearAutosaveTimeout(runtimeRefs.autosaveTimeoutRef);
    };
  }, [runtimeRefs]);
}

function useLoadScene(
  input: UseSceneEditorInput,
  runtimeRefs: SceneRuntimeRefs,
  patchViewState: ViewStateSetter,
  replaceViewState: ViewStateReplacer,
): void {
  const { projectId, sceneId, service } = input;

  useEffect(() => {
    void loadSceneState({ projectId, sceneId, service }, runtimeRefs, patchViewState, replaceViewState);
  }, [patchViewState, projectId, replaceViewState, runtimeRefs, sceneId, service]);
}

async function loadSceneState(
  input: UseSceneEditorInput,
  runtimeRefs: SceneRuntimeRefs,
  patchViewState: ViewStateSetter,
  replaceViewState: ViewStateReplacer,
): Promise<void> {
  patchViewState({ loadState: 'loading', saveError: null });

  try {
    const result = await input.service.loadScene({
      projectId: input.projectId,
      sceneId: input.sceneId,
    });

    if (!runtimeRefs.isMountedRef.current) {
      return;
    }

    if (result.state !== 'ready') {
      applyUnavailableScene(runtimeRefs, replaceViewState, result.state);
      return;
    }

    applyLoadedScene({
      runtimeRefs,
      replaceViewState,
      scene: result.scene,
      projectLanguage: result.projectLanguage,
      previousSceneId: result.previousSceneId,
      nextSceneId: result.nextSceneId,
    });
  } catch (error) {
    if (!runtimeRefs.isMountedRef.current) {
      return;
    }

    patchViewState({
      loadState: 'error',
      isSaving: false,
      saveError: input.service.toUserErrorMessage(error),
    });
  }
}

function useAutosave(
  runtimeRefs: SceneRuntimeRefs,
  viewState: SceneViewState,
  runSaveCycle: () => Promise<void>,
): void {
  useEffect(() => {
    if (viewState.loadState !== 'ready' || !viewState.isDirty) {
      return undefined;
    }

    clearAutosaveTimeout(runtimeRefs.autosaveTimeoutRef);
    const timeout = setTimeout(() => {
      void runSaveCycle();
    }, autosaveDelayInMilliseconds);

    assignRef(runtimeRefs.autosaveTimeoutRef, timeout);
    return () => clearAutosaveTimeout(runtimeRefs.autosaveTimeoutRef);
  }, [
    runSaveCycle,
    runtimeRefs,
    viewState.beats,
    viewState.content,
    viewState.isDirty,
    viewState.loadState,
    viewState.status,
    viewState.synopsis,
  ]);
}

function useEditorMutators(
  runtimeRefs: SceneRuntimeRefs,
  patchViewState: ViewStateSetter,
  runSaveCycle: () => Promise<void>,
): Pick<UseSceneEditorResult, 'setContent' | 'setStatus' | 'setSynopsis' | 'setBeats' | 'retrySave'> {
  const setContent = useCallback(
    (value: string): void => {
      assignRef(runtimeRefs.contentRef, value);
      patchViewState({ content: value, saveError: null });
      markDirty(runtimeRefs, patchViewState);
    },
    [patchViewState, runtimeRefs],
  );

  const setStatus = useCallback(
    (value: SceneStatus): void => {
      assignRef(runtimeRefs.statusRef, value);
      patchViewState({ status: value, saveError: null });
      markDirty(runtimeRefs, patchViewState);
    },
    [patchViewState, runtimeRefs],
  );

  const setSynopsis = useCallback(
    (value: string): void => {
      assignRef(runtimeRefs.synopsisRef, value);
      patchViewState({ synopsis: value, saveError: null });
      markDirty(runtimeRefs, patchViewState);
    },
    [patchViewState, runtimeRefs],
  );

  const setBeats = useCallback(
    (beats: SceneBeat[]): void => {
      assignRef(runtimeRefs.beatsRef, beats);
      patchViewState({ beats, saveError: null });
      markDirty(runtimeRefs, patchViewState);
    },
    [patchViewState, runtimeRefs],
  );

  const retrySave = useCallback(async (): Promise<void> => {
    patchViewState({ saveError: null });
    await runSaveCycle();
  }, [patchViewState, runSaveCycle]);

  return { setContent, setStatus, setSynopsis, setBeats, retrySave };
}

export function useSceneEditor(input: UseSceneEditorInput): UseSceneEditorResult {
  const runtimeRefs = useRuntimeRefs();
  const { viewState, patchViewState, replaceViewState } = useViewState();
  const runSaveCycle = useRunSaveCycle(input, runtimeRefs, patchViewState);

  useMountLifecycle(runtimeRefs);
  useSaveBeforeNavigation(runtimeRefs, runSaveCycle);
  useLoadScene(input, runtimeRefs, patchViewState, replaceViewState);
  useAutosave(runtimeRefs, viewState, runSaveCycle);

  const { setContent, setStatus, setSynopsis, setBeats, retrySave } = useEditorMutators(
    runtimeRefs,
    patchViewState,
    runSaveCycle,
  );

  const wordCount = useMemo<number>(
    () => input.service.countWords(viewState.content),
    [input.service, viewState.content],
  );

  return {
    scene: viewState.scene,
    projectLanguage: viewState.projectLanguage,
    content: viewState.content,
    status: viewState.status,
    synopsis: viewState.synopsis,
    beats: viewState.beats,
    wordCount,
    isDirty: viewState.isDirty,
    isSaving: viewState.isSaving,
    saveError: viewState.saveError,
    lastSavedAt: viewState.lastSavedAt,
    recoveryDrafts: viewState.recoveryDrafts,
    previousSceneId: viewState.previousSceneId,
    nextSceneId: viewState.nextSceneId,
    loadState: viewState.loadState,
    setContent,
    setStatus,
    setSynopsis,
    setBeats,
    retrySave,
  };
}
