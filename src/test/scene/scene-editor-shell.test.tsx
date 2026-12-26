import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSceneDraftService } from '@/application/ai/create-scene-draft-service';
import type { SceneEditorServicePort } from '@/application/scene/scene-editor-service';
import type { BibleService } from '@/application/bible/bible-service';
import { SceneEditorShell } from '@/components/scene/scene-editor-shell';
import { LocalProjectRepository } from '@/data/project/local-project-repository';
import type { Scene } from '@/domain/scene/types';

const createScene = (overrides: Partial<Scene> = {}): Scene => ({
  id: 'scene-1',
  projectId: 'demo-project',
  title: 'Scene 1',
  content: 'hello world',
  status: 'draft',
  updatedAt: '2026-02-25T10:00:00.000Z',
  ...overrides,
});

const createBibleServiceDouble = (): BibleService =>
  ({ listEntities: vi.fn().mockReturnValue([]) }) as unknown as BibleService;

const createServiceDouble = (options: {
  saveScene?: SceneEditorServicePort['saveScene'];
  toUserErrorMessage?: SceneEditorServicePort['toUserErrorMessage'];
}): SceneEditorServicePort => ({
  loadScene: vi.fn().mockResolvedValue({
    state: 'ready',
    projectLanguage: 'en',
    scene: createScene(),
    previousSceneId: null,
    nextSceneId: 'scene-2',
  }),
  listProjectScenes: vi.fn().mockResolvedValue({ state: 'ready', scenes: [] }),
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
});

describe('SceneEditorShell', () => {
  const flushAsyncState = async (): Promise<void> => {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it.each(['fr', 'en'])('generates a draft in the saved project language %s', async (language) => {
    const repository = new LocalProjectRepository();
    const project = await repository.create({
      title: 'Draft language fixture',
      description: '',
      settings: { language },
    });
    const [scene] = await repository.listScenes({ projectId: project.id });
    if (!scene) throw new Error('Fixture scene is missing');
    const draftService = createSceneDraftService();
    const generateDraft = vi.spyOn(draftService, 'generateDraft').mockResolvedValue({
      state: 'success', draft: 'Synthetic draft.',
    });
    const view = render(
      <SceneEditorShell projectId={project.id} sceneId={scene.id} draftService={draftService} />,
    );

    try {
      fireEvent.click(await screen.findByRole('button', { name: 'Scene Plan' }));
      fireEvent.change(screen.getByLabelText('Synopsis'), { target: { value: 'A fictional synopsis.' } });
      fireEvent.click(screen.getByRole('button', { name: 'Generate Draft' }));
      expect(generateDraft).toHaveBeenCalledOnce();
      expect(generateDraft).toHaveBeenCalledWith(expect.objectContaining({ language }));
      await waitFor(() => expect(screen.getByLabelText('Markdown content')).toHaveValue('Synthetic draft.'));
    } finally {
      view.unmount();
      await repository.remove(project.id);
    }
  });

  it('updates word count when scene content changes', async () => {
    const service = createServiceDouble({});

    render(<SceneEditorShell projectId="demo-project" sceneId="scene-1" service={service} bibleService={createBibleServiceDouble()} />);

    await screen.findByText('Scene 1');
    expect(screen.getByText('2 words')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Markdown content'), {
      target: { value: 'one two three' },
    });

    expect(screen.getByText('3 words')).toBeInTheDocument();
  });

  it('sends updated status in autosave payload', async () => {
    const saveScene = vi.fn().mockImplementation(async (input) =>
      createScene({
        content: input.content,
        status: input.status,
        updatedAt: input.updatedAt,
      }),
    );
    const service = createServiceDouble({ saveScene });

    render(<SceneEditorShell projectId="demo-project" sceneId="scene-1" service={service} bibleService={createBibleServiceDouble()} />);
    await screen.findByText('Scene 1');
    vi.useFakeTimers();

    fireEvent.change(screen.getByLabelText('Status'), {
      target: { value: 'revise' },
    });

    act(() => {
      vi.advanceTimersByTime(800);
    });
    await flushAsyncState();
    expect(saveScene).toHaveBeenCalledTimes(1);
    expect(saveScene.mock.calls[0]?.[0].status).toBe('revise');
  });

  it('shows save error and retries manually', async () => {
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

    render(<SceneEditorShell projectId="demo-project" sceneId="scene-1" service={service} bibleService={createBibleServiceDouble()} />);
    await screen.findByText('Scene 1');
    vi.useFakeTimers();

    fireEvent.change(screen.getByLabelText('Markdown content'), {
      target: { value: 'new markdown value' },
    });

    act(() => {
      vi.advanceTimersByTime(800);
    });
    await flushAsyncState();
    expect(screen.getByText('Unable to save scene. Retry.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await flushAsyncState();
    expect(saveScene).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Unable to save scene. Retry.')).not.toBeInTheDocument();
  });

  it('shows terminal load error view when loading fails', async () => {
    const service = createServiceDouble({});
    vi.mocked(service.loadScene).mockRejectedValueOnce(new Error('LOAD_FAILURE'));
    vi.mocked(service.toUserErrorMessage).mockReturnValueOnce('Unable to load scene.');

    render(<SceneEditorShell projectId="demo-project" sceneId="scene-1" service={service} bibleService={createBibleServiceDouble()} />);

    expect(await screen.findByText('Unable to load scene')).toBeInTheDocument();
    expect(screen.getByText('Unable to load scene.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to workspace' })).toHaveAttribute(
      'href',
      '/workspace/demo-project',
    );
  });
});
