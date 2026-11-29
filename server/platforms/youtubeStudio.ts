import type { Locator, Page } from 'playwright';
import { fieldContains, fillTextField, findAttached, findVisible, pollUntil, requireAttached, requireVisible, setFiles, openUrl, readFieldText, normalizeForCompare } from '../automation/helpers';
import { observeOnly, safeClick } from '../automation/safeActions';
import { detectSessionWith, openWithSession } from '../automation/session';
import { YT } from './selectors/youtube';
import type { PlatformModule, PrepareContext } from './types';
import type { YouTubeChannel } from '../../shared/types';

async function progressText(page: Page): Promise<string> {
  const label = await findVisible(page, YT.progressLabel, 0);
  return label ? (await label.innerText()).replace(/\s+/g, ' ').trim() : '';
}

async function dialogError(page: Page): Promise<string | null> {
  const el = await findVisible(page, YT.dialogErrors, 0);
  const text = el ? (await el.innerText()).trim() : '';
  return text || null;
}

async function isChecked(page: Page, selector: string) {
  return page
    .locator(selector)
    .first()
    .evaluate((el) => el.hasAttribute('checked') || el.getAttribute('aria-checked') === 'true')
    .catch(() => false);
}

async function waitForUploadTransfer(ctx: PrepareContext, sizeBytes: number): Promise<boolean> {
  const { page } = ctx;
  const timeout = 10 * 60_000 + Math.ceil(sizeBytes / (256 * 1024)) * 1000;
  const done = await pollUntil(async () => {
    const text = await progressText(page);
    if (YT.uploadFailed.test(text)) throw new Error(`YouTube reported: ${text}`);
    if (text) ctx.setStatus('uploading', `YouTube: ${text}`, 70);
    return !!text && !YT.stillUploading.test(text);
  }, timeout, 2000);
  return !!done;
}

/**
 * Channel post (Posts tab): expand the composer, fill the text, attach images, stop before
 * "Publish". Runs on youtube.com, not Studio.
 */
