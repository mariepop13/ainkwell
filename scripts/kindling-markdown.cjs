const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');

const entry = new URL(process.env.AINKWELL_MARKDOWN_URL || 'http://127.0.0.1:' + (process.env.PORT || '3000') + '/workspace');
const manuscript = readFileSync(resolve(__dirname, '../docs/test-fixtures/fictional-lighthouse.md'));
const expected = '\nThe fictional keeper lit a paper lantern.\n\nA cardboard boat drifted past the window.\n\n';
const projectsKey = 'ainkwell.projects.v1';

async function openWorkspace(t, viewport) {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2.625, serviceWorkers: 'block' });
  await page.route('**/*', route => new URL(route.request().url()).origin === entry.origin ? route.continue() : route.abort());
  await page.goto(entry.href);
  await page.getByText('No projects yet. Create your first project.').waitFor();
  return page;
}

async function pick(page, buffer, name, label = 'Choose Markdown file') {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: label }).click();
  await (await chooser).setFiles({ name, mimeType: 'text/markdown', buffer });
}

test('preview, cancel, import and keep a numbered duplicate on the folded workspace', async t => {
  const page = await openWorkspace(t, { width: 475, height: 638 });
  const snapshot = () => page.evaluate(key => localStorage.getItem(key), projectsKey);
  const preview = page.getByRole('region', { name: 'Markdown import preview' });
  const imports = page.getByRole('heading', { name: 'Import Markdown' }).locator('..');
  assert.equal(await imports.getByRole('combobox').count(), 0);

  await pick(page, manuscript, 'lighthouse.md');
  await preview.getByText('First Light', { exact: true }).waitFor();
  assert.match(await preview.innerText(), /Markdown format · Manuscript/u);
  assert.equal(await preview.getByRole('combobox').isVisible(), false);
  assert.match(await preview.innerText(), /The Island[\s\S]*First Light[\s\S]*At the Jetty[\s\S]*The Return[\s\S]*A Light in the Fog/u);
  assert.equal(await snapshot(), null);
  assert.equal(await preview.evaluate(node => node.getBoundingClientRect().right <= innerWidth), true);
  await page.getByRole('button', { name: 'Import as new project' }).click();
  await page.getByText('Markdown imported as a new project.').waitFor();
  const original = JSON.parse(await snapshot()).projects[0];

  await pick(page, manuscript, 'lighthouse.md');
  await preview.getByText('The Paper Lighthouse (imported 2)', { exact: true }).waitFor();
  const beforeCancel = await snapshot();
  await page.getByRole('button', { name: 'Cancel Markdown import' }).click();
  await preview.waitFor({ state: 'hidden' });
  assert.equal(await snapshot(), beforeCancel);

  await pick(page, manuscript, 'lighthouse.md');
  await page.getByRole('button', { name: 'Import as new project' }).click();
  await preview.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: 'The Paper Lighthouse (imported 2)', exact: true }).waitFor();
  const projects = JSON.parse(await snapshot()).projects;
  assert.equal(projects.length, 2);
  assert.deepEqual(projects.find(project => project.id === original.id), original);
  const projectLink = page.getByRole('link', { name: 'Open', exact: true }).first();
  await projectLink.click();
  await page.getByText('First Light', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Open', exact: true }).first().click();
  const editor = page.getByLabel('Markdown content');
  assert.equal(await editor.inputValue(), expected);
  await page.reload();
  assert.equal(await editor.inputValue(), expected);
});

test('preserve multilingual Unicode text in a Kindling outline on the unfolded workspace', async t => {
  const page = await openWorkspace(t, { width: 932, height: 553 });
  const outline = Buffer.from('---\ntitle: The Lock\nauthor: Fictional author\n---\n# The Bay\n## Arrival\n> At dawn.\nGood evening. À demain. また明日。 إلى الغد.\n');
  await pick(page, outline, 'outline.md');
  const preview = page.getByRole('region', { name: 'Markdown import preview' });
  await preview.getByText('Arrival', { exact: true }).waitFor();
  assert.match(await preview.innerText(), /Markdown format · Kindling outline/u);
  assert.match(await preview.innerText(), /metadata will be skipped/u);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), projectsKey), null);
  await page.getByRole('button', { name: 'Import as new project' }).click();
  await page.getByText('Markdown imported as a new project.').waitFor();
  const project = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).projects[0], projectsKey);
  assert.equal(project.settings.language, 'en');
  const scene = Object.values(project.scenes)[0];
  assert.equal(scene.synopsis, 'At dawn.');
  assert.equal(scene.content, 'Good evening. À demain. また明日。 إلى الغد.\n');
});

test('keep ambiguous Markdown as one scene, allow an override and cancel without writing', async t => {
  const page = await openWorkspace(t, { width: 475, height: 638 });
  await pick(page, Buffer.from('# Notebook\n## Section\nA fictional paragraph.'), 'notes.md');
  const preview = page.getByRole('region', { name: 'Markdown import preview' });
  await preview.getByText('Scene 1', { exact: true }).waitFor();
  await preview.getByText('Advanced interpretation', { exact: true }).click();
  await preview.getByLabel('Markdown format').selectOption('kindling');
  await preview.getByText('Section', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Cancel Markdown import' }).click();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), projectsKey), null);
});
