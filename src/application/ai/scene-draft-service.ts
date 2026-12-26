import type { AiSettingsService } from '@/application/ai/ai-settings-service';
import type { SceneDraftRequest, SceneDraftResult } from '@/domain/ai/types';

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';

function buildSystemPrompt(request: SceneDraftRequest): string {
  const entityLines = request.entities
    .map((entity) => `- ${entity.name} (${entity.category}): ${entity.summary.slice(0, 200)}`)
    .join('\n');

  const contextBlock = entityLines
    ? `\nStory context:\n${entityLines}`
    : '';

  return [
    'You are a creative writing assistant. Write immersive, literary prose.',
    `Language: ${request.language}.`,
    'Do not include chapter headings or scene titles.',
    'Return only the scene prose.',
    contextBlock,
  ]
    .filter(Boolean)
    .join('\n');
}

function buildUserPrompt(request: SceneDraftRequest): string {
  const beatLines = request.beats
    .map((beat) => `- [${beat.type}] ${beat.content}`)
    .join('\n');

  return [
    'Write a scene draft based on this outline:',
    '',
    `Title: ${request.sceneTitle}`,
    `Synopsis: ${request.synopsis}`,
    `Beats:\n${beatLines}`,
    '',
    `Write the scene in ${request.language}.`,
    'Follow any explicit length in the synopsis, cover the listed beats in order within that length, and end the scene cleanly.',
  ].join('\n');
}

function stripCodeFences(text: string): string {
  return text.replace(/^```[\w]*\n?/m, '').replace(/\n?```$/m, '').trim();
}

function extractDraftChoice(body: unknown): { content: string | null; finishReason: unknown } | null {
  if (!body || typeof body !== 'object' || !('choices' in body) || !Array.isArray(body.choices)) return null;

  const choice: unknown = body.choices[0];
  if (!choice || typeof choice !== 'object') return null;

  const message = 'message' in choice ? choice.message : null;
  const content = message && typeof message === 'object' && 'content' in message &&
    typeof message.content === 'string' ? message.content : null;
  return { content, finishReason: 'finish_reason' in choice ? choice.finish_reason : undefined };
}

export class SceneDraftService {
  public constructor(private readonly aiSettingsService: AiSettingsService) {}

  public async generateDraft(request: SceneDraftRequest): Promise<SceneDraftResult> {
    if (!this.aiSettingsService.hasKey()) {
      return { state: 'no-api-key' };
    }

    const settings = this.aiSettingsService.loadSettings();
    const apiKey = settings?.openRouterApiKey ?? '';

    try {
      const response = await fetch(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://ainkwell.app',
        },
        body: JSON.stringify({
          model: this.aiSettingsService.getSelectedModel(),
          messages: [
            { role: 'system', content: buildSystemPrompt(request) },
            { role: 'user', content: buildUserPrompt(request) },
          ],
          max_tokens: 2000,
          temperature: 0.7,
        }),
      });

      if (!response.ok) {
        return { state: 'api-error', message: `${response.status}: ${response.statusText}` };
      }

      const body: unknown = await response.json();
      const choice = extractDraftChoice(body);
      if (choice?.finishReason === 'length') {
        return { state: 'incomplete' };
      }

      const draft = choice?.content ? stripCodeFences(choice.content) : '';
      if (!draft) {
        return { state: 'api-error', message: 'Unexpected response format from API.' };
      }

      return { state: 'success', draft };
    } catch {
      return { state: 'api-error', message: 'Network error. Check your connection.' };
    }
  }
}
