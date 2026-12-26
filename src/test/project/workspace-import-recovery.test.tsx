import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { WorkspacePageContent } from '@/components/workspace/workspace-page-content';
import { LocalProjectRepository } from '@/data/project/local-project-repository';
import { MissingCodexLinkReferenceError } from '@/domain/project/import-error';

const projectId = '11111111-1111-4111-8111-111111111111';
const timestamp = '2025-01-01T00:00:00.000Z';
const backup = {
  version: 1, exportedAt: timestamp, bible: null, sessions: null,
  project: {
    id: projectId, title: 'Synthetic backup', description: '', createdAt: timestamp, updatedAt: timestamp,
    stats: { wordCount: 0, sceneCount: 0, chapterCount: 0 },
    settings: { language: 'en', targetWordCount: null }, chapterOrder: [], chapters: {}, scenes: {},
  },
};

function renderWorkspace(onImportProject: () => void) {
  return render(<WorkspacePageContent
    projects={[]} loading={false} errorMessage={null} editingProjectId={null} submitting={false}
    onRetry={vi.fn()} onCreateProject={vi.fn()} onImportProject={onImportProject}
    onEditProject={vi.fn()} onCancelEdit={vi.fn()} onUpdateProject={vi.fn()} onDeleteProject={vi.fn()}
  />);
}

afterEach(() => vi.restoreAllMocks());

describe('workspace JSON import failure', () => {
  it.each([
    {
      error: new AggregateError([new Error('write denied'), new Error('cleanup denied')], 'recovery incomplete'),
      message: 'Import failed and recovery could not be completed.',
    },
    {
      error: new DOMException('Storage full', 'QuotaExceededError'),
      message: 'Not enough browser storage to import this project.',
    },
    {
      error: new MissingCodexLinkReferenceError('entity'),
      message: 'Import canceled. A Codex scene link references a missing entity.',
    },
    {
      error: new MissingCodexLinkReferenceError('scene'),
      message: 'Import canceled. A Codex scene link references a missing scene.',
    },
    {
      error: new Error('invalid shape'),
      message: 'Invalid backup file.',
    },
  ])('shows the appropriate failure message and allows another selection', async ({ error, message }) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(LocalProjectRepository.prototype, 'importProject').mockRejectedValue(error);
    const onImportProject = vi.fn();
    const { container } = renderWorkspace(onImportProject);
    const file = new File([JSON.stringify(backup)], 'synthetic-backup.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => JSON.stringify(backup) });
    const input = container.querySelector('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: 'Import JSON backup' })).toBeEnabled();
    expect(onImportProject).not.toHaveBeenCalled();
    if (error instanceof AggregateError) {
      expect(screen.getByRole('alert')).toHaveTextContent('Some imported data may remain.');
      expect(screen.getByRole('alert')).toHaveTextContent('Keep your backup and reload');
    }
  });
});
