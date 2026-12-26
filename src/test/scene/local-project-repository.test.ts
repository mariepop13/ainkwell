import { describe, expect, it } from 'vitest';

import {
  LocalProjectRepository,
  workspaceStorageKey,
} from '@/data/project/local-project-repository';
import { readSceneEdits, SceneEditConflict } from '@/domain/scene/scene-edits';
import { maxSceneContentLength } from '@/domain/scene/schemas';

const buildLegacyWorkspaceStore = (projectId: string) => ({
  version: 1,
  projects: {
    [projectId]: {
      id: projectId,
      title: 'Legacy Scene Project',
      sceneOrder: ['legacy-scene-1'],
      scenes: {
        'legacy-scene-1': {
          id: 'legacy-scene-1',
          projectId,
          title: 'Legacy Scene 1',
          content: 'Legacy imported content',
          status: 'revise',
          updatedAt: '2026-02-25T12:00:00.000Z',
        },
      },
    },
  },
});

const getFirstSceneId = (project: { chapterOrder: string[]; chapters: Record<string, { sceneOrder: string[] }> }): string | undefined => {
  const firstChapterId = project.chapterOrder[0];
  if (!firstChapterId) return undefined;
  return project.chapters[firstChapterId]?.sceneOrder[0];
};

describe('LocalProjectRepository scene storage', () => {
  it('creates a new scene and appends it to the last chapter', async () => {
    window.localStorage.clear();
    const repository = new LocalProjectRepository();
    const project = await repository.create({
      title: 'Project with scenes',
      description: '',
    });

    const createdScene = await repository.createScene({
      projectId: project.id,
      title: 'Second Scene',
    });

    const updatedProject = await repository.getById(project.id);
    expect(updatedProject).not.toBeNull();
    const chapterId = updatedProject!.chapterOrder[0]!;
    expect(updatedProject!.chapters[chapterId]?.sceneOrder).toContain(createdScene.id);
    expect(updatedProject?.stats.sceneCount).toBe(2);
  });

  it('persists scene content and status across repository instances', async () => {
    window.localStorage.clear();
    const repository = new LocalProjectRepository();
    const project = await repository.create({
      title: 'Persisted scene project',
      description: '',
    });
    const sceneId = getFirstSceneId(project)!;
    const updatedAt = '2026-02-25T12:10:00.000Z';

    await repository.saveScene({
      projectId: project.id,
      sceneId,
      content: 'Updated markdown body.',
      status: 'final',
      updatedAt,
    });

    const reloadedRepository = new LocalProjectRepository();
    const scene = await reloadedRepository.getScene({
      projectId: project.id,
      sceneId,
    });

    expect(scene).not.toBeNull();
    expect(scene?.content).toBe('Updated markdown body.');
    expect(scene?.status).toBe('final');
    expect(scene?.updatedAt).toBe(updatedAt);
  });

  it('merges stale saves to different fields of the same scene', async () => {
    window.localStorage.clear();
    const firstRepository = new LocalProjectRepository();
    const secondRepository = new LocalProjectRepository();
    const project = await firstRepository.create({ title: 'Shared scene', description: '' });
    const sceneId = getFirstSceneId(project)!;
    const scene = (await firstRepository.getScene({ projectId: project.id, sceneId }))!;
    const base = readSceneEdits(scene);
    const request = { ...base, base, projectId: project.id, sceneId, updatedAt: scene.updatedAt };

    await Promise.all([
      firstRepository.saveScene({ ...request, content: 'Words from the first tab.' }),
      secondRepository.saveScene({ ...request, status: 'final' }),
    ]);

    expect(await firstRepository.getScene(request)).toMatchObject({
      content: 'Words from the first tab.',
      status: 'final',
    });
  });

  it('rejects a stale save to an already edited field without overwriting the stored text', async () => {
    window.localStorage.clear();
    const repository = new LocalProjectRepository();
    const project = await repository.create({ title: 'Conflicting scene', description: '' });
    const sceneId = getFirstSceneId(project)!;
    const scene = (await repository.getScene({ projectId: project.id, sceneId }))!;
    const base = readSceneEdits(scene);
    const request = { ...base, base, projectId: project.id, sceneId, updatedAt: scene.updatedAt };

    await repository.saveScene({ ...request, content: 'Committed text' });
    await expect(repository.saveScene({ ...request, content: 'Conflicting text' })).rejects.toThrow(SceneEditConflict);
    expect(await repository.getScene(request)).toMatchObject({ content: 'Committed text' });
  });

  it('rejects content larger than the allowed size', async () => {
    window.localStorage.clear();
    const repository = new LocalProjectRepository();
    const project = await repository.create({
      title: 'Size limited project',
      description: '',
    });
    const sceneId = getFirstSceneId(project)!;
    const oversizedContent = 'a'.repeat(maxSceneContentLength + 1);

    await expect(
      repository.saveScene({
        projectId: project.id,
        sceneId,
        content: oversizedContent,
        status: 'draft',
        updatedAt: '2026-02-25T12:10:00.000Z',
      }),
    ).rejects.toThrow();
  });

  it('imports legacy workspace scenes into an existing project id', async () => {
    window.localStorage.clear();
    const repository = new LocalProjectRepository();
    const project = await repository.create({
      title: 'Existing target project',
      description: '',
    });

    window.localStorage.setItem(
      workspaceStorageKey,
      JSON.stringify(buildLegacyWorkspaceStore(project.id)),
    );

    const scenes = await repository.listScenes({ projectId: project.id });
    const sceneTitles = scenes.map((scene) => scene.title);

    expect(sceneTitles).toContain('Legacy Scene 1');
    expect(scenes.length).toBe(2);
    expect(window.localStorage.getItem(workspaceStorageKey)).toBeNull();
  });

  it('creates an imported project when only demo legacy workspace exists', async () => {
    window.localStorage.clear();
    const repository = new LocalProjectRepository();

    window.localStorage.setItem(
      workspaceStorageKey,
      JSON.stringify(buildLegacyWorkspaceStore('demo-project')),
    );

    const projects = await repository.list();
    expect(projects).toHaveLength(1);
    expect(projects[0]?.title).toBe('Imported Demo Project');

    const importedProjectId = projects[0]?.id;
    expect(importedProjectId).toBeTruthy();
    if (!importedProjectId) {
      throw new Error('Imported project id is required');
    }

    const scenes = await repository.listScenes({ projectId: importedProjectId });
    expect(scenes).toHaveLength(1);
    expect(scenes[0]?.title).toBe('Legacy Scene 1');
  });
});
