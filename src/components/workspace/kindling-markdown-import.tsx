import { useRef, useState, type ChangeEvent, type ReactElement } from 'react';

import { previewKindlingMarkdown, type MarkdownImportFormat } from '@/application/export/kindling-markdown';
import { importCopyTitle } from '@/domain/project/import-title';
import type { ProjectExport } from '@/domain/project/types';

type ImportProps = { onImport: (data: ProjectExport) => Promise<void>; existingTitles: string[] };
const buttonClass = 'min-h-11 rounded border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50';
const copy = {
  en: {
    heading: 'Import Markdown', advanced: 'Advanced interpretation', format: 'Markdown format', plain: 'Single scene (keep all text)',
    manuscript: 'Manuscript', kindling: 'Kindling outline', file: 'Choose Markdown file',
    preview: 'Markdown import preview', accept: 'Import as new project', cancel: 'Cancel Markdown import',
    separate: 'Creates a separate project. Existing projects stay intact.',
    omitted: 'Some file metadata will be skipped. Keep JSON backups for full Ainkwell projects.',
    example: 'First scene excerpt', success: 'Markdown imported as a new project.',
    invalid: 'Choose a UTF-8 Markdown file up to 2 MB. Check the title, synopsis and scene lengths.',
    failed: 'The project could not be imported. Check browser storage, then reload the project list before retrying.',
    standardHelp: '# Title, ## Chapters, ### Scenes. Plain text imports as one scene.',
    kindlingHelp: '# Chapters, ## Scenes. A leading scene quote becomes its synopsis.',
    collision: 'A numbered name keeps this copy separate from earlier imports.',
  },
  fr: {
    heading: 'Importer du Markdown', advanced: 'Interprétation avancée', format: 'Format Markdown', plain: 'Une seule scène (garder tout le texte)',
    manuscript: 'Manuscrit', kindling: 'Plan Kindling', file: 'Choisir le fichier Markdown',
    preview: 'Aperçu de l’import Markdown', accept: 'Importer comme nouveau projet', cancel: 'Annuler l’import Markdown',
    separate: 'Crée un projet distinct. Les projets actuels restent intacts.',
    omitted: 'Certaines métadonnées seront ignorées. Garde le JSON pour les sauvegardes complètes.',
    example: 'Extrait de la première scène', success: 'Le Markdown a été importé dans un nouveau projet.',
    invalid: 'Choisis un fichier Markdown UTF-8 de 2 Mo ou moins et vérifie la longueur des titres, des synopsis et des scènes.',
    failed: 'Le projet n’a pas pu être importé. Vérifie le stockage du navigateur, puis recharge la liste des projets avant de réessayer.',
    standardHelp: '# Titre, ## Chapitres, ### Scènes. Le texte simple forme une scène.',
    kindlingHelp: '# Chapitres, ## Scènes. Une citation au début d’une scène devient son synopsis.',
    collision: 'Un nom numéroté distingue cette copie des imports précédents.',
  },
};

export function KindlingMarkdownImport({ onImport, existingTitles }: ImportProps): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<ReturnType<typeof previewKindlingMarkdown> | null>(null);
  const [source, setSource] = useState<{ text: string; filename: string } | null>(null);
  const language = typeof document !== 'undefined' && /^fr(?:-|$)/i.test(document.documentElement.lang) ? 'fr' : 'en';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imported, setImported] = useState(false);
  const labels = copy[language];

  async function chooseFile(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setPreview(null);
    setError(null);
    setImported(false);
    setBusy(true);
    try {
      if (!/\.(md|markdown)$/iu.test(file.name) || file.size > 2_000_000) throw new Error(labels.invalid);
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      setPreview(previewKindlingMarkdown(text, file.name, { locale: language }));
      setSource({ text, filename: file.name });
    } catch (cause) {
      const message = cause instanceof Error && cause.name === 'Error' ? cause.message : labels.invalid;
      setError(language === 'en' ? message : labels.invalid);
    } finally {
      setBusy(false);
    }
  }

  async function confirm(): Promise<void> {
    if (!preview || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onImport(preview.backup);
      setPreview(null);
      setSource(null);
      setImported(true);
    } catch {
      setError(labels.failed);
    } finally {
      setBusy(false);
    }
  }

  const project = preview?.backup.project;
  const firstScene = project && Object.values(project.scenes)[0];
  return (
    <section className="space-y-3 rounded-lg border border-border p-4">
      <h3 className="font-semibold">{labels.heading}</h3>
      <input type="file" className="hidden" aria-label={labels.file} accept=".md,.markdown" ref={input} onChange={chooseFile} />
      <button type="button" className={buttonClass} disabled={busy} onClick={() => input.current?.click()}>
        {labels.file}
      </button>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {imported && <p role="status">{labels.success}</p>}
      {project && preview && (
        <section aria-label={labels.preview} className="space-y-3 rounded-lg border border-border p-4 [overflow-wrap:anywhere]">
          <h4 className="font-semibold">{importCopyTitle(project.title, existingTitles)}</h4>
          <p className="text-sm">{labels.separate}</p>
          {importCopyTitle(project.title, existingTitles) !== importCopyTitle(project.title, []) && (
            <p className="text-sm">{labels.collision}</p>
          )}
          {preview.omittedMetadata && <p className="text-sm">{labels.omitted}</p>}
          <p className="text-sm">{labels.format} · {labels[preview.format]}</p>
          {preview.canChangeFormat && source && (
            <details className="text-sm">
              <summary className="min-h-11 cursor-pointer">{labels.advanced}</summary>
              <label className="flex flex-col gap-1">{labels.format}
                <select className={buttonClass} value={preview.format} disabled={busy}
                  onChange={event => {
                    try {
                      setPreview(previewKindlingMarkdown(source.text, source.filename, {
                        format: event.target.value as MarkdownImportFormat, locale: language,
                      }));
                      setError(null);
                    } catch {
                      setError(labels.invalid);
                    }
                  }}>
                  <option value="plain">{labels.plain}</option>
                  <option value="manuscript">{labels.manuscript}</option>
                  <option value="kindling">{labels.kindling}</option>
                </select>
              </label>
              <p className="mt-2">{preview.format === 'kindling' ? labels.kindlingHelp :
                preview.format === 'manuscript' ? labels.standardHelp : labels.plain}</p>
            </details>
          )}
          <ol className="max-h-60 list-decimal space-y-2 overflow-auto pl-5">
            {project.chapterOrder.map((id) => (
              <li key={id}>
                {project.chapters[id].title}
                <ol className="list-decimal pl-5">
                  {project.chapters[id].sceneOrder.map((sceneId) => (
                    <li key={sceneId}>{project.scenes[sceneId].title}</li>
                  ))}
                </ol>
              </li>
            ))}
          </ol>
          {firstScene?.content && (
            <details className="text-sm">
              <summary className="min-h-11 cursor-pointer">{labels.example}</summary>
              <p className="whitespace-pre-wrap">{firstScene.content.slice(0, 600)}</p>
            </details>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void confirm()}>
              {labels.accept}
            </button>
            <button type="button" className={buttonClass} disabled={busy} onClick={() => { setPreview(null); setSource(null); setError(null); }}>
              {labels.cancel}
            </button>
          </div>
        </section>
      )}
    </section>
  );
}
