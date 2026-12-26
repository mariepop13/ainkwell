export class MissingCodexLinkReferenceError extends Error {
  public constructor(reference: 'entity' | 'scene') {
    super(`A Codex scene link references a missing ${reference}.`);
    this.name = 'MissingCodexLinkReferenceError';
  }
}
