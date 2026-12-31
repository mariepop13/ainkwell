import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  ProjectScenesResult,
  SceneEditorServicePort,
  SceneLoadResult,
} from '@/application/scene/scene-editor-service';
import { readSceneEdits } from '@/domain/scene/scene-edits';
import { readSceneDrafts, writeSceneDraft } from '@/hooks/scene-draft-storage';
import type { Scene } from '@/domain/scene/types';
import { useSceneEditor } from '@/hooks/use-scene-editor';

type DeferredPromise<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

const createDeferredPromise = <T,>(): DeferredPromise<T> => {
  let resolvePromise!: (value: T) => void;
  let rejectPromise!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });

  return {
    promise,
    resolve: resolvePromise,
    reject: rejectPromise,
  };
};

const createScene = (overrides: Partial<Scene> = {}): Scene => ({
  id: 'scene-1',
  projectId: 'demo-project',
  title: 'Scene 1',
  content: 'Initial content',
  status: 'draft',
  updatedAt: '2026-02-25T10:00:00.000Z',
  ...overrides,
});

const createServiceDouble = (options: {
  loadSceneResult?: SceneLoadResult;
  saveScene?: SceneEditorServicePort['saveScene'];
  toUserErrorMessage?: SceneEditorServicePort['toUserErrorMessage'];
}): SceneEditorServicePort => {
  const loadSceneResult =
    options.loadSceneResult ??
    ({
      state: 'ready',
      projectLanguage: 'en',
      scene: createScene(),
      previousSceneId: null,
      nextSceneId: 'scene-2',
    } satisfies SceneLoadResult);

  return {
    loadScene: vi.fn().mockResolvedValue(loadSceneResult),
    listProjectScenes: vi
      .fn()
      .mockResolvedValue({ state: 'ready', scenes: [] } satisfies ProjectScenesResult),
    createScene: vi.fn().mockImplementation(async (input) =>
      createScene({
        id: 'scene-created',
        projectId: input.projectId,
        title: input.title,
        content: '',
        status: 'draft',
        updatedAt: '2026-02-25T10:00:00.000Z',
      }),
    ),
    saveScene:
      options.saveScene ??
      vi.fn().mockImplementation(async (input) =>
        createScene({
          content: input.content,
          status: input.status,
          updatedAt: input.updatedAt,
        }),
      ),
    countWords: vi.fn().mockImplementation((content: string) => {
      const trimmedContent = content.trim();
      return trimmedContent ? trimmedContent.split(/\s+/).length : 0;
    }),
    toUserErrorMessage:
      options.toUserErrorMessage ?? vi.fn().mockReturnValue('Unable to save scene. Retry.'),
  };
};

