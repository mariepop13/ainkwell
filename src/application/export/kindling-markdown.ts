import { projectExportSchema } from '@/domain/project/schemas';
import type { ProjectExport } from '@/domain/project/types';
import { generateProjectId } from '@/lib/utils';

type SceneText = { title: string; lines: string[] };
type ChapterText = { title: string; scenes: SceneText[] };
type Preview = { backup: ProjectExport; omittedMetadata: boolean; format: MarkdownImportFormat; canChangeFormat: boolean };
export type MarkdownImportFormat = 'manuscript' | 'kindling' | 'plain';
type MarkdownImportOptions = { format?: MarkdownImportFormat; locale?: 'en' | 'fr' };
type Fence = { marker: string; length: number };

function readHeader(source: string, filename: string): { title: string; body: string; omittedMetadata: boolean; hasTitle: boolean } {
  const text = source.replace(/^\uFEFF/u, '');
  const fallbackTitle = filename.replace(/\.(md|markdown)$/iu, '');
  if (!/^---[ \t]*\r?\n[ \t]*[a-z_][\w-]*:/iu.test(text)) {
    return { title: fallbackTitle, body: text, omittedMetadata: false, hasTitle: false };
  }

  const header = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/mu.exec(text);
  if (!header || header.index !== 0) throw new Error('The Markdown metadata block is missing its closing delimiter.');
  if (/^longform\s*:/mu.test(header[1])) throw new Error('Longform indexes require their scene files. Choose a single Markdown outline.');
  const fields = header[1].split(/\r?\n/u);
  const titleLine = fields.findIndex((line) => /^title:[ \t]*[^\s>|]/u.test(line));
  const title = titleLine < 0 ? fallbackTitle : fields[titleLine].slice(6).trim().replace(/^(["'])(.*)\1$/u, '$2');
  return {
    title,
    body: text.slice(header[0].length),
    hasTitle: titleLine >= 0,
    omittedMetadata: fields.some((line, index) => index !== titleLine && line.trim().length > 0),
  };
}

function readFence(line: string, fence: Fence | null): Fence | null {
  const match = /^ {0,3}(\x60{3,}|~{3,})(.*)$/u.exec(line);
  if (!match) return fence;
  const [, marker, suffix] = match;
  if (!fence) return { marker: marker[0], length: marker.length };
  return marker[0] === fence.marker && marker.length >= fence.length && !suffix.trim() ? null : fence;
}

function headingLevels(body: string): number[] {
  let fence: Fence | null = null;
  const levels: number[] = [];
  for (const line of body.split(/\r\n|\n|\r/u)) {
    const heading = !fence && /^ {0,3}(#{1,3})[ \t]+\S/u.exec(line);
    if (heading) levels.push(heading[1].length);
    fence = readFence(line, fence);
  }
  return levels;
}

function detectFormat(levels: number[], hasTitle: boolean): MarkdownImportFormat {
  const topLevelCount = levels.filter(level => level === 1).length;
  if (levels[0] === 1 && topLevelCount === 1 && levels.includes(2) && levels.includes(3)) return 'manuscript';
  if (hasTitle && levels[0] === 1 && levels.includes(2) && !levels.includes(3)) return 'kindling';
  return 'plain';
}

function readOutline(body: string, format: MarkdownImportFormat, language: 'en' | 'fr'): ChapterText[] {
  const chapters: ChapterText[] = [];
  let chapter: ChapterText | undefined;
  let scene: SceneText | undefined;
  let fence: Fence | null = null;
  const chapterHeading = format === 'kindling' ? '#' : '##';
  const sceneHeading = format === 'kindling' ? '##' : '###';
  for (const token of body.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/gu)) {
    const [line, content] = token;
    if (!line) break;
    const marker = fence ? null : /^ {0,3}(#{1,3})[ \t]+(.+?)\s*$/u.exec(content);
    const heading = marker && [chapterHeading, sceneHeading].includes(marker[1]) ? marker : null;
    fence = readFence(content, fence);
    if (heading?.[1] === chapterHeading) {
      chapter = { title: heading[2], scenes: [] };
      chapters.push(chapter);
      scene = undefined;
      continue;
    }
    if (!scene && !heading && !content.trim()) continue;
    if (!chapter) {
      chapter = { title: language === 'fr' ? 'Chapitre 1' : 'Chapter 1', scenes: [] };
      chapters.push(chapter);
    }
    if (heading || !scene) {
      scene = { title: heading?.[2] ?? (language === 'fr' ? 'Scène 1' : 'Scene 1'), lines: [] };
      chapter.scenes.push(scene);
    }
    if (!heading) scene.lines.push(line);
  }
  return chapters;
}

function readScene(lines: string[]): { content: string; synopsis?: string } {
  const start = lines.findIndex((line) => line.trim().length > 0);
  if (start < 0 || !/^> ?/u.test(lines[start])) return { content: lines.join('') };
  let end = start;
  while (end < lines.length && /^> ?/u.test(lines[end])) end += 1;
  const synopsis = lines.slice(start, end).map((line) => line.replace(/^> ?/u, '').replace(/[\r\n]+$/u, '')).join('\n');
  return { synopsis, content: [...lines.slice(0, start), ...lines.slice(end)].join('') };
}

function buildBackup(title: string, outline: ChapterText[], format: MarkdownImportFormat): ProjectExport {
  const projectId = generateProjectId();
  const now = new Date().toISOString();
  const chapters: ProjectExport['project']['chapters'] = {};
  const scenes: ProjectExport['project']['scenes'] = {};
  const chapterOrder = outline.map((chapter) => {
    const chapterId = generateProjectId();
    let wordCount = 0;
    const sceneOrder = chapter.scenes.map((scene) => {
      const id = generateProjectId();
      const fields = format === 'kindling' ? readScene(scene.lines) : { content: scene.lines.join('') };
      wordCount += fields.content.match(/\S+/gu)?.length ?? 0;
      scenes[id] = { ...fields, id, projectId, title: scene.title, status: 'draft', updatedAt: now };
      return id;
    });
    chapters[chapterId] = { id: chapterId, projectId, title: chapter.title, sceneOrder, wordCount, createdAt: now };
    return chapterId;
  });
  return projectExportSchema.parse({
    version: 1, exportedAt: now, bible: null, sessions: null,
    project: {
      id: projectId, title, description: '', createdAt: now, updatedAt: now,
      settings: { language: 'en', targetWordCount: null },
      stats: {
        chapterCount: chapterOrder.length,
        sceneCount: Object.keys(scenes).length,
        wordCount: Object.values(chapters).reduce((sum, chapter) => sum + chapter.wordCount, 0),
      },
      chapterOrder, chapters, scenes,
    },
  });
}

export function previewKindlingMarkdown(source: string, filename: string, options: MarkdownImportOptions = {}): Preview {
  if (!source.trim()) throw new Error('Choose a Markdown file with a scene or prose.');
  const locale = options.locale ?? 'en';
  const fallbackTitle = filename.replace(/\.(md|markdown)$/iu, '');
  let header: ReturnType<typeof readHeader> | null = null;
  try {
    header = readHeader(source, filename);
  } catch (error) {
    if (options.format && options.format !== 'plain') throw error;
  }
  const levels = headingLevels(header?.body ?? source);
  const format = options.format ?? (header ? detectFormat(levels, header.hasTitle) : 'plain');
  const canChangeFormat = header !== null && levels.length > 0;
  if (format === 'plain') {
    const chapter = locale === 'fr' ? 'Chapitre 1' : 'Chapter 1';
    const scene = locale === 'fr' ? 'Scène 1' : 'Scene 1';
    return {
      backup: buildBackup(fallbackTitle, [{ title: chapter, scenes: [{ title: scene, lines: [source] }] }], format),
      omittedMetadata: false, format, canChangeFormat,
    };
  }

  const body = header?.body ?? source;
  const heading = format === 'manuscript' ? /^\s*#[ \t]+([^\r\n]+)(?:\r?\n|$)/u.exec(body) : null;
  const title = heading?.[1].trim() ?? header?.title ?? fallbackTitle;
  const prose = heading ? body.slice(heading[0].length) : body;
  const outline = readOutline(prose, format, locale);
  if (!outline.some(chapter => chapter.scenes.length)) {
    throw new Error('Choose a Markdown file with a scene or prose.');
  }
  return { backup: buildBackup(title, outline, format), omittedMetadata: header?.omittedMetadata ?? false, format, canChangeFormat };
}
