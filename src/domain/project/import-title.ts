export function importCopyTitle(title: string, existingTitles: readonly string[]): string {
  const normalize = (value: string): string => value.trim().normalize('NFC').toLowerCase();
  const existing = new Set(existingTitles.map(normalize));
  for (let copy = 1; copy <= existing.size + 1; copy += 1) {
    const suffix = copy === 1 ? ' (imported)' : ` (imported ${copy})`;
    const candidate = title.slice(0, 120 - suffix.length).trimEnd() + suffix;
    if (!existing.has(normalize(candidate))) return candidate;
  }
  throw new Error('No available imported project title.');
}
