import { describe, expect, it } from 'vitest';

import { previewKindlingMarkdown } from '@/application/export/kindling-markdown';

describe('Kindling Markdown import preview', () => {
  it('keeps chapter and scene order, synopsis and exact Unicode prose', () => {
    const prose = '\r\nÉléonore écrit à Québec.  \r\n\r\n~~~md\r\n## Inside a fence\r\n~~~\r\n';
    const source = [
      '---\r\n', 'title: "L’écluse"\r\n', 'author: Fictional author\r\n', '---\r\n',
      '# Partie A\r\n', '## L’arrivée\r\n', '> À l’aube.\r\n', prose,
      '## La suite\r\n', '* Le détour.\r\n', '# Partie B\r\n', '## Départ\r\n', 'Fin.',
    ].join('');

    const { backup, omittedMetadata } = previewKindlingMarkdown(source, 'outline.md');
    const project = backup.project;
    const chapters = project.chapterOrder.map((id) => project.chapters[id]);
    const scenes = chapters.flatMap((chapter) => chapter.sceneOrder.map((id) => project.scenes[id]));

    expect(project.title).toBe('L’écluse');
    expect(chapters.map(({ title }) => title)).toEqual(['Partie A', 'Partie B']);
    expect(scenes.map(({ title }) => title)).toEqual(['L’arrivée', 'La suite', 'Départ']);
    expect(scenes[0].synopsis).toBe('À l’aube.');
    expect(scenes[0].content).toBe(prose);
    expect(scenes[1].content).toBe('* Le détour.\r\n');
    expect(scenes[2].content).toBe('Fin.');
    expect(omittedMetadata).toBe(true);
  });

  it('gives a heading-free manuscript a default chapter and scene', () => {
    const { backup } = previewKindlingMarkdown('La nuit tombe.', 'Ébauche.markdown');
    const project = backup.project;

    expect(project.title).toBe('Ébauche');
    expect(Object.values(project.chapters)[0].title).toBe('Chapter 1');
    expect(Object.values(project.scenes)[0].content).toBe('La nuit tombe.');
  });

  it('rejects a Longform index with external scene files', () => {
    expect(() => previewKindlingMarkdown('---\nlongform:\n  scenes: []\n---\nText', 'Index.md', { format: 'kindling' }))
      .toThrow('Longform indexes require their scene files');
  });

  it('rejects oversized scenes instead of truncating text', () => {
    expect(() => previewKindlingMarkdown('é'.repeat(200_001), 'Large.md')).toThrow();
  });
});

it('uses manuscript title and hierarchy while preserving quotations and fenced headings', () => {
  const source = '# The Lighthouse\n## The Coast\n### Arrival\n> A line of dialogue.\n\n~~~\n## Within code\n~~~\n';
  const { project } = previewKindlingMarkdown(source, 'manuscript.md').backup;
  const chapter = project.chapters[project.chapterOrder[0]];
  const scene = project.scenes[chapter.sceneOrder[0]];
  expect(project.title).toBe('The Lighthouse');
  expect(chapter.title).toBe('The Coast');
  expect(scene.title).toBe('Arrival');
  expect(scene.content).toBe('> A line of dialogue.\n\n~~~\n## Within code\n~~~\n');
  expect(scene.synopsis).toBeUndefined();
});

it('uses French defaults when selected', () => {
  const { project } = previewKindlingMarkdown('Un phare fictif.', 'Exemple.md', { locale: 'fr' }).backup;
  const chapter = project.chapters[project.chapterOrder[0]];
  expect(chapter.title).toBe('Chapitre 1');
  expect(project.scenes[chapter.sceneOrder[0]].title).toBe('Scène 1');
  expect(project.settings.language).toBe('en');
});

it('keeps ambiguous headings and multilingual prose in one scene', () => {
  const source = '  \n# Notebook\n## Mélange\n\n日本語, français, and English.\n';
  const preview = previewKindlingMarkdown(source, 'notebook.md');
  expect(preview.format).toBe('plain');
  expect(preview.canChangeFormat).toBe(true);
  expect(Object.values(preview.backup.project.scenes)[0].content).toBe(source);
});

it('ignores fenced headings and keeps the advanced control out of plain files', () => {
  const source = '~~~md\n# Title\n## Chapter\n### Scene\n~~~\n';
  const preview = previewKindlingMarkdown(source, 'sample.md');
  expect(preview.format).toBe('plain');
  expect(preview.canChangeFormat).toBe(false);
  expect(Object.values(preview.backup.project.scenes)[0].content).toBe(source);
});
