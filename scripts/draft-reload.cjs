const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');

const origin = 'http://127.0.0.1:' + (process.env.PORT || '3000');
const saved = 'Le phare était éteint.';
const draft = saved + '\n\n**À minuit**, une lumière a traversé la baie.';

async function openScene(page) {
  await page.goto(origin);
  await page.getByRole('link', { name: 'Open Project Workspace' }).first().click();
  await page.getByText('No projects yet. Create your first project.').waitFor();
  await page.getByPlaceholder('My writing project').fill('Reload test');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByText('Reload test', { exact: true }).waitFor();
  const open = page.getByRole('link', { name: 'Open', exact: true });
  await open.click();
  await page.getByText('Scene 1', { exact: true }).waitFor();
  await open.click();
  const editor = page.getByLabel('Markdown content');
  await editor.waitFor();
  return editor;
}

async function storedContent(page) {
  return page.evaluate(() => {
    const { projects } = JSON.parse(localStorage.getItem('ainkwell.projects.v1'));
    return Object.values(projects[0].scenes)[0].content;
  });
}

async function stageDraft(page) {
  const editor = await openScene(page);
  const savedLabel = page.getByText(/^Saved at /);
  await editor.fill(saved);
  await savedLabel.waitFor();
  assert.equal(await storedContent(page), saved);

  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 60000);
  await editor.press('Control+End');
  await page.keyboard.insertText(draft.slice(saved.length));
  await page.getByText('Unsaved changes').waitFor();
  assert.equal(await storedContent(page), saved);

}

async function checkRecovery(page) {
  await stageDraft(page);
  const editor = page.getByLabel('Markdown content');
  const savedLabel = page.getByText(/^Saved at /);
  page.once('dialog', dialog => dialog.accept());
  await page.reload();
  await page.clock.resume();
  assert.equal(await editor.inputValue(), draft);
  await savedLabel.waitFor();
  assert.equal(await storedContent(page), draft);

  await page.reload();
  assert.equal(await editor.inputValue(), draft);
}

for (const [width, height] of [[1280, 800], [475, 638], [932, 553]]) {
  test(`recover unsaved scene text after reload at ${width}x${height}`, async t => {
    const browser = await chromium.launch({ channel: 'chrome' });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block' });
    page.setDefaultTimeout(60000);
    await page.route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
    );
    await checkRecovery(page);
  });
}

async function openProfile(profile) {
  const browser = await chromium.launchPersistentContext(profile, {
    channel: 'chrome',
    serviceWorkers: 'block',
  });
  await browser.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
  );
  const page = browser.pages()[0];
  page.setDefaultTimeout(60000);
  return { browser, page };
}

test('recovers the last pending text in a new Chrome process and clears the saved draft', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'ainkwell-draft-restart-'));
  let browser;
  try {
    const first = await openProfile(profile);
    browser = first.browser;
    await stageDraft(first.page);
    const url = first.page.url();
    const entry = await first.page.evaluate(() => {
      const key = Object.keys(localStorage).find(item => item.startsWith('ainkwell:scene-draft:'));
      return [key, localStorage.getItem(key)];
    });
    assert.ok(entry[0] && entry[1]);
    await browser.close();

    const reopened = await openProfile(profile);
    browser = reopened.browser;
    await reopened.page.goto(url);
    assert.equal(await reopened.page.getByLabel('Markdown content').inputValue(), draft);
    await reopened.page.getByText(/^Saved at /).waitFor();
    assert.equal(await storedContent(reopened.page), draft);
    const pending = await reopened.page.evaluate(() => Object.keys(localStorage)
      .filter(key => key.startsWith('ainkwell:scene-draft:')));
    assert.deepEqual(pending, []);
    await checkStaleDraft(reopened.page, url, entry);
  } finally {
    await browser?.close();
    await rm(profile, { recursive: true, force: true });
  }
});

async function checkStaleDraft(page, sceneUrl, entry) {
  const obsolete = JSON.parse(entry[1]);
  obsolete.draft.content = 'Un ancien brouillon qui ne doit pas revenir.';
  const stale = JSON.stringify(obsolete);
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [entry[0], stale]);
  await page.goto(sceneUrl.slice(0, sceneUrl.lastIndexOf('/scene/')));
  await page.getByRole('button', { name: '+ Add scene', exact: true }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByText('Scene 2', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Open', exact: true }).last().click();
  assert.equal(await page.getByLabel('Markdown content').inputValue(), '');
  assert.equal(await page.evaluate(key => localStorage.getItem(key), entry[0]), stale);

  await page.goto(sceneUrl);
  assert.equal(await page.getByLabel('Markdown content').inputValue(), draft);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), entry[0]), null);
  assert.equal(await storedContent(page), draft);
}