const foldName = (t: string) =>
  t
    .normalize('NFC')
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Name of the channel YouTube is currently acting as (heading of the channel page). */
/** A youtube.com channel page (not YouTube Studio, whose addresses also contain /channel/). */
export const CHANNEL_PAGE = /^https:\/\/(www\.|m\.)?youtube\.com\/(@[^/?#]+|channel\/[^/?#]+)/;

/** Name of the channel YouTube is currently acting as (heading of its channel page). */
async function activeChannelName(page: Page): Promise<string | null> {
  // Right after a channel switch YouTube is still redirecting: a slow load isn't an error.
  await page.goto(YT.post.profileUrl, { waitUntil: 'commit', timeout: 60_000 }).catch(() => undefined);
  if (!(await pollUntil(async () => CHANNEL_PAGE.test(page.url()), 30_000))) return null;
  const heading = page.getByRole('heading', { level: 1 }).filter({ visible: true }).first();
  // Read until the heading is non-empty and the same twice in a row (the page renders in stages).
  let last = '';
  return pollUntil(async () => {
    if (!CHANNEL_PAGE.test(page.url())) return null;
    const text = (await heading.innerText({ timeout: 3000 }).catch(() => '')).trim();
    const stable = text && text === last ? text : null;
    last = text;
    return stable;
  }, 20_000, 700);
}

/** The channel switcher's entries; with `want`, keeps reading until that channel has loaded. */
async function switcherItems(page: Page, want?: string) {
  await page.goto(YT.channels.switcherUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);
  const read = async () => {
    const items = page.locator(YT.channels.item);
    const out: { channel: YouTubeChannel; item: Locator }[] = [];
    const n = await items.count();
    for (let i = 0; i < n; i++) {
      const lines = (await items.nth(i).innerText({ timeout: 3000 }).catch(() => '')).split('\n').map((l) => l.trim()).filter(Boolean);
      if (lines.length) out.push({ channel: { name: lines[0], handle: lines.find((l) => l.startsWith('@')) ?? '' }, item: items.nth(i) });
    }
    return out;
  };
  // The list fills in progressively: wait for the wanted channel, or for the list to stop growing.
  let lastCount = -1;
  const found = await pollUntil(async () => {
    const list = await read();
    if (want ? list.some((c) => foldName(c.channel.name) === foldName(want)) : list.length > 0 && list.length === lastCount) return list;
    lastCount = list.length;
    return null;
  }, 20_000, 800);
  return found ?? (await read());
}

/** The channels this Google account can switch to (from YouTube's channel switcher). */
export async function readYouTubeChannels(page: Page): Promise<YouTubeChannel[]> {
  const state = await pollUntil(async () => {
    await openUrl(page, YT.channels.switcherUrl);
    const s = await youtubeStudioModule.detectSession(page);
    return s === 'unknown' ? null : s;
  }, 30_000, 2000);
  if (state && state !== 'logged_in') throw new Error('Sign in to YouTube in this Chrome first.');
  const channels = (await switcherItems(page)).map((c) => c.channel);
  if (!channels.length) throw new Error('No channels found on YouTube\'s channel switcher. Add them by hand instead.');
  return channels;
}

/** Make YouTube act as this channel (switching is browser-wide), then confirm it. */
async function ensureChannel(ctx: PrepareContext, name: string) {
  const { page } = ctx;
  // A hidden tab may not render the channel's heading: show it before giving up on reading it.
  const readChannel = async () => {
    const found = await activeChannelName(page);
    if (found) return found;
    await ctx.showTab('YouTube switches channel');
    return activeChannelName(page);
  };
  const current = await readChannel();
  if (current && foldName(current) === foldName(name)) {
    ctx.check(`Channel "${name}"`, 'pass');
    return;
  }
  let now = current;
  for (let attempt = 1; attempt <= 2; attempt++) {
    ctx.setStatus('preparing', `Switching YouTube to "${name}"${attempt > 1 ? ' (second try)' : ''}…`, 12);
    const entry = (await switcherItems(page, name)).find((c) => foldName(c.channel.name) === foldName(name));
    if (entry) {
      const before = page.url();
      await safeClick(entry.item, `Channel "${name}"`, { forbiddenSelectors: YT.forbidden });
      await pollUntil(async () => page.url() !== before, 20_000, 500);
    } else {
      ctx.log(`"${name}" did not appear on the channel switcher (attempt ${attempt})`, 'warn');
    }
    now = await readChannel();
    if (now && foldName(now) === foldName(name)) {
      ctx.check(`Channel "${name}"`, 'pass', current ? `Switched from "${current}"` : undefined);
      return;
    }
  }
  await ctx.snapshot('youtube-channel');
  ctx.setStatus('needs_attention', `Please switch YouTube to "${name}"`, 12);
  await ctx.waitForUser(`Could not switch YouTube to "${name}" automatically (it's on "${now ?? 'unknown'}"). Press Show tab, use your avatar menu → Switch account → "${name}", then press Continue.`, {
    until: async () => foldName((await page.getByRole('heading', { level: 1 }).first().innerText().catch(() => '')) || '') === foldName(name),
  });
  const confirmed = await activeChannelName(page);
  ctx.check(`Channel "${name}"`, confirmed && foldName(confirmed) === foldName(name) ? 'pass' : 'fail', confirmed ? `Active channel: ${confirmed}` : undefined);
}

/** Loaded, visible images (not icons or empty placeholders). */
async function countVisibleImages(page: Page, selector: string): Promise<number> {
  return page.locator(selector).evaluateAll((els) =>
    els.filter((el) => {
      const img = el as HTMLImageElement;
      const r = img.getBoundingClientRect();
      return r.width >= 24 && r.height >= 24 && img.complete && img.naturalWidth > 0;
    }).length,
  );
}

async function preparePost(ctx: PrepareContext) {
  const { page, content } = ctx;
  const P = YT.post;
  const images = content.media.filter((m) => m.item.kind === 'image');

  await ctx.step('Open YouTube and check sign-in', () => openWithSession(ctx, youtubeStudioModule, P.profileUrl));
  if (content.youtube?.channel) {
    await ctx.step('Switch to the selected channel', () => ensureChannel(ctx, content.youtube!.channel));
    await openUrl(page, P.profileUrl);
  }
  ctx.setStatus('preparing', 'Opening your channel\'s Posts tab…', 20);
  const channel = await pollUntil(async () => P.channelUrl.exec(page.url())?.[0] ?? null, 20_000);
  if (!channel) throw new Error('Could not find your YouTube channel. Make sure this Google account has a channel.');
  await openUrl(page, `https://www.${channel}/posts`);

  const placeholder = await ctx.step('Locate the post composer', () => requireVisible(page, P.placeholder, 30_000, 'post composer'));
  await ctx.step('Open the post composer', () => safeClick(placeholder, 'Post composer', { forbiddenSelectors: YT.forbidden }));
  const box = await ctx.step('Locate post text box', () => requireVisible(page, P.textbox, 15_000, 'post text box'));

  if (content.text) {
    ctx.setStatus('filling', 'Filling the post text…', 40);
    await ctx.step('Fill post text', () => fillTextField(page, box, content.text));
  }

  if (images.length) {
    ctx.setStatus('uploading', `Adding ${images.length} image(s)…`, 55);
    // Always open the picker through "Add image": its inputs exist in the page before that, but
    // files set on the inactive picker are ignored.
    const picker = page.locator(`${P.dialog} ytd-backstage-multi-image-select-renderer`).first();
    if (!(await picker.isVisible().catch(() => false))) {
      const button = page.locator(P.dialog).getByRole('button', { name: P.addImageButton });
      await ctx.step('Open image picker', () => safeClick(button, 'Add image', { forbiddenSelectors: YT.forbidden }));
      await ctx.step('Wait for image picker', () => picker.waitFor({ state: 'visible', timeout: 15_000 }));
    }
    const before = await countVisibleImages(page, P.thumbnails);
    const input = await ctx.step('Locate image input', () => requireAttached(page, P.imageInput, 15_000, 'image upload input'));
    await ctx.step('Attach images', () => setFiles(input, images.map((m) => m.path)));
    const timeout = 60_000 + Math.ceil(images.reduce((n, m) => n + m.item.size, 0) / (256 * 1024)) * 1000;
    const shown = await ctx.step('Wait for image previews', () =>
      pollUntil(async () => {
        const n = (await countVisibleImages(page, P.thumbnails)) - before;
        ctx.setStatus('uploading', `Images added: ${Math.max(0, Math.min(n, images.length))}/${images.length}`, 65);
        return n >= images.length ? n : null;
      }, timeout, 1000),
    );
    if (shown) ctx.check(`Images added (${images.length})`, 'pass');
    else {
      ctx.check(`Images added (${images.length})`, 'unverified', 'Could not count the image previews; check them in the composer.');
      await ctx.snapshot('youtube-post-images');
    }
  }

  ctx.setStatus('verifying', 'Verifying the post…', 90);
  if (content.text) ctx.check('Post text matches', (await fieldContains(box, content.text)) ? 'pass' : 'fail');
  const publish = await observeOnly(page.locator(P.submitButton));
  ctx.check('Post composer open', publish.visible ? 'pass' : 'unverified');
}

/** The upload dialog's current step, by its tab title ("Details", "Éligibilité aux annonces"…). */
async function currentStepName(page: Page): Promise<string> {
  const tab = await page.locator('ytcp-uploads-dialog').getByRole('tab', { selected: true }).first().innerText({ timeout: 3000 }).catch(() => '');
  return tab.trim();
}

async function onAdSuitabilityStep(page: Page): Promise<boolean> {
  return !!(await findVisible(page, [YT.adSuitability.step], 0)) || YT.adSuitability.stepTab.test(await currentStepName(page));
}

/** Tick "None of the above" and submit the rating (you chose to always answer it this way). */
async function rateNoneOfTheAbove(page: Page) {
  const A = YT.adSuitability;
  const dialog = page.locator('ytcp-uploads-dialog');
  const none = page.locator(A.noneOfTheAbove).or(dialog.getByRole('checkbox', { name: A.noneName })).filter({ visible: true }).first();
  if (!(await none.count())) throw new Error('Could not find "None of the above" on the Ad suitability step.');
  await safeClick(none, 'None of the above', { forbiddenSelectors: YT.forbidden });
  const submit = page.locator(A.submit);
  if (!(await pollUntil(async () => (await observeOnly(submit)).enabled, 10_000, 250))) throw new Error('YouTube did not accept "None of the above".');
  await safeClick(submit, 'Submit rating', { forbiddenSelectors: YT.forbidden });
}

/**
 * Click Next up to the Visibility step. Returns null once there, or the name of the step waiting
 * for you. The step count varies: monetized channels add Rights management and Ad suitability, and
 * Next stays disabled on Ad suitability until it's answered: Prepost always answers "None of the
 * above" (your standing choice).
 */
export async function advanceToVisibility(page: Page, onRated: () => void = () => undefined, log: (m: string) => void = () => undefined): Promise<string | null> {
  const next = page.locator(YT.nextButton);
  let rated = false;
  for (let i = 0; i < 8; i++) {
    if (await findVisible(page, YT.visibilityStep, 0)) return null;
    // Answer the rating as soon as its step shows: Next stays disabled there until it's submitted.
    if (!rated && (await onAdSuitabilityStep(page))) {
      await rateNoneOfTheAbove(page);
      rated = true;
      onRated();
      continue;
    }
    if (!(await pollUntil(async () => (await observeOnly(next)).enabled, 4000, 250))) {
      log(`Next stays disabled on "${(await currentStepName(page)) || '?'}"${rated ? ' after answering Ad suitability' : ''}`);
      break;
    }
    await safeClick(next, 'Next', { forbiddenSelectors: YT.forbidden });
    const e = await dialogError(page);
    if (e) throw new Error(`YouTube blocked the next step: ${e}`);
    await new Promise((r) => setTimeout(r, 600)); // the step changes with an animation
  }
  if (await findVisible(page, YT.visibilityStep, 3000)) return null;
  return (await currentStepName(page)) || 'the current step';
}

/** Auto-publish, channel post: press Post, then wait for the composer to empty. */
async function publishPost(ctx: PrepareContext) {
  const { page } = ctx;
  const P = YT.post;
  await ctx.publishClick(page.locator(P.submitButton), 'Post');
  const done = await pollUntil(async () => {
    const box = await findVisible(page, P.textbox, 0);
    return !box || !(await readFieldText(box).catch(() => 'x')).trim();
  }, 60_000, 1000);
  if (!done) throw new Error('YouTube did not confirm the post: the composer still holds the text.');
  ctx.check('Posted on YouTube', 'pass');
}

/** Auto-publish, video: go to the Visibility step, choose the visibility (Public by default), press Publish/Save. */
async function publishVideo(ctx: PrepareContext) {
  const { page, content } = ctx;
  const waiting = await advanceToVisibility(page, undefined, (m) => ctx.log(m, 'warn'));
  if (waiting) throw new Error(`Stopped before publishing: YouTube needs your answer on "${waiting}".`);
  const want = content.youtube!.visibility;
  const vis = want === 'unset' ? 'public' : want;
  const sel = YT.visibility[vis];
  if (!(await isChecked(page, sel))) await safeClick(page.locator(sel), `Visibility: ${vis}`, { forbiddenSelectors: YT.forbidden });
  if (!(await isChecked(page, sel))) throw new Error(`Could not select "${vis}" visibility.`);
  // Studio then shows its own dialog above the upload dialog, which stays open with Publish greyed:
  // "Video published" / "Vidéo mise en ligne", or "Video processing" (public once processed). Any new
  // dialog without the upload dialog's button and without a Publish button means YouTube took it.
  const accepted = page
    .getByRole('dialog')
    .filter({ visible: true })
    .filter({ hasNot: page.locator('#done-button') })
    .filter({ hasNot: page.getByRole('button', { name: YT.confirmPublish }) });
  const dialogsBefore = await accepted.count();
  await ctx.publishClick(page.locator(YT.doneButton), vis === 'public' ? 'Publish' : 'Save');
  // A public video asks to confirm with a second Publish, in a dialog above the upload dialog.
  const confirm = page.getByRole('button', { name: YT.confirmPublish }).filter({ visible: true }).and(page.locator(`:not(${YT.doneButton}, ${YT.doneButton} *)`));
  let confirmed = false;
  const done = await pollUntil(async () => {
    const e = await dialogError(page);
    if (e) throw new Error(`YouTube reported: ${e}`);
    if (!confirmed && (await confirm.count())) {
      confirmed = true;
      await ctx.publishClick(confirm, 'Publish (confirm)');
      return false;
    }
    return (await accepted.count()) > dialogsBefore || !!(await findVisible(page, YT.publishedDialog, 0)) || !(await findVisible(page, [YT.doneButton], 0));
  }, 90_000, 500);
  if (!done) throw new Error('YouTube did not confirm: the upload dialog is still open.');
  ctx.check(`Video ${vis === 'public' ? 'published' : `saved as ${vis}`}`, 'pass');
}

export const youtubeStudioModule: PlatformModule = {
  id: 'youtube',
  label: 'YouTube Studio',
  entryUrl: YT.studioUrl,

  detectSession: (page) => detectSessionWith(page, YT.session),

  async prepare(ctx) {
    const { page, content } = ctx;
    const yt = content.youtube!;
    if (yt.postType === 'post') return preparePost(ctx);
    const video = content.media.find((m) => m.item.kind === 'video');
    if (!video) throw new Error('No video file selected for YouTube.');

    // With a channel to switch to, Studio would only be loaded twice: check sign-in on the lighter page.
    await ctx.step('Open YouTube Studio and check sign-in', () => openWithSession(ctx, youtubeStudioModule, yt.channel ? YT.post.profileUrl : YT.uploadUrl));
    if (yt.channel) {
      await ctx.step('Switch to the selected channel', () => ensureChannel(ctx, yt.channel));
      await openUrl(page, YT.uploadUrl);
    }

    ctx.setStatus('preparing', 'Opening the upload dialog…', 15);
    let dialog = await findVisible(page, YT.uploadsDialog, 30_000);
    const studioChannel = /studio\.youtube\.com\/channel\/([^/?#]+)/.exec(page.url())?.[1];
    if (!dialog && studioChannel) {
      // youtube.com/upload can land on the Studio dashboard with the dialog closed.
      await openUrl(page, `https://studio.youtube.com/channel/${studioChannel}/videos/upload?d=ud`);
      dialog = await findVisible(page, YT.uploadsDialog, 20_000);
    }
    if (!dialog) {
      // e.g. "Create a channel" prompt, or Studio opened without the dialog.
      await ctx.waitForUser('YouTube Studio did not show the upload dialog. If it asks you to create a channel or accept terms, do that, then open Create → Upload videos and press Continue.', {
        until: async () => !!(await findVisible(page, YT.uploadsDialog, 0)),
      });
    }

    if (yt.channel) {
      // Studio shows the channel it's acting as beside the dialog: guards against uploading elsewhere.
      const shown = page.getByRole('img', { name: yt.channel, exact: true, includeHidden: true });
      const onChannel = await pollUntil(async () => (await shown.count()) > 0, 15_000);
      ctx.check(`Studio is on "${yt.channel}"`, onChannel ? 'pass' : 'unverified', onChannel ? undefined : 'Check the channel in Studio before saving.');
    }

    ctx.setStatus('uploading', `Uploading ${video.item.name}…`, 25);
    const input = await ctx.step('Locate video file input', () => requireAttached(page, YT.fileInput, 20_000, 'video file input'));
    await ctx.showTab('the video uploads');
    await ctx.step('Select video file', () => setFiles(input, [video.path]));

    const title = await ctx.step('Wait for the Details form', () => requireVisible(page, YT.title, 120_000, 'title field'));
    const err = await dialogError(page);
    if (err) throw new Error(`YouTube reported: ${err}`);

    ctx.setStatus('filling', 'Filling title and description…', 40);
    // Locate the description up front and make sure it's a DIFFERENT element from the title, so the
    // description (the main text) can never overwrite the dedicated title field.
    let desc: Awaited<ReturnType<typeof findVisible>> = null;
    if (content.text) {
      desc = await ctx.step('Locate description field', () => requireVisible(page, YT.description, 15_000, 'description field'));
      const sameElement = await title.evaluate((el, other) => el === other, await desc.elementHandle()).catch(() => false);
      if (sameElement) {
        ctx.log('YouTube title and description resolved to the same field; skipping the description to protect the title', 'warn');
        await ctx.snapshot('youtube-fields');
        desc = null;
      }
    }
    // Description first, then the title last, so the dedicated title is the final value.
    if (desc) await ctx.step('Fill description', () => fillTextField(page, desc!, content.text));
    await ctx.step('Fill title', () => fillTextField(page, title, content.title ?? ''));

    if (content.thumbnail) {
      // Optional: a thumbnail problem is reported, never fails the whole preparation.
      try {
        const thumbInput = await findAttached(page, YT.thumbnailInput, 10_000);
        if (!thumbInput) {
          ctx.check('Custom thumbnail', 'unverified', 'No thumbnail upload control found. Custom thumbnails need a verified channel.');
          await ctx.snapshot('youtube-thumbnail');
        } else {
          await thumbInput.setInputFiles([content.thumbnail.path], { timeout: 20_000 });
          const uploaded = page.getByRole('button', { name: YT.uploadedThumbnail });
          const shown = await pollUntil(async () => (await uploaded.count()) > 0 || !!(await findVisible(page, YT.thumbnailPreview, 0)), 20_000);
          ctx.check('Custom thumbnail', shown ? 'pass' : 'unverified', shown ? undefined : 'Could not confirm the thumbnail; check it in the dialog.');
          if (!shown) await ctx.snapshot('youtube-thumbnail');
        }
      } catch (e) {
        ctx.log(`Thumbnail step: ${(e as Error).message.split('\n')[0]}`, 'warn');
        ctx.check('Custom thumbnail', 'unverified', 'Could not set the thumbnail automatically; add it in the dialog.');
        await ctx.snapshot('youtube-thumbnail');
      }
    }

    if (yt.audience !== 'unset') {
      const sel = YT.audience[yt.audience];
      await ctx.step('Set audience', () => safeClick(page.locator(sel), yt.audience === 'kids' ? 'Made for kids' : 'Not made for kids', { forbiddenSelectors: YT.forbidden }));
      ctx.check('Audience set', (await isChecked(page, sel)) ? 'pass' : 'unverified');
    } else {
      ctx.check('Audience ("made for kids")', 'unverified', 'Not configured: choose it yourself on the Details step.');
    }

    ctx.setStatus('verifying', 'Verifying details…', 60);
    const titleText = await readFieldText(title).catch(() => null);
    if (titleText === null) {
      ctx.check('Title', 'unverified', 'Could not read the title back; check it in the dialog.');
    } else {
      const wantTitle = content.title ?? '';
      const matches = normalizeForCompare(titleText) === normalizeForCompare(wantTitle);
      // Guard against the title ending up as the caption: the main text is usually long and distinct.
      const looksLikeCaption = !!content.text && content.text.length > 30 && normalizeForCompare(titleText).includes(normalizeForCompare(content.text).slice(0, 40));
      if (!matches && looksLikeCaption) {
        ctx.log('Title held the caption; refilling it from the YouTube title field', 'warn');
        await ctx.step('Refill title', () => fillTextField(page, title, wantTitle));
      }
      const after = normalizeForCompare(await readFieldText(title).catch(() => ''));
      ctx.check('Title matches the YouTube title field', after === normalizeForCompare(wantTitle) ? 'pass' : 'fail', after === normalizeForCompare(wantTitle) ? undefined : 'Check the title in the dialog.');
    }
    if (content.text) {
      const descEl = await findVisible(page, YT.description, 5000);
      const ok = descEl ? await fieldContains(descEl, content.text).catch(() => null) : null;
      ctx.check('Description matches', ok === null ? 'unverified' : ok ? 'pass' : 'fail', ok === null ? 'Could not read it back; check it in the dialog.' : undefined);
    }

    if (yt.advanceToVisibilityStep && yt.audience !== 'unset') {
      ctx.setStatus('preparing', 'Moving to the Visibility step (Next only)…', 70);
      const waiting = await ctx.step('Move to the Visibility step', () =>
        advanceToVisibility(
          page,
          () => ctx.check('Ad suitability: "None of the above" submitted', 'pass', 'Always answered this way (your standing choice).'),
          (m) => ctx.log(m, 'warn'),
        ),
      );
      ctx.check('Reached Visibility step', waiting ? 'unverified' : 'pass', waiting ? `YouTube needs your answer on "${waiting}". Finish it in the tab, then go on to Visibility.` : undefined);
      if (!waiting && yt.visibility !== 'unset') {
        const sel = YT.visibility[yt.visibility];
        await ctx.step('Choose visibility', () => safeClick(page.locator(sel), `Visibility: ${yt.visibility}`, { forbiddenSelectors: YT.forbidden }));
        ctx.check(`Visibility "${yt.visibility}" selected (not saved)`, (await isChecked(page, sel)) ? 'pass' : 'unverified');
      }
    }

    const transferred = await ctx.step('Wait for video upload', () => waitForUploadTransfer(ctx, video.item.size));
    await ctx.hideTab();
    const status = await progressText(page);
    ctx.check('Video file uploaded', transferred ? 'pass' : 'unverified', status || undefined);

    ctx.setStatus('verifying', 'Final check…', 95);
    // Save/Publish only shows on the Visibility step; Next on the steps before it.
    const inDialog = (await observeOnly(page.locator(YT.doneButton))).visible || (await observeOnly(page.locator(YT.nextButton))).visible;
    ctx.check('Upload dialog open', inDialog ? 'pass' : 'unverified');
  },

  publish: (ctx) => (ctx.content.youtube!.postType === 'post' ? publishPost(ctx) : publishVideo(ctx)),
};