const flushAsyncState = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe('useSceneEditor autosave behavior', () => {
  it('saves pending text before following a studio link', async () => {
    const service = createServiceDouble({});
    const { result } = renderHook(() => useSceneEditor({ projectId: 'demo-project', sceneId: 'scene-1', service }));
    await waitFor(() => expect(result.current.loadState).toBe('ready'));
    const link = document.createElement('a');
    link.href = '/workspace';
    document.body.appendChild(link);
    const follow = vi.fn((event: MouseEvent) => event.preventDefault());
    link.addEventListener('click', follow);
    act(() => result.current.setContent('Last line'));
    await act(async () => { link.click(); });
    expect(service.saveScene).toHaveBeenCalledWith(expect.objectContaining({ content: 'Last line' }));
    expect(follow).toHaveBeenCalledTimes(1);
    link.remove();
  });

  it('recovers a draft after leaving before the autosave timer fires', async () => {
    const service = createServiceDouble({});
    const input = { projectId: 'demo-project', sceneId: 'scene-1', service };
    const first = renderHook(() => useSceneEditor(input));
    await waitFor(() => expect(first.result.current.loadState).toBe('ready'));

    act(() => first.result.current.setContent('Keep this line'));
    first.unmount();
    expect(service.saveScene).not.toHaveBeenCalled();

    const reopened = renderHook(() => useSceneEditor(input));
    await waitFor(() => expect(reopened.result.current.loadState).toBe('ready'));
    expect(reopened.result.current.content).toBe('Keep this line');
    expect(reopened.result.current.isDirty).toBe(true);

    await act(async () => { await reopened.result.current.retrySave(); });
    expect(reopened.result.current.isDirty).toBe(false);
    expect(window.sessionStorage.length).toBe(0);
    expect(window.localStorage.length).toBe(0);
  });

  it('saves immediately on browser history navigation if both draft stores are unavailable', async () => {
    const service = createServiceDouble({});
    const { result } = renderHook(() => useSceneEditor({ projectId: 'demo-project', sceneId: 'scene-1', service }));
    await waitFor(() => expect(result.current.loadState).toBe('ready'));
    const failWrite = (): never => { throw new DOMException('Full storage', 'QuotaExceededError'); };
    const persistent = vi.spyOn(window.localStorage, 'setItem').mockImplementation(failWrite);
    const session = vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(failWrite);

    try {
      act(() => result.current.setContent('Pending words'));
      const leave = new Event('beforeunload', { cancelable: true });
      expect(window.dispatchEvent(leave)).toBe(false);

      await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); });
      expect(service.saveScene).toHaveBeenCalledWith(expect.objectContaining({ content: 'Pending words' }));
      expect(result.current.isDirty).toBe(false);
    } finally {
      persistent.mockRestore();
      session.mockRestore();
    }
  });

  it('autosaves scene content after 800ms of inactivity', async () => {
    const saveScene = vi.fn().mockImplementation(async (input) =>
      createScene({
        content: input.content,
        status: input.status,
        updatedAt: input.updatedAt,
      }),
    );

    const service = createServiceDouble({ saveScene });
    const { result } = renderHook(() =>
      useSceneEditor({
        projectId: 'demo-project',
        sceneId: 'scene-1',
        service,
      }),
    );

    await waitFor(() => {
      expect(result.current.loadState).toBe('ready');
    });

    vi.useFakeTimers();

    act(() => {
      result.current.setContent('alpha beta');
    });

    act(() => {
      vi.advanceTimersByTime(799);
    });
    expect(saveScene).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    await flushAsyncState();
    expect(saveScene).toHaveBeenCalledTimes(1);
  });

  it('does not save while typing continuously before debounce threshold', async () => {
    const saveScene = vi.fn().mockImplementation(async (input) =>
      createScene({
        content: input.content,
        status: input.status,
        updatedAt: input.updatedAt,
      }),
    );

    const service = createServiceDouble({ saveScene });
    const { result } = renderHook(() =>
      useSceneEditor({
        projectId: 'demo-project',
        sceneId: 'scene-1',
        service,
      }),
    );

    await waitFor(() => {
      expect(result.current.loadState).toBe('ready');
    });

    vi.useFakeTimers();

    act(() => {
      result.current.setContent('first draft');
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    act(() => {
      result.current.setContent('first draft updated');
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(saveScene).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(300);
    });
    await flushAsyncState();
    expect(saveScene).toHaveBeenCalledTimes(1);
  });
});

async function openWithRecoveredDraft(saveScene?: SceneEditorServicePort['saveScene']) {
  const scene = createScene();
  const identity = { projectId: scene.projectId, sceneId: scene.id };
  const base = readSceneEdits(scene);
  const entry = { base, draft: { ...base, content: 'Recovered X' }, baseUpdatedAt: scene.updatedAt };
  writeSceneDraft(identity, entry, true, 'original-editor');
  const { source } = readSceneDrafts(identity, base, scene.updatedAt);
  if (!source) throw new Error('Expected a source for the recovered fixture.');
  const service = createServiceDouble({ saveScene });
  const hook = renderHook(() => useSceneEditor({ ...identity, service }));
  await waitFor(() => expect(hook.result.current.content).toBe('Recovered X'));
  act(() => hook.result.current.setContent('Edited Y'));
  return { ...hook, source, entry };
}

