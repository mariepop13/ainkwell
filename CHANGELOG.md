# Changelog

## 0.1.0

First stable release of Ainkwell, a writing workspace that keeps projects in the current browser.

### Writing and planning

- Organize projects into chapters and scenes. Use the outline canvas and scene beats to plan, then draft in Markdown and review the manuscript as a whole.
- Keep characters, places, and relationships in the story bible. Link entries to scenes and recover historical scene links without losing their notes.
- Track writing sessions and goals. Use light or dark themes, with layouts that adapt to narrow and foldable screens.
- Optionally connect OpenRouter for model selection and AI-assisted scene drafts.

### Backups and draft protection

- Export manuscripts as Markdown and projects as JSON. Import validates story bible links before writing and restores prior data if a storage write fails.
- Recover pending scene edits after browser Back and Forward within the same tab session. Scene saves preserve edits to different fields across tabs. If both tabs edit the same field, the conflicting draft stays available in its tab.
- Projects live in browser storage. Keep JSON backups outside the browser before clearing site data or moving to another browser or site address.

### Dependencies and checks

- Update Next.js, Sharp, the validation library and the development toolchain. The release lockfile was checked with npm audit for both production dependencies and the full tree.
- For local development use Node.js 20.19+ on the 20.x line, or Node.js 22.12+. GitHub Actions validates on Node 20.x.
- A live OpenRouter check on a fictional scene displayed the generated draft in the editor. One request to `google/gemma-4-26b-a4b-it:free` returned HTTP 200, with 83 input tokens, 60 output tokens, and a reported cost of $0.00.
