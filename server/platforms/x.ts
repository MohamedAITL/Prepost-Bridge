import { fieldContains, findVisible, nudgeTextField, pollUntil, readFieldText, requireAttached, requireVisible, setFiles, visibleText, fillTextField, openUrl } from '../automation/helpers';
import type { Page } from 'playwright';
import { observeOnly } from '../automation/safeActions';
import { detectSessionWith, openWithSession } from '../automation/session';
import { X } from './selectors/x';
import type { PlatformModule } from './types';

/** The composer's Post button: the dialog's when the compose dialog is open (Home has its own behind it). */
async function postButton(page: Page) {
  const inDialog = page.locator('[role="dialog"]').getByRole('button', { name: X.postButtonName }).filter({ visible: true });
  return (await inDialog.count()) ? inDialog.first() : page.getByRole('button', { name: X.postButtonName }).filter({ visible: true }).first();
}

export const xModule: PlatformModule = {
  id: 'x',
  label: 'X',
  entryUrl: X.homeUrl,

  detectSession: (page) => detectSessionWith(page, X.session),

  async prepare(ctx) {
    const { page, content } = ctx;
    await ctx.step('Open X and check sign-in', () => openWithSession(ctx, xModule, X.composeUrl));

    ctx.setStatus('preparing', 'Opening the post composer…', 20);
    // After a login redirect X may land on /home; the compose URL opens the composer dialog.
    let box = await findVisible(page, X.textbox, 15_000);
    if (!box) {
      await openUrl(page, X.composeUrl);
      box = await ctx.step('Locate post text box', () => requireVisible(page, X.textbox, 30_000, 'post text box'));
    }

    if (content.text) {
      ctx.setStatus('filling', 'Filling the post text…', 35);
      await ctx.step('Fill post text', () => fillTextField(page, box!, content.text));
    }

    if (content.media.length) {
      ctx.setStatus('uploading', `Uploading ${content.media.length} file(s)…`, 50);
      // Chrome slows hidden tabs so much that a video never finishes (or even shows) in one.
      if (content.media.some((m) => m.item.kind === 'video')) await ctx.showTab('the video uploads');
      const input = await ctx.step('Locate media input', () => requireAttached(page, X.fileInput, 15_000, 'media upload input'));
      await ctx.step('Attach media files', () => setFiles(input, content.media.map((m) => m.path)));

      const totalBytes = content.media.reduce((s, m) => s + m.item.size, 0);
      const timeout = 120_000 + Math.ceil(totalBytes / (256 * 1024)) * 1000; // ≥256 KB/s
      const expected = content.media.length;
      const done = await ctx.step('Wait for media upload', () =>
        pollUntil(async () => {
          const err = await visibleText(page, X.mediaErrors);
          if (err) throw new Error(`X rejected the media: ${err}`);
          const retry = page.getByRole('button', { name: X.retryUpload }).filter({ visible: true });
          if (await retry.count()) throw new Error(`X couldn't upload the media (${await retry.first().getAttribute('aria-label')}). Check the file and press Retry.`);
          const shown = await page.locator(X.attachmentMedia).count();
          const progress = page.locator(X.uploadProgress);
          const busy = (await progress.count()) > 0;
          const stage = busy ? ((await progress.first().getAttribute('aria-label').catch(() => null)) ?? 'uploading…') : '';
          ctx.setStatus('uploading', `Media attached: ${Math.min(shown, expected)}/${expected}${busy ? ` (${stage})` : ''}`, 60);
          return shown >= expected && !busy;
        }, timeout, 1000),
      );
      const err = await visibleText(page, X.mediaErrors);
      if (err) throw new Error(`X rejected the media: ${err}`);
      const shown = await page.locator(X.attachmentMedia).count();
      ctx.check(`Media attached (${expected})`, done ? 'pass' : shown > 0 ? 'unverified' : 'fail', done ? undefined : `Composer shows ${shown} preview(s); upload may still be processing.`);
      if (!done) await ctx.snapshot('x-media');
      await ctx.hideTab();
    }

    ctx.setStatus('verifying', 'Verifying the composer…', 90);
    // X's 2026-11 composer ignores text set all at once (Post stays disabled) until a key is typed,
    // and adding media resets that: so the keystroke comes last.
    if (content.text) await ctx.step('Confirm the text with a keystroke', () => nudgeTextField(page, box));
    if (content.text) {
      const ok = await fieldContains(box, content.text);
      ctx.check('Post text matches', ok ? 'pass' : 'fail', ok ? undefined : 'The composer text differs from your text.');
      if (!ok) await ctx.snapshot('x-text');
    }
    // X enables Post a moment after the keystroke.
    const button = await postButton(page);
    await pollUntil(async () => (await observeOnly(button)).enabled, 5000, 250);
    const post = await observeOnly(button);
    ctx.check('Composer open with Post button', post.visible && post.enabled ? 'pass' : 'unverified', post.visible && !post.enabled ? 'Post button is disabled; X may consider the post invalid (e.g. too long).' : undefined);
    if (!(post.visible && post.enabled)) await ctx.snapshot('x-post-button');
  },

  async publish(ctx) {
    const { page, content } = ctx;
    // Last guard: X enables Post while a video is still uploading, and would then post the text alone.
    if (content.media.length) {
      const shown = await page.locator(X.attachmentMedia).count();
      const busy = (await page.locator(X.uploadProgress).count()) > 0;
      if (busy || shown < content.media.length) throw new Error(`Not posted: ${busy ? 'X is still processing the media' : 'the media is no longer in the composer'} (${shown}/${content.media.length} attached).`);
    }
    const inDialog = page.url().includes('/compose/');
    const box = await findVisible(page, X.textbox, 5000);
    await ctx.publishClick(await postButton(page), 'Post');
    // The compose dialog leaves /compose/post once sent; the inline composer on Home empties instead.
    const sent = await pollUntil(async () => {
      const emptied = !!box && !(await readFieldText(box).catch(() => 'x')).trim() && (await page.locator(X.attachmentMedia).count()) === 0;
      if (inDialog ? !page.url().includes('/compose/') : emptied) return true;
      const err = await visibleText(page, [...X.mediaErrors, ...X.postErrors]);
      if (err) throw new Error(`X reported: ${err}`);
      return false;
    }, 60_000, 1000);
    if (!sent) throw new Error('X did not confirm the post: the composer is still open.');
    ctx.check('Posted on X', 'pass');
  },
};