describe('cleanup of an automatically recovered draft', () => {
  it('removes the exact recovered copy after saving edited text', async () => {
    const { result, source } = await openWithRecoveredDraft();

    await act(async () => { await result.current.retrySave(); });

    expect(result.current.content).toBe('Edited Y');
    expect(result.current.isDirty).toBe(false);
    expect(window.localStorage.getItem(source.key)).toBeNull();
  });

  it('keeps an original copy changed by another editor, even when its text matches the save', async () => {
    const { result, source, entry } = await openWithRecoveredDraft();
    const changed = JSON.stringify({ ...entry, draft: { ...entry.draft, content: 'Edited Y' } });
    window.localStorage.setItem(source.key, changed);

    await act(async () => { await result.current.retrySave(); });

    expect(result.current.isDirty).toBe(false);
    expect(window.localStorage.getItem(source.key)).toBe(changed);
  });

  it('keeps both the recovered copy and the edited text after save failure', async () => {
    const rejectSave = vi.fn().mockRejectedValue(new Error('Disk full'));
    const { result, source } = await openWithRecoveredDraft(rejectSave);

    await act(async () => { await result.current.retrySave(); });

    expect(result.current.isDirty).toBe(true);
    expect(result.current.saveError).toBe('Unable to save scene. Retry.');
    expect(window.localStorage.getItem(source.key)).toBe(source.value);
    expect(result.current.content).toBe('Edited Y');
  });
});

describe('useSceneEditor save recovery', () => {
  it('keeps dirty state after save failure and clears it after manual retry', async () => {
    const saveScene = vi
      .fn()
      .mockRejectedValueOnce(new Error('NETWORK_ERROR'))
      .mockImplementationOnce(async (input) =>
        createScene({
          content: input.content,
          status: input.status,
          updatedAt: input.updatedAt,
        }),
      );

    const service = createServiceDouble({ saveScene });
    const { result } = renderHook(() =>
      useSceneEditor({
        projectId: 'demo-project',
        sceneId: 'scene-1',
        service,
      }),
    );

    await waitFor(() => {
      expect(result.current.loadState).toBe('ready');
    });

    vi.useFakeTimers();

    act(() => {
      result.current.setContent('retry me');
    });
    act(() => {
      vi.advanceTimersByTime(800);
    });
    await flushAsyncState();

    expect(result.current.saveError).toBe('Unable to save scene. Retry.');
    expect(result.current.isDirty).toBe(true);

    await act(async () => {
      await result.current.retrySave();
    });
    await flushAsyncState();
    expect(result.current.saveError).toBeNull();
    expect(result.current.isDirty).toBe(false);
  });

  it('rebases the next save on the previous save after overlapping edits', async () => {
    const firstSave = createDeferredPromise<Scene>();
    const secondSave = createDeferredPromise<Scene>();

    const saveScene = vi.fn().mockImplementation(() => {
      if (saveScene.mock.calls.length === 1) {
        return firstSave.promise;
      }

      return secondSave.promise;
    });

    const service = createServiceDouble({ saveScene });
    const { result } = renderHook(() =>
      useSceneEditor({
        projectId: 'demo-project',
        sceneId: 'scene-1',
        service,
      }),
    );

    await waitFor(() => {
      expect(result.current.loadState).toBe('ready');
    });

    vi.useFakeTimers();

    act(() => {
      result.current.setContent('first version');
    });
    act(() => {
      vi.advanceTimersByTime(800);
    });

    act(() => {
      result.current.setContent('second version');
    });
    act(() => {
      vi.advanceTimersByTime(800);
    });

    expect(saveScene).toHaveBeenCalledTimes(1);
    await act(async () => {
      firstSave.resolve(createScene({
        content: 'first version',
        updatedAt: '2026-02-25T10:00:30.000Z',
      }));
    });

    expect(saveScene).toHaveBeenNthCalledWith(2, expect.objectContaining({
      base: expect.objectContaining({ content: 'first version' }),
      content: 'second version',
    }));
    expect(result.current.content).toBe('second version');
    await act(async () => {
      secondSave.resolve(createScene({
        content: 'second version',
        updatedAt: '2026-02-25T10:01:00.000Z',
      }));
    });

    expect(result.current.lastSavedAt).toBe('2026-02-25T10:01:00.000Z');
    expect(result.current.scene?.content).toBe('second version');
  });
});

describe('useSceneEditor load state', () => {
  it('sets a terminal error state when scene loading throws', async () => {
    const service = createServiceDouble({});
    const loadFailure = new Error('LOAD_FAILURE');
    vi.mocked(service.loadScene).mockRejectedValueOnce(loadFailure);
    vi.mocked(service.toUserErrorMessage).mockReturnValueOnce('Unable to load scene.');

    const { result } = renderHook(() =>
      useSceneEditor({
        projectId: 'demo-project',
        sceneId: 'scene-1',
        service,
      }),
    );

    await waitFor(() => {
      expect(result.current.loadState).toBe('error');
    });
    expect(result.current.saveError).toBe('Unable to load scene.');
  });
});
