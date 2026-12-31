import { describe, expect, it } from 'vitest';

import { previewKindlingMarkdown } from '@/application/export/kindling-markdown';

describe('Kindling Markdown import preview', () => {
  it('keeps chapter and scene order, synopsis and exact prose', () => {
    const prose = '\r\nThe keeper wrote in a notebook.  \r\n\r\n~~~md\r\n## Inside a fence\r\n~~~\r\n';
    const source = [
      '---\r\n', 'title: "The Lock"\r\n', 'author: Fictional author\r\n', '---\r\n',
      '# Part One\r\n', '## Arrival\r\n', '> At dawn.\r\n', prose,
      '## The Crossing\r\n', '* A detour.\r\n', '# Part Two\r\n', '## Departure\r\n', 'The end.',
    ].join('');

    const { backup, omittedMetadata } = previewKindlingMarkdown(source, 'outline.md');
    const project = backup.project;
    const chapters = project.chapterOrder.map((id) => project.chapters[id]);
    const scenes = chapters.flatMap((chapter) => chapter.sceneOrder.map((id) => project.scenes[id]));

    expect(project.title).toBe('The Lock');
    expect(chapters.map(({ title }) => title)).toEqual(['Part One', 'Part Two']);
    expect(scenes.map(({ title }) => title)).toEqual(['Arrival', 'The Crossing', 'Departure']);
    expect(scenes[0].synopsis).toBe('At dawn.');
    expect(scenes[0].content).toBe(prose);
    expect(scenes[1].content).toBe('* A detour.\r\n');
    expect(scenes[2].content).toBe('The end.');
    expect(omittedMetadata).toBe(true);
  });

  it('gives a heading-free manuscript a default chapter and scene', () => {
    const { backup } = previewKindlingMarkdown('Night falls.', 'Draft.markdown');
    const project = backup.project;

    expect(project.title).toBe('Draft');
    expect(Object.values(project.chapters)[0].title).toBe('Chapter 1');
    expect(Object.values(project.scenes)[0].content).toBe('Night falls.');
  });

  it('rejects a Longform index with external scene files', () => {
    expect(() => previewKindlingMarkdown('---\nlongform:\n  scenes: []\n---\nText', 'Index.md', { format: 'kindling' }))
      .toThrow('Longform indexes require their scene files');
  });

  it('rejects oversized scenes instead of truncating text', () => {
    expect(() => previewKindlingMarkdown('x'.repeat(200_001), 'Large.md')).toThrow();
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

it('localizes generated chapter and scene labels for the French locale', () => {
  const { project } = previewKindlingMarkdown('A fictional lighthouse.', 'example.md', { locale: 'fr' }).backup;
  const chapter = project.chapters[project.chapterOrder[0]];
  expect(chapter.title).toBe('Chapitre 1');
  expect(project.scenes[chapter.sceneOrder[0]].title).toBe('Scène 1');
  expect(project.settings.language).toBe('en');
});

it('keeps ambiguous headings and prose in one scene', () => {
  const source = '  \n# Notebook\n## Notes\n\nA line of fictional text.\n';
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

it('preserves multilingual Unicode prose across Latin, Japanese and Arabic scripts', () => {
  const source = 'Good evening.\nÀ demain.\nまた明日。\nإلى الغد.\n';
  const preview = previewKindlingMarkdown(source, 'multilingual.md');
  expect(Object.values(preview.backup.project.scenes)[0].content).toBe(source);
});
