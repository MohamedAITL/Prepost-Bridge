// Runs the real X and YouTube Studio modules against LOCAL MOCK pages that imitate the DOM the
// selectors expect. This verifies the module logic (fill, upload, verify, never publish), not
// compatibility with the live sites, which can only be checked with a signed-in account.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { metaModule, publishedDialogShown } from '../server/platforms/meta';
import { channelRowText, readWhatsAppChannels, whatsappModule } from '../server/platforms/whatsapp';
import { fitImage } from '../src/fitImage';
import { forbiddenReason } from '../server/automation/safeActions';
import { wordpressModule } from '../server/platforms/wordpress';
import { xModule } from '../server/platforms/x';
import { advanceToVisibility, youtubeStudioModule } from '../server/platforms/youtubeStudio';
import { testContext } from './harness';

let browser: Browser;
let tmp: string;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

before(async () => {
  browser = await chromium.launch();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spa-test-'));
  fs.writeFileSync(path.join(tmp, 'a.png'), PNG);
  fs.writeFileSync(path.join(tmp, 'b.png'), PNG);
  // A real WebP (Chouf's WordPress refuses WebP uploads), made by the browser.
  const maker = await browser.newPage();
  const webp = await maker.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 8;
    c.getContext('2d')!.fillRect(0, 0, 4, 4);
    return c.toDataURL('image/webp').split(',')[1];
  });
  await maker.close();
  fs.writeFileSync(path.join(tmp, 'a.webp'), Buffer.from(webp, 'base64'));
  fs.writeFileSync(path.join(tmp, 'clip.mp4'), Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex'));
});

after(async () => {
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const X_FIXTURE = `<!doctype html><meta charset="utf-8">
<a data-testid="SideNav_AccountSwitcher_Button">me</a>
<div role="dialog">
  <div data-testid="tweetTextarea_0" role="textbox" contenteditable="true" style="min-height:40px;border:1px solid"></div>
  <input type="file" data-testid="fileInput" multiple style="display:none">
  <div data-testid="attachments"></div>
  <button data-testid="tweetButton">Post</button>
</div>
<script>
  window.published = false;
  const box = document.querySelector('[data-testid=tweetTextarea_0]');
  // Behaves like a rich editor: handles paste itself.
  box.addEventListener('paste', (e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
  document.querySelector('[data-testid=fileInput]').addEventListener('change', (e) => {
    const att = document.querySelector('[data-testid=attachments]');
    for (const f of e.target.files) { const i = document.createElement('img'); i.src = URL.createObjectURL(f); att.append(i); }
  });
  document.querySelector('[data-testid=tweetButton]').addEventListener('click', () => { window.published = true; });
</script>`;

test('X module fills text (Arabic + emoji + newlines), attaches images, never clicks Post', async () => {
  const context = await browser.newContext();
  await context.route('https://x.com/**', (route) => route.fulfill({ contentType: 'text/html', body: X_FIXTURE }));
  const page = await context.newPage();
  const text = 'خبر عاجل 🚨\nSecond line — français: été\n#news https://example.com/a';
  const { ctx, checks } = testContext(page, {
    targets: ['x'],
    text,
    media: [
      { item: { id: '1', name: 'a.png', mime: 'image/png', size: PNG.length, kind: 'image', source: 'upload' }, path: path.join(tmp, 'a.png') },
      { item: { id: '2', name: 'b.png', mime: 'image/png', size: PNG.length, kind: 'image', source: 'upload' }, path: path.join(tmp, 'b.png') },
    ],
  });
  await xModule.prepare(ctx);
  const value = await page.locator('[data-testid=tweetTextarea_0]').innerText();
  assert.ok(value.includes('خبر عاجل 🚨'), value);
  assert.ok(value.includes('Second line'), value);
  assert.equal(await page.locator('[data-testid=attachments] img').count(), 2);
  assert.equal(await page.evaluate(() => (window as unknown as { published: boolean }).published), false);
  assert.deepEqual(
    checks.filter((c) => c.state !== 'pass'),
    [],
    JSON.stringify(checks),
  );
  await context.close();
});

test('X 2026-11 composer: a textarea, a plain Post button that only wakes up on a keystroke', async () => {
  const context = await browser.newContext();
  // The redesign has no test ids; like X, Post stays disabled when text is set without a key press.
  const body = `<!doctype html><meta charset="utf-8">
    <nav><a href="/home">Home</a></nav>
    <div role="dialog" aria-label="Create post">
      <textarea aria-label="What's happening?" placeholder="What's happening?"></textarea>
      <input type="file" accept="image/jpeg,image/png" style="display:none">
      <div class="previews"></div>
      <button type="button" aria-label="Schedule post">S</button>
      <button type="button" id="post" disabled>Post</button>
    </div>
    <script>
      const ta = document.querySelector('textarea'), post = document.querySelector('#post');
      ta.addEventListener('keydown', () => setTimeout(() => { post.disabled = !ta.value.trim(); }, 0));
      document.querySelector('input').addEventListener('change', (e) => { for (const f of e.target.files) { const i = document.createElement('img'); i.src = URL.createObjectURL(f); i.style.width = '100px'; i.style.height = '100px'; document.querySelector('.previews').append(i); } });
      post.addEventListener('click', () => { window.published = true; });
    </script>`;
  await context.route('https://x.com/**', (route) => route.fulfill({ contentType: 'text/html', body }));
  const page = await context.newPage();
  const media = [{ item: { id: '1', name: 'a.png', mime: 'image/png', size: PNG.length, kind: 'image' as const, source: 'upload' as const }, path: path.join(tmp, 'a.png') }];
  const { ctx, checks } = testContext(page, { targets: ['x'], text: 'Hello\nسطر ثاني', media });
  await xModule.prepare(ctx);
  assert.deepEqual(checks.filter((c) => c.state !== 'pass'), [], JSON.stringify(checks));
  assert.equal(await page.locator('textarea').inputValue(), 'Hello\nسطر ثاني', 'the keystroke leaves the text as it was');
  assert.equal(await page.evaluate(() => (window as unknown as { published?: boolean }).published), undefined);
  await context.close();
});

test('thumbnails of any size: over 2 MB they become a JPEG that fits, at full size; small ones are untouched', async () => {
  const page = await browser.newPage();
  const r = await page.evaluate(async (src) => {
    const fit = new Function(`return (${src})`)() as (f: File, max: number) => Promise<File>;
    // A photo-like 2400×1350 image (a gradient with grain): several MB as PNG.
    const c = document.createElement('canvas');
    c.width = 2400;
    c.height = 1350;
    const g = c.getContext('2d')!;
    const px = g.createImageData(c.width, c.height);
    for (let i = 0; i < px.data.length; i += 4) {
      const x = (i / 4) % c.width;
      for (let k = 0; k < 3; k++) px.data[i + k] = (x / 10 + k * 60 + Math.random() * 24) % 256;
      px.data[i + 3] = 255;
    }
    g.putImageData(px, 0, 0);
    const png = await new Promise<Blob>((done) => c.toBlob((b) => done(b!), 'image/png'));
    const big = new File([png], 'thumb.png', { type: 'image/png' });
    const out = await fit(big, 2 * 1024 * 1024);
    const bmp = await createImageBitmap(out);
    const small = new File([new Uint8Array(1000)], 'small.png', { type: 'image/png' });
    return { before: big.size, after: out.size, type: out.type, name: out.name, width: bmp.width, untouched: (await fit(small, 2 * 1024 * 1024)) === small };
  }, fitImage.toString());
  assert.ok(r.before > 2 * 1024 * 1024, `the test image must start over 2 MB (${r.before})`);
  assert.ok(r.after <= 2 * 1024 * 1024, `fits YouTube's 2 MB (${r.after})`);
  assert.equal(r.type, 'image/jpeg');
  assert.equal(r.name, 'thumb.jpg');
  assert.equal(r.width, 2400, 'kept at full size: lowering the quality was enough');
  assert.equal(r.untouched, true);
  await page.close();
});

test('X video: waits while X uploads and processes it, and never posts while it does', async () => {
  const context = await browser.newContext();
  // Like X 2026-11: a preview at once, a hidden <progress> (no role) until the video is ready, and a
  // Post button that X enables while the upload is still running.
  const body = `<!doctype html><meta charset="utf-8">
    <nav><a href="/home">Home</a></nav>
    <div role="dialog" aria-label="Create post">
      <textarea aria-label="What's happening?"></textarea>
      <input type="file" accept="video/mp4" style="display:none">
      <ul class="previews"></ul>
      <button type="button" id="post" disabled>Post</button>
    </div>
    <script>
      const ta = document.querySelector('textarea'), post = document.querySelector('#post');
      ta.addEventListener('keydown', () => setTimeout(() => { post.disabled = !ta.value.trim(); }, 0));
      document.querySelector('input').addEventListener('change', (e) => {
        const li = document.createElement('li');
        li.innerHTML = '<video src="blob:x" aria-label="Preview" style="display:block;width:200px;height:100px"></video><progress class="sr-only" aria-label="clip.mp4 : Téléchargement en cours"></progress>';
        document.querySelector('.previews').append(li);
        setTimeout(() => li.querySelector('progress').setAttribute('aria-label', 'clip.mp4 : Traitement du média'), 600);
        setTimeout(() => { li.querySelector('progress').remove(); window.readyAt = Date.now(); }, 1500);
      });
      post.addEventListener('click', () => { window.postedAt = Date.now(); });
    </script>`;
  await context.route('https://x.com/**', (route) => route.fulfill({ contentType: 'text/html', body }));
  const page = await context.newPage();
  const media = [{ item: { id: '1', name: 'clip.mp4', mime: 'video/mp4', size: 100, kind: 'video' as const, source: 'upload' as const }, path: path.join(tmp, 'clip.mp4') }];
  const content = { targets: ['x' as const], text: 'Video post', media };
  const at = (k: string) => page.evaluate((key) => (window as unknown as Record<string, number | undefined>)[key], k);

  const { ctx, checks } = testContext(page, content, true);
  await xModule.prepare(ctx);
  assert.deepEqual(checks.filter((c) => c.state !== 'pass'), [], JSON.stringify(checks));
  assert.ok(await at('readyAt'), 'prepare returned only after X finished processing');

  // A progress element back on the preview (still processing): publishing must refuse, untouched.
  await page.evaluate(() => document.querySelector('li')!.insertAdjacentHTML('beforeend', '<progress aria-label="clip.mp4 : Traitement du média"></progress>'));
  await assert.rejects(xModule.publish(ctx), /still processing the media/);
  assert.equal(await at('postedAt'), undefined);
  await context.close();
});

test('auto-publish: refused when off; when on, X presses Post and confirms it left the composer', async () => {
  const context = await browser.newContext();
  // Pressing Post on the mock sends you Home, like X does.
  const fixture = X_FIXTURE.replace('window.published = true;', "window.published = true; location.href = 'https://x.com/home';");
  await context.route('https://x.com/**', (route) => route.fulfill({ contentType: 'text/html', body: fixture }));
  const page = await context.newPage();
  const content = { targets: ['x' as const], text: 'Hello', media: [] };

  const off = testContext(page, content, false);
  await xModule.prepare(off.ctx);
  await assert.rejects(xModule.publish(off.ctx), /auto-publish is off/);
  assert.equal(await page.evaluate(() => (window as unknown as { published: boolean }).published), false);
  assert.ok(page.url().includes('/compose/'));

  const on = testContext(page, content, true);
  await xModule.prepare(on.ctx);
  await xModule.publish(on.ctx);
  assert.ok(page.url().endsWith('/home'), page.url());
  assert.ok(on.checks.some((c) => c.label === 'Posted on X' && c.state === 'pass'));
  await context.close();
});

test('Meta auto-publish: confirmed by the real "Your post is published" dialog, never by caption text', async () => {
  const context = await browser.newContext();
  // Seen 2026-10: Publish → "Publishing your post", then a dialog "Your post is published" (still on /composer).
  const body = `<!doctype html><meta charset="utf-8">
    <div role="combobox" contenteditable="true">تم نشر — Your post is published (caption text)</div>
    <button>Publish</button>
    <script>
      document.querySelector('button').addEventListener('click', () => {
        window.published = true;
        document.body.insertAdjacentHTML('beforeend', '<h4>Publishing your post</h4>');
        setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><h1>Your post is published</h1><button>Close</button></div>'), 800);
      });
    </script>`;
  await context.route('https://business.facebook.com/**', (route) => route.fulfill({ contentType: 'text/html', body }));
  const page = await context.newPage();
  await page.goto('https://business.facebook.com/latest/composer');
  assert.equal(await publishedDialogShown(page), false, 'caption words alone must not count as published');

  const { ctx, checks } = testContext(page, { targets: ['facebook' as const], text: 'x', media: [] }, true);
  const started = Date.now();
  await metaModule.publish(ctx);
  assert.ok(Date.now() - started < 10_000, 'confirmed within seconds, not after the 2-minute limit');
  assert.equal(await page.evaluate(() => (window as unknown as { published: boolean }).published), true);
  assert.ok(checks.some((c) => c.label === 'Published on Meta' && c.state === 'pass'));
  await context.close();
});

test('Meta Reel, long video: the offered playlist of auto-clipped reels is always skipped; the reel counts as posted', async () => {
  const context = await browser.newContext();
  // Seen 2026-12-03 after Share on a 3:47 video: "Create reels playlist" under this dialog.
  const body = `<!doctype html><meta charset="utf-8">
    <button>Share</button>
    <script>
      document.querySelector('button').addEventListener('click', () => {
        window.published = true;
        setTimeout(() => {
          document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><button>Close</button><h4>Your reel is processing...</h4><h3>A playlist of your auto-clipped reels has been created</h3><p>Some creators have seen more reach when they publish a playlist of reels.</p><button id="skip">Skip</button><button id="see">See playlist</button></div>');
          document.getElementById('skip').onclick = () => { window.skipped = true; document.querySelector('[role=dialog]').remove(); };
          document.getElementById('see').onclick = () => { window.sawPlaylist = true; };
        }, 500);
      });
    </script>`;
  await context.route('https://business.facebook.com/**', (route) => route.fulfill({ contentType: 'text/html', body }));
  const page = await context.newPage();
  await page.goto('https://business.facebook.com/latest/reels_composer');
  const { ctx, checks } = testContext(page, { targets: ['facebook' as const], text: 'x', media: [] }, true);
  const started = Date.now();
  await metaModule.publish(ctx);
  const win = await page.evaluate(() => { const w = window as unknown as { skipped?: boolean; sawPlaylist?: boolean }; return { skipped: w.skipped, sawPlaylist: w.sawPlaylist }; });
  assert.ok(Date.now() - started < 10_000, 'confirmed within seconds');
  assert.equal(win.skipped, true);
  assert.equal(win.sawPlaylist, undefined, 'never "See playlist"');
  assert.match(checks.find((c) => c.label === 'Published on Meta' && c.state === 'pass')?.detail ?? '', /playlist .* skipped/);
  await context.close();
});

test('Meta Reel: the "Reel processing … will be published" dialog counts as accepted', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.setContent('<div role="dialog"><h3>Reel processing</h3><p>Once your reel finishes processing, it will be published and you will be notified.</p></div>');
  assert.equal(await publishedDialogShown(page), true);
  await context.close();
});

const WP_ADMIN = 'https://0561102b93f7daa97.chouftv.ma/cms/wp-admin/';
const WP_NEW_POST = `<!doctype html><meta charset="utf-8">
<div id="wpadminbar">admin</div>
<form id="post" onsubmit="return false">
  <input type="hidden" id="post_ID" value="123">
  <input type="hidden" id="original_post_status" value="auto-draft">
  <input type="text" id="title">
  <textarea id="content"></textarea>
  <div class="postbox"><h2 class="hndle">عنوان الفيسبوك</h2><div class="inside"><input type="text" id="fb"></div></div>
  <div id="tagsdiv-post_tag"><input class="newtag" type="text"><input type="button" class="tagadd" value="Add"><ul class="tagchecklist"></ul></div>
  <div id="options">${['يظهر في الصفحة الرئيسية', 'شريط الأخبار'].map((n) => `<label><input type="checkbox"> ${n}</label>`).join('')}</div>
  <ul id="categorychecklist">${['سياسة', 'مجتمع', 'حوادث وحقوق', 'أخبار', 'دولي', 'فن وثقافة', 'اقتصاد'].map((n) => `<li><label class="selectit"><input type="checkbox" ${n === 'أخبار' ? 'checked' : ''}> ${n}</label></li>`).join('')}</ul>
  <ul id="categorychecklist-pop" style="display:none"><li><label class="selectit"><input type="checkbox" id="pop-politics"> سياسة</label></li></ul>
  <input type="hidden" id="_thumbnail_id" value="-1">
  <input type="submit" id="publish" value="Publish">
</form>
<script>
  window.published = false;
  window._wpPluploadSettings = { defaults: { multipart_params: { _wpnonce: 'nonce' } } };
  window.wp = { media: { featuredImage: { set: (id) => setTimeout(() => { document.querySelector('#_thumbnail_id').value = id; }, 100) } } };
  document.querySelector('.tagadd').addEventListener('click', () => {
    const input = document.querySelector('.newtag');
    for (const t of input.value.split(',')) if (t.trim()) document.querySelector('.tagchecklist').insertAdjacentHTML('beforeend', '<li>' + t + '</li>');
    input.value = '';
  });
  document.querySelector('#publish').addEventListener('click', () => { window.published = true; location.href = '${WP_ADMIN}post.php?post=123&action=edit'; });
</script>`;
const WP_PUBLISHED = `<!doctype html><meta charset="utf-8"><div id="wpadminbar">admin</div>
<input type="hidden" id="post_ID" value="123"><input type="hidden" id="original_post_status" value="publish"><input type="submit" id="publish" value="Update">
<div id="message"><a href="${WP_ADMIN}edit.php?post_type=press">All posts</a></div>
<span id="sample-permalink"><a href="https://0561102b93f7daa97.chouftv.ma/press/123.html">permalink</a></span>`;

test('WordPress module fills a Chouf article (title, body, Facebook title, tags, sections, featured image) and publishes only with auto-publish on', async () => {
  const context = await browser.newContext();
  let uploads = 0;
  let uploaded = '';
  await context.route('https://0561102b93f7daa97.chouftv.ma/**', (route) => {
    const url = route.request().url();
    if (url.endsWith('/admin-ajax.php')) {
      uploads++;
      uploaded = route.request().postDataBuffer()?.toString('latin1') ?? '';
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, data: { id: 77 } }) });
    }
    return route.fulfill({ contentType: 'text/html', body: url.includes('/post.php') ? WP_PUBLISHED : WP_NEW_POST });
  });
  const page = await context.newPage();
  const content = {
    targets: ['wordpress' as const],
    title: 'عنوان الخبر',
    text: 'الفقرة الأولى <b>\nالفقرة الثانية',
    media: [{ item: { id: '1', name: 'IMG_4164.webp', mime: 'image/webp', size: 100, kind: 'image' as const, source: 'upload' as const }, path: path.join(tmp, 'a.webp') }],
    wordpress: { postType: 'press' as const, tags: ['المغرب', 'شوف تيفي'], categories: ['سياسة'], options: ['يظهر في الصفحة الرئيسية', 'شريط الأخبار'], videoUrl: '' },
  };

  const off = testContext(page, content, false);
  await wordpressModule.prepare(off.ctx);
  assert.equal(await page.inputValue('#title'), 'عنوان الخبر');
  assert.equal(await page.inputValue('#content'), '<p>الفقرة الأولى &lt;b&gt;</p>\n<p>الفقرة الثانية</p>', 'paragraphs, HTML escaped');
  assert.equal(await page.inputValue('#fb'), 'عنوان الخبر');
  assert.equal(await page.locator('.tagchecklist li').count(), 2);
  assert.equal(await page.getByLabel('سياسة', { exact: true }).first().isChecked(), true);
  assert.equal(await page.isChecked('#pop-politics'), false, 'the hidden "Most used" copy is left alone');
  assert.equal(await page.getByLabel('أخبار', { exact: true }).isChecked(), false, 'an unwanted pre-ticked section is unticked');
  assert.equal(await page.getByLabel('شريط الأخبار', { exact: true }).isChecked(), true);
  assert.equal(await page.inputValue('#_thumbnail_id'), '77');
  assert.equal(uploads, 1);
  assert.match(uploaded, /filename="IMG_4164\.jpg"\r\nContent-Type: image\/jpeg/, 'a WebP is sent to WordPress as a JPEG');
  assert.match(uploaded, /\xff\xd8\xff/, 'the bytes really are a JPEG');
  assert.deepEqual(off.checks.filter((c) => c.state !== 'pass'), [], JSON.stringify(off.checks));
  assert.equal(await page.evaluate(() => (window as unknown as { published: boolean }).published), false, 'prepare never publishes');
  assert.deepEqual(off.articles, [{ title: 'عنوان الخبر', url: 'https://chouftv.ma/press/123.html', published: false }], 'the link is known before publishing');

  await assert.rejects(wordpressModule.publish(off.ctx), /auto-publish is off/);
  const on = testContext(page, content, true);
  await wordpressModule.publish(on.ctx);
  assert.ok(page.url().includes('/post.php'));
  assert.deepEqual(on.checks.find((c) => c.label === 'Published on WordPress'), { label: 'Published on WordPress', state: 'pass', detail: 'https://chouftv.ma/press/123.html' });
  assert.deepEqual(on.articles, [{ title: 'عنوان الخبر', url: 'https://chouftv.ma/press/123.html', published: true }], 'read from the permalink, on the public host');
  await context.close();
});

const WA_FIXTURE = `<!doctype html><meta charset="utf-8">
<button aria-label="Chaînes">Chaînes</button>
<nav aria-label="Liste des chaînes">
  <button aria-label="Chaîne ChoufTV Live">ChoufTV Live</button>
  <button aria-label="Chaîne ChoufTV">ChoufTV</button>
  <button aria-label="Chaîne MAP">MAP</button>
</nav>
<nav><button aria-label="Chaîne Suggestion">Follow me</button></nav>
<div id="main" hidden>
  <header><button id="info"></button><span><span id="title"></span><span data-icon="verified"><svg><title>wds-ic-verified-filled</title></svg></span></span><span>299 K followers</span></header>
  <footer>
    <button aria-haspopup="menu" aria-label="Joindre">+</button>
    <div role="menu" hidden>
      <div role="menuitem" id="photos">Photos et vidéos<input id="photo-input" type="file" accept="image/*,video/mp4" style="display:none"></div>
      <div role="menuitem">Nouveau sticker<input id="sticker-input" type="file" accept="image/*" style="display:none"></div>
    </div>
    <div role="textbox" aria-label="Écrivez un message" contenteditable="true" style="min-height:30px;border:1px solid"></div>
    <button id="send" aria-label="Envoyer" hidden>Send</button>
  </footer>
  <div id="tray" hidden><div id="caption" aria-label="Entrez une actu" contenteditable="true" style="min-height:30px;border:1px solid"></div></div>
</div>
<script>
  window.sent = [];
  window.stickerUsed = false;
  const box = document.querySelector('[role=textbox]'), send = document.querySelector('#send'), footer = document.querySelector('footer');
  const caption = document.querySelector('#caption'), tray = document.querySelector('#tray'), menu = document.querySelector('[role=menu]');
  const refresh = () => { send.hidden = !box.textContent.trim() && tray.hidden; };
  for (const el of [box, caption]) {
    el.addEventListener('paste', (e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
    el.addEventListener('input', refresh);
  }
  document.querySelector('[aria-haspopup]').addEventListener('click', () => { menu.hidden = false; });
  document.querySelector('#photos').addEventListener('click', () => document.querySelector('#photo-input').click());
  document.querySelector('#sticker-input').addEventListener('change', () => { window.stickerUsed = true; });
  document.querySelector('#photo-input').addEventListener('change', () => { tray.hidden = false; menu.hidden = true; send.setAttribute('aria-label', 'Envoyer 1 élément sélectionné'); refresh(); });
  let current = null;
  send.addEventListener('click', () => {
    const text = tray.hidden ? box.textContent : caption.textContent;
    window.sent.push(tray.hidden ? text : 'media+' + text);
    if (current) current.textContent = current.dataset.name + ' 18:02 ' + text;
    box.textContent = caption.textContent = ''; tray.hidden = true; send.setAttribute('aria-label', 'Envoyer'); refresh();
  });
  document.querySelectorAll('nav button').forEach((b) => {
    b.dataset.name = b.textContent;
    b.addEventListener('click', () => {
      current = b;
      document.querySelector('#main').hidden = false;
      // Seen 2026-11-13: the header's button is "Infos de la chaîne <name> Chaîne vérifiée"; the name is its own text.
      document.querySelector('#info').setAttribute('aria-label', 'Infos de la chaîne ' + b.dataset.name + ' Chaîne vérifiée');
      document.querySelector('#title').textContent = b.dataset.name;
      footer.hidden = b.dataset.name === 'MAP';
    });
  });
</script>`;

async function whatsappPage() {
  const context = await browser.newContext();
  await context.route('https://web.whatsapp.com/**', (route) => route.fulfill({ contentType: 'text/html', body: WA_FIXTURE }));
  return { context, page: await context.newPage() };
}

test('WhatsApp: lists only channels you can post in; prepares without sending; Send needs auto-publish', async () => {
  const { context, page } = await whatsappPage();
  assert.deepEqual(await readWhatsAppChannels(page), ['ChoufTV Live', 'ChoufTV']);

  const media = [{ item: { id: '1', name: 'a.png', mime: 'image/png', size: PNG.length, kind: 'image' as const, source: 'upload' as const }, path: path.join(tmp, 'a.png') }];
  const content = { targets: ['whatsapp' as const], text: 'خبر عاجل 🚨', media, whatsapp: { channel: 'ChoufTV' } };
  const sent = () => page.evaluate(() => (window as unknown as { sent: string[] }).sent);

  const off = testContext(page, content, false);
  await whatsappModule.prepare(off.ctx);
  assert.deepEqual(off.checks.filter((c) => c.state !== 'pass'), [], JSON.stringify(off.checks));
  assert.equal(await page.locator('#title').innerText(), 'ChoufTV', 'the exact channel, not "ChoufTV Live"');
  assert.equal(await page.evaluate(() => (window as unknown as { stickerUsed: boolean }).stickerUsed), false, 'never the sticker maker: it forces the image square');
  assert.equal(await page.locator('#caption').innerText(), 'خبر عاجل 🚨', 'the caption goes in the media tray');
  assert.equal(await page.locator('[role=textbox]').innerText(), '', 'not in the message box behind it');
  assert.deepEqual(await sent(), []);
  await assert.rejects(whatsappModule.publish(off.ctx), /auto-publish is off/);
  assert.deepEqual(await sent(), []);

  const on = testContext(page, content, true);
  await whatsappModule.publish(on.ctx);
  assert.deepEqual(await sent(), ['media+خبر عاجل 🚨']);
  assert.ok(on.checks.some((c) => c.label === 'Sent to the channel' && c.state === 'pass'));
  await context.close();
});

test('WhatsApp: a media tray left open is never discarded; a follow-only channel is refused', async () => {
  const { context, page } = await whatsappPage();
  await page.goto('https://web.whatsapp.com/');
  await page.evaluate(() => {
    const send = document.querySelector('#send') as HTMLElement;
    send.hidden = false;
    send.setAttribute('aria-label', 'Envoyer 1 élément sélectionné');
    (document.querySelector('#main') as HTMLElement).hidden = false;
  });
  const content = { targets: ['whatsapp' as const], text: 'Next', media: [], whatsapp: { channel: 'MAP' } };
  const { ctx, waits } = testContext(page, content);
  await assert.rejects(whatsappModule.prepare(ctx), /can't post in "MAP"/);
  assert.ok(waits.some((w) => /still waiting to be sent/.test(w)));
  await context.close();
});

test('WhatsApp: several posts in a row to one channel; the last message never blocks opening it; an unsent text is never replaced', async () => {
  const { context, page } = await whatsappPage();
  const post = (text: string) => ({ targets: ['whatsapp' as const], text, media: [], whatsapp: { channel: 'ChoufTV' } });
  const sent = () => page.evaluate(() => (window as unknown as { sent: string[] }).sent);
  // Seen 2026-11-07: once sent, the first post shows in the channel's row, and "بنشرقي" holds "نشر" (publish).
  const headline = 'الثنائي داري وبنشرقي حاضرين في التشكيل الرسمي';
  for (const text of [headline, 'خبر ثاني']) {
    const { ctx, checks } = testContext(page, post(text), true);
    await whatsappModule.prepare(ctx);
    assert.deepEqual(checks.filter((c) => c.state !== 'pass'), [], JSON.stringify(checks));
    await whatsappModule.publish(ctx);
  }
  assert.deepEqual(await sent(), [headline, 'خبر ثاني']);
  assert.match(await page.getByRole('button', { name: 'Chaîne ChoufTV', exact: true }).innerText(), /^ChoufTV 18:02 /);

  // Auto-publish off: a text still unsent in the channel is waited for, not silently replaced.
  await whatsappModule.prepare(testContext(page, post('أول'), false).ctx);
  const second = testContext(page, post('ثاني'), false);
  await whatsappModule.prepare(second.ctx);
  assert.ok(second.waits.some((w) => /A text is still waiting to be sent in "ChoufTV"/.test(w)), JSON.stringify(second.waits));
  await context.close();
});

test('the WhatsApp row exemption covers only that channel', () => {
  const desc = { names: ['Chaîne ChoufSport', 'ChoufSport 18:02 الثنائي داري وبنشرقي حاضرين'], matchedForbiddenSelector: null, isSubmit: false, tag: 'div' };
  assert.equal(forbiddenReason(desc, channelRowText('ChoufSport')), null);
  assert.match(forbiddenReason(desc, channelRowText('Chouf')) ?? '', /publishing keyword/, 'a shorter name is not the same channel');
  assert.match(forbiddenReason({ ...desc, names: ['Publish'] }, channelRowText('ChoufSport')) ?? '', /final-submission/);
  assert.match(forbiddenReason({ ...desc, isSubmit: true }, channelRowText('ChoufSport')) ?? '', /submit/);
});

const AD_FIXTURE = `<!doctype html><meta charset="utf-8"><style>ytcp-uploads-dialog, ytcp-uploads-dialog * { display: block; min-height: 10px; } [hidden] { display: none !important; }</style>
<ytcp-uploads-dialog>
  <div role="tab" aria-selected="true">Ad suitability</div>
  <ytcp-uploads-content-ratings>
    <ytcp-checkbox-lit class="all-none-checkbox"><div id="checkbox" role="checkbox" aria-label="None of the above">None</div></ytcp-checkbox-lit>
    <ytcp-button id="submit-questionnaire-button" aria-disabled="true">Submit rating</ytcp-button>
  </ytcp-uploads-content-ratings>
  <ytcp-uploads-review hidden>Visibility</ytcp-uploads-review>
  <ytcp-button id="next-button" aria-disabled="true">Next</ytcp-button>
</ytcp-uploads-dialog>
<script>
{
  window.submitted = false;
  const $ = (s) => document.querySelector(s);
  $('#checkbox').addEventListener('click', () => $('#submit-questionnaire-button').setAttribute('aria-disabled', 'false'));
  $('#submit-questionnaire-button').addEventListener('click', () => { window.submitted = true; $('ytcp-uploads-content-ratings').hidden = true; $('#next-button').setAttribute('aria-disabled', 'false'); });
  $('#next-button').addEventListener('click', () => { $('ytcp-uploads-review').hidden = false; });
}
</script>`;

test('YouTube Ad suitability: always answered "None of the above"', async () => {
  const page = await browser.newPage();
  const submitted = () => page.evaluate(() => (window as unknown as { submitted: boolean }).submitted);
  await page.setContent(AD_FIXTURE);
  let rated = 0;
  assert.equal(await advanceToVisibility(page, () => rated++), null);
  assert.equal(await submitted(), true);
  assert.equal(rated, 1);

  // French Studio without the usual element names: found by the tab title and the checkbox's name.
  await page.setContent(
    AD_FIXTURE.replace('>Ad suitability<', '>Éligibilité aux annonces<')
      .replaceAll('ytcp-uploads-content-ratings', 'div')
      .replace('<ytcp-checkbox-lit class="all-none-checkbox">', '<span>')
      .replace('</ytcp-checkbox-lit>', '</span>')
      .replace('aria-label="None of the above">None', 'aria-label="Aucun de ces éléments">Aucun')
      .replace("$('div').hidden = true;", "$('#checkbox').hidden = true;"),
  );
  const logs: string[] = [];
  assert.equal(await advanceToVisibility(page, undefined, (m) => logs.push(m)), null, JSON.stringify(logs));
  assert.equal(await submitted(), true);
  await page.close();
});

test('YouTube publish: a public video takes the second Publish, and only with auto-publish on', async () => {
  const body = `<!doctype html><meta charset="utf-8"><style>ytcp-uploads-dialog, ytcp-uploads-dialog * { display: block; min-height: 10px; }</style>
    <ytcp-uploads-dialog>
      <ytcp-uploads-review>
        <tp-yt-paper-radio-button name="PUBLIC" role="radio" aria-checked="true">Public</tp-yt-paper-radio-button>
      </ytcp-uploads-review>
      <ytcp-button id="done-button"><button>Publish</button></ytcp-button>
    </ytcp-uploads-dialog>
    <script>
      window.published = 0;
      document.querySelector('#done-button').addEventListener('click', () => {
        document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><button id="confirm">Publish</button></div>');
        document.querySelector('#confirm').addEventListener('click', () => { window.published++; document.querySelector('ytcp-uploads-dialog').remove(); document.querySelector('[role=dialog]').remove(); });
      });
    </script>`;
  const youtube = { postType: 'video' as const, channel: '', title: 'x', thumbnailId: null, adSuitabilityNone: false, audience: 'not_kids' as const, visibility: 'public' as const, advanceToVisibilityStep: true };
  const content = { targets: ['youtube' as const], text: 'x', media: [], youtube };
  const page = await browser.newPage();
  const published = () => page.evaluate(() => (window as unknown as { published: number }).published);

  await page.setContent(body);
  await assert.rejects(youtubeStudioModule.publish(testContext(page, content, false).ctx), /auto-publish is off/);
  assert.equal(await published(), 0);

  await page.setContent(body);
  const on = testContext(page, content, true);
  await youtubeStudioModule.publish(on.ctx);
  assert.equal(await published(), 1, 'the confirmation was pressed, once');
  assert.ok(on.checks.some((c) => c.label === 'Video published' && c.state === 'pass'));
  await page.close();
});

test('YouTube publish: the new Studio keeps the upload dialog open and says "Vidéo mise en ligne" above it', async () => {
  const body = `<!doctype html><meta charset="utf-8"><style>ytcp-uploads-dialog, ytcp-uploads-dialog * { display: block; min-height: 10px; }</style>
    <ytcp-uploads-dialog role="dialog">
      <ytcp-uploads-review>
        <tp-yt-paper-radio-button name="PUBLIC" role="radio" aria-checked="true">Public</tp-yt-paper-radio-button>
      </ytcp-uploads-review>
      <ytcp-button id="done-button"><button>Publier</button></ytcp-button>
    </ytcp-uploads-dialog>
    <script>
      window.published = 0;
      document.querySelector('#done-button').addEventListener('click', (e) => {
        window.published++;
        e.currentTarget.setAttribute('aria-disabled', 'true'); // Studio greys Publish and leaves the upload dialog in place
        setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-label="Votre contenu est toujours en cours de vérification"><h1>Vidéo mise en ligne</h1><button>Fermer</button><button>WhatsApp</button><button>Facebook</button><button>X</button></div>'), 400);
      });
    </script>`;
  const youtube = { postType: 'video' as const, channel: '', title: 'x', thumbnailId: null, adSuitabilityNone: false, audience: 'not_kids' as const, visibility: 'public' as const, advanceToVisibilityStep: true };
  const page = await browser.newPage();
  await page.setContent(body);
  const on = testContext(page, { targets: ['youtube' as const], text: 'x', media: [], youtube }, true);
  const started = Date.now();
  await youtubeStudioModule.publish(on.ctx);
  assert.ok(Date.now() - started < 10_000, 'confirmed in seconds, not after the 90 s limit');
  assert.equal(await page.evaluate(() => (window as unknown as { published: number }).published), 1);
  assert.ok(on.checks.some((c) => c.label === 'Video published' && c.state === 'pass'));
  await page.close();
});

test('YouTube Studio counts as signed in from its address, even with nothing rendered yet', async () => {
  const context = await browser.newContext();
  // A hidden tab may leave Studio's custom elements without a size, so they never look "visible".
  await context.route('https://studio.youtube.com/**', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><ytcp-app style="display:block;width:0;height:0;overflow:hidden">${'<button>x</button>'.repeat(8)}</ytcp-app>` }));
  const page = await context.newPage();
  await page.goto('https://studio.youtube.com/channel/UC123/videos/upload?d=ud');
  assert.equal(await youtubeStudioModule.detectSession(page), 'logged_in');
  await context.close();
});

const YT_FIXTURE = `<!doctype html><meta charset="utf-8">
<ytcp-app></ytcp-app>
<ytcp-uploads-dialog>
  <ytcp-uploads-file-picker><input type="file" name="Filedata"></ytcp-uploads-file-picker>
  <div id="details" hidden>
    <div id="title-textarea"><div id="textbox" contenteditable="true" aria-label="Add a title"></div></div>
    <div id="description-textarea"><div id="textbox" contenteditable="true"></div></div>
    <tp-yt-paper-radio-button name="VIDEO_MADE_FOR_KIDS_MFK" role="radio">Yes, it's made for kids</tp-yt-paper-radio-button>
    <tp-yt-paper-radio-button name="VIDEO_MADE_FOR_KIDS_NOT_MFK" role="radio">No, it's not made for kids</tp-yt-paper-radio-button>
  </div>
  <ytcp-uploads-review hidden>
    <tp-yt-paper-radio-button name="PRIVATE" role="radio">Private</tp-yt-paper-radio-button>
    <tp-yt-paper-radio-button name="UNLISTED" role="radio">Unlisted</tp-yt-paper-radio-button>
    <tp-yt-paper-radio-button name="PUBLIC" role="radio">Public</tp-yt-paper-radio-button>
  </ytcp-uploads-review>
  <ytcp-video-upload-progress><span class="progress-label"></span></ytcp-video-upload-progress>
  <button id="next-button">Next</button>
  <button id="done-button">Save</button>
</ytcp-uploads-dialog>
<script>
  window.published = false; window.step = 0;
  const label = document.querySelector('.progress-label');
  document.querySelector('input[name=Filedata]').addEventListener('change', (e) => {
    document.getElementById('details').hidden = false;
    document.querySelector('#title-textarea #textbox').textContent = e.target.files[0].name.replace(/\\.\\w+$/, '');
    label.textContent = 'Uploading 10% … 2 minutes left';
    setTimeout(() => { label.textContent = 'Uploading 60% … 1 minute left'; }, 600);
    setTimeout(() => { label.textContent = 'Upload complete … Processing will begin shortly'; }, 1500);
  });
  for (const r of document.querySelectorAll('tp-yt-paper-radio-button')) r.addEventListener('click', () => {
    const group = r.getAttribute('name').startsWith('VIDEO_') ? 'VIDEO_' : '';
    for (const o of document.querySelectorAll('tp-yt-paper-radio-button')) if (o.getAttribute('name').startsWith('VIDEO_') === !!group) o.removeAttribute('checked');
    r.setAttribute('checked', '');
  });
  document.getElementById('next-button').addEventListener('click', () => {
    window.step++;
    if (window.step >= 3) { document.getElementById('details').hidden = true; document.querySelector('ytcp-uploads-review').hidden = false; }
  });
  document.getElementById('done-button').addEventListener('click', () => { window.published = true; });
</script>`;

test('YouTube module uploads, fills title/description, sets audience, reaches Visibility, never clicks Save', async () => {
  const context = await browser.newContext();
  await context.route('https://www.youtube.com/**', (route) => route.fulfill({ contentType: 'text/html', body: YT_FIXTURE }));
  const page = await context.newPage();
  const { ctx, checks } = testContext(page, {
    targets: ['youtube'],
    text: 'Description line 1\nالسطر الثاني ✨',
    title: 'Mon titre — عنوان',
    media: [{ item: { id: 'v', name: 'clip.mp4', mime: 'video/mp4', size: 24, kind: 'video', source: 'upload' }, path: path.join(tmp, 'clip.mp4') }],
    thumbnail: null,
    youtube: { postType: 'video', channel: '', title: 'Mon titre — عنوان', thumbnailId: null, adSuitabilityNone: false, audience: 'not_kids', visibility: 'unlisted', advanceToVisibilityStep: true },
  });
  await youtubeStudioModule.prepare(ctx);
  assert.equal(await page.locator('#title-textarea #textbox').innerText(), 'Mon titre — عنوان');
  // innerHTML: the Details panel is hidden by now, and hidden elements lose line breaks in innerText.
  assert.match(await page.locator('#description-textarea #textbox').innerHTML(), /Description line 1(<br>|<div>)السطر الثاني ✨/);
  assert.equal(await page.evaluate(() => (window as unknown as { step: number }).step), 3);
  assert.equal(await page.locator('[name=UNLISTED]').getAttribute('checked'), '');
  assert.equal(await page.evaluate(() => (window as unknown as { published: boolean }).published), false);
  assert.deepEqual(
    checks.filter((c) => c.state !== 'pass'),
    [],
    JSON.stringify(checks),
  );
  await context.close();
});

// Mirrors the YouTube channel Posts composer structure recorded on 2026-10-16.
const YT_POST_FIXTURE = `<!doctype html><meta charset="utf-8">
<button id="avatar-btn">me</button>
<ytd-backstage-post-dialog-renderer>
  <div id="placeholder-area"><yt-formatted-string id="commentbox-placeholder" role="button" aria-label="Exprimez-vous !">Exprimez-vous !</yt-formatted-string></div>
  <div id="composer" hidden>
    <div id="contenteditable-root" contenteditable="true" aria-label="Rédigez un message…" style="min-height:30px"></div>
    <button id="img-btn" aria-label="Ajouter une image">Image</button>
    <ytd-backstage-multi-image-select-renderer hidden>
      <div id="dropzone"><input type="file" accept="image/*" multiple></div>
      <div id="thumbnail-images-container"></div>
    </ytd-backstage-multi-image-select-renderer>
    <div id="buttons"><ytd-button-renderer id="submit-button"><button aria-label="Publier">Publier</button></ytd-button-renderer></div>
  </div>
</ytd-backstage-post-dialog-renderer>
<script>
  window.published = false;
  document.getElementById('commentbox-placeholder').addEventListener('click', () => { document.getElementById('composer').hidden = false; });
  document.getElementById('img-btn').addEventListener('click', () => { document.querySelector('ytd-backstage-multi-image-select-renderer').hidden = false; });
  document.querySelector('#dropzone input').addEventListener('change', (e) => {
    for (const f of e.target.files) { const i = document.createElement('img'); i.width = 80; i.height = 80; i.src = URL.createObjectURL(f); document.getElementById('thumbnail-images-container').append(i); }
  });
  document.querySelector('#submit-button button').addEventListener('click', () => { window.published = true; });
</script>`;

test('YouTube post mode: opens Posts tab, fills text, attaches images, never clicks Publier', async () => {
  const context = await browser.newContext();
  await context.route('https://www.youtube.com/**', (route) =>
    route.request().url().endsWith('/profile')
      ? route.fulfill({ contentType: 'text/html', body: '<script>location.replace("/channel/UCtest")</script>' })
      : route.fulfill({ contentType: 'text/html', body: YT_POST_FIXTURE }),
  );
  const page = await context.newPage();
  const png = (id: string, file: string) => ({ item: { id, name: file, mime: 'image/png', size: PNG.length, kind: 'image' as const, source: 'upload' as const }, path: path.join(tmp, file) });
  const { ctx, checks } = testContext(page, {
    targets: ['youtube'],
    text: 'Annonce 📣\nالسطر الثاني',
    media: [png('1', 'a.png'), png('2', 'b.png')],
    thumbnail: null,
    youtube: { postType: 'post', channel: '', title: '', thumbnailId: null, adSuitabilityNone: false, audience: 'unset', visibility: 'unset', advanceToVisibilityStep: false },
  });
  await youtubeStudioModule.prepare(ctx);
  assert.match(page.url(), /\/channel\/UCtest\/posts$/);
  assert.match(await page.locator('#contenteditable-root').innerText(), /Annonce 📣\s*\n\s*السطر الثاني/);
  assert.equal(await page.locator('#thumbnail-images-container img').count(), 2);
  assert.equal(await page.evaluate(() => (window as unknown as { published: boolean }).published), false);
  assert.deepEqual(checks.filter((c) => c.state !== 'pass'), [], JSON.stringify(checks));
  await context.close();
});

// Mirrors Business Suite's "Create reel" composer recorded on 2026-10-16 (Create → Edit → Share), with
// the Thumbnail options and frame picker recorded on 2026-12-05 (its slider starts at 3 s here).
const META_REEL_FIXTURE = `<!doctype html><meta charset="utf-8">
<a href="/latest/home?asset_id=1">Home</a>
<h1 id="h">Create reel</h1>
<div role="combobox" aria-labelledby="pt pv"><img alt="Facebook" width="16" height="16"><span id="pt">Post to</span><span id="pv">​ Chouf TV Live ​</span></div>
<button id="add">Add Video</button><input id="file" type="file" accept="video/*" style="display:none">
<div id="preview"></div>
<div role="textbox" contenteditable="true" aria-label="Write into the dialogue box to include text with your post." style="min-height:30px"></div>
<h3>Thumbnail</h3>
<div role="group"><button aria-pressed="true">Choose suggested</button><button id="thumb-frame" aria-pressed="false">Choose frame</button><button id="thumb-up" aria-pressed="false">Upload image</button></div>
<div id="frame-area" hidden><h4>Choose frame</h4><a href="#" id="frame-link">Choose frame</a></div>
<div role="dialog" id="picker" hidden><h2>Choose frame</h2><button class="x">Close</button><span id="ts">00:00:03</span><input type="range" id="slider" min="0" max="6" step="0.1" value="3"><button class="x">Cancel</button><button id="frame-save">Save thumbnail</button></div>
<div id="thumb-area" hidden><a href="#" id="thumb-link">Upload image</a><input id="thumb-file" type="file" accept="image/*" style="display:none"><div id="thumb-preview"></div></div>
<div><button id="carousel-next" onclick="window.carousel=(window.carousel||0)+1">Next</button></div>
<button id="next" disabled>Next</button>
<button id="share" hidden>Share</button>
<script>
  window.published = false; let step = 0;
  document.getElementById('add').onclick = () => document.getElementById('file').click();
  document.getElementById('file').onchange = () => {
    const v = document.createElement('video'); v.style.width = '120px'; v.style.height = '120px'; document.getElementById('preview').append(v);
    setTimeout(() => (document.getElementById('next').disabled = false), 300);
  };
  document.getElementById('next').onclick = () => {
    step++;
    document.getElementById('h').textContent = step === 1 ? 'Edit reel' : 'Share reel';
    if (step >= 2) { document.getElementById('next').hidden = true; document.getElementById('share').hidden = false; }
  };
  document.getElementById('share').onclick = () => { window.published = true; };
  document.getElementById('thumb-up').onclick = () => { document.getElementById('thumb-up').setAttribute('aria-pressed', 'true'); document.getElementById('thumb-area').hidden = false; };
  document.getElementById('thumb-frame').onclick = () => { document.getElementById('thumb-frame').setAttribute('aria-pressed', 'true'); document.getElementById('frame-area').hidden = false; };
  document.getElementById('frame-link').onclick = (e) => { e.preventDefault(); document.getElementById('picker').hidden = false; };
  document.getElementById('slider').oninput = (e) => { document.getElementById('ts').textContent = '00:00:0' + Math.floor(e.target.value); };
  document.getElementById('frame-save').onclick = () => { window.frameSaved = document.getElementById('slider').value; document.getElementById('picker').hidden = true; };
  document.querySelectorAll('#picker .x').forEach((b) => (b.onclick = () => (document.getElementById('picker').hidden = true)));
  document.getElementById('thumb-link').onclick = (e) => { e.preventDefault(); document.getElementById('thumb-file').click(); };
  document.getElementById('thumb-file').onchange = () => { const i = document.createElement('img'); i.width = 90; i.height = 160; i.src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='; document.getElementById('thumb-preview').append(i); };
</script>`;

// A Page with Facebook and Instagram whose "Post to" can be changed (listbox, aria-selected options).
// Adding the video puts Instagram back, as Business Suite seemed to do on some runs.
const META_POST_TO_FIXTURE = META_REEL_FIXTURE.replace(
  '<div role="combobox" aria-labelledby="pt pv"><img alt="Facebook" width="16" height="16"><span id="pt">Post to</span><span id="pv">​ Chouf TV Live ​</span></div>',
  `<div role="combobox" aria-labelledby="pt pv" aria-expanded="false"><span class="icons"></span><span id="pt">Post to</span><span id="pv">​ Chouf TV Live ​</span></div>
<div role="listbox" id="dest" hidden><div role="option" data-k="fb"><img alt="Facebook" width="16" height="16">Chouf TV Live</div><div role="option" data-k="ig"><img alt="Instagram" width="16" height="16">chouftv_live</div></div>`,
).replace(
  '</script>',
  `  const sel = { fb: true, ig: true };
  const combo = document.querySelector('[role=combobox]'), list = document.getElementById('dest');
  const draw = () => {
    combo.querySelector('.icons').innerHTML = (sel.fb ? '<img alt="Facebook" width="16" height="16">' : '') + (sel.ig ? '<img alt="Instagram" width="16" height="16">' : '');
    list.querySelectorAll('[role=option]').forEach((o) => o.setAttribute('aria-selected', String(sel[o.dataset.k])));
  };
  combo.onclick = () => { const open = combo.getAttribute('aria-expanded') === 'true'; combo.setAttribute('aria-expanded', String(!open)); list.hidden = open; };
  list.querySelectorAll('[role=option]').forEach((o) => (o.onclick = () => { sel[o.dataset.k] = !sel[o.dataset.k]; draw(); }));
  document.getElementById('file').addEventListener('change', () => { sel.fb = sel.ig = true; draw(); });
  draw();
</script>`,
);

test('Meta Reel without a thumbnail: its first frame is chosen and saved, and Share is never clicked', async () => {
  const { metaModule } = await import('../server/platforms/meta');
  const context = await browser.newContext();
  await context.route('https://business.facebook.com/**', (route) => route.fulfill({ contentType: 'text/html', body: META_REEL_FIXTURE }));
  const page = await context.newPage();
  const { ctx, checks } = testContext(page, {
    targets: ['facebook'],
    text: 'Reel sans miniature',
    media: [{ item: { id: 'v', name: 'clip.mp4', mime: 'video/mp4', size: 24, kind: 'video', source: 'upload' }, path: path.join(tmp, 'clip.mp4') }],
    thumbnail: null,
    meta: { page: 'Chouf TV Live', confirmDestinations: false, videoAs: 'reel' },
  });
  await metaModule.prepare(ctx);
  assert.equal(await page.evaluate(() => (window as unknown as { frameSaved?: string }).frameSaved), '0', 'the picker was moved to the start (it opened at 3 s) and saved');
  assert.equal(await page.locator('#picker').isVisible(), false);
  assert.equal(checks.find((c) => c.label === 'Reel thumbnail: first frame')?.state, 'pass', JSON.stringify(checks));
  assert.equal(await page.locator('#h').innerText(), 'Share reel');
  assert.equal(await page.evaluate(() => (window as unknown as { published: boolean }).published), false);
  await context.close();
});

test('Meta: Facebook only stays Facebook only, even when adding the video puts Instagram back in "Post to"', async () => {
  const { metaModule } = await import('../server/platforms/meta');
  const context = await browser.newContext();
  await context.route('https://business.facebook.com/**', (route) => route.fulfill({ contentType: 'text/html', body: META_POST_TO_FIXTURE }));
  const page = await context.newPage();
  const { ctx, checks } = testContext(page, {
    targets: ['facebook'],
    text: 'Facebook seulement',
    media: [{ item: { id: 'v', name: 'clip.mp4', mime: 'video/mp4', size: 24, kind: 'video', source: 'upload' }, path: path.join(tmp, 'clip.mp4') }],
    thumbnail: null,
    meta: { page: 'Chouf TV Live', confirmDestinations: false, videoAs: 'reel' },
  });
  await metaModule.prepare(ctx);
  assert.deepEqual(await page.locator('[role=combobox] .icons img').evaluateAll((imgs) => imgs.map((i) => i.getAttribute('alt'))), ['Facebook']);
  assert.equal(checks.find((c) => c.label === 'Post to')?.state, 'pass', JSON.stringify(checks));
  await context.close();
});

test('Meta: a "Publish now" final button counts, and a zero-size button of the same kind never hides it ("Composer ready")', async () => {
  const { metaModule } = await import('../server/platforms/meta');
  const context = await browser.newContext();
  // A collapsed (zero-size) "Share" before the real one, and the real one labelled "Publish now".
  const body = META_REEL_FIXTURE.replace('<h1 id="h">Create reel</h1>', '<button style="position:absolute;width:0;height:0;padding:0;border:0;overflow:hidden">Share</button>\n<h1 id="h">Create reel</h1>').replace('<button id="share" hidden>Share</button>', '<button id="share" hidden>Publish now</button>');
  await context.route('https://business.facebook.com/**', (route) => route.fulfill({ contentType: 'text/html', body }));
  const page = await context.newPage();
  const { ctx, checks } = testContext(page, {
    targets: ['facebook'],
    text: 'x',
    media: [{ item: { id: 'v', name: 'clip.mp4', mime: 'video/mp4', size: 24, kind: 'video', source: 'upload' }, path: path.join(tmp, 'clip.mp4') }],
    thumbnail: null,
    meta: { page: 'Chouf TV Live', confirmDestinations: false, videoAs: 'reel' },
  });
  await metaModule.prepare(ctx);
  assert.equal(checks.find((c) => c.label === 'Reel at the Share step')?.state, 'pass', JSON.stringify(checks));
  assert.equal(checks.find((c) => c.label === 'Reel ready')?.state, 'pass', JSON.stringify(checks));
  assert.equal(await page.evaluate(() => (window as unknown as { published: boolean }).published), false);
  await context.close();
});

test('Meta Reel: fills text, adds the video, clicks Next to the Share step, never clicks Share', async () => {
  const { metaModule } = await import('../server/platforms/meta');
  const context = await browser.newContext();
  await context.route('https://business.facebook.com/**', (route) => route.fulfill({ contentType: 'text/html', body: META_REEL_FIXTURE }));
  const page = await context.newPage();
  const { ctx, checks } = testContext(page, {
    targets: ['facebook'],
    text: 'Reel du jour 🎬\nالسطر الثاني',
    media: [{ item: { id: 'v', name: 'clip.mp4', mime: 'video/mp4', size: 24, kind: 'video', source: 'upload' }, path: path.join(tmp, 'clip.mp4') }],
    thumbnail: { item: { id: 'c', name: 'a.png', mime: 'image/png', size: PNG.length, kind: 'image', source: 'upload' }, path: path.join(tmp, 'a.png') },
    meta: { page: 'Chouf TV Live', confirmDestinations: false, videoAs: 'reel' },
  });
  await metaModule.prepare(ctx);
  assert.match(page.url(), /reels_composer/);
  assert.equal(await page.locator('#h').innerText(), 'Share reel', JSON.stringify(checks));
  assert.equal(await page.locator('#thumb-preview img').count(), 1, 'thumbnail uploaded');
  assert.equal(await page.evaluate(() => (window as unknown as { carousel?: number }).carousel ?? 0), 0, 'the thumbnail carousel Next was not used');
  assert.equal(await page.evaluate(() => (window as unknown as { published: boolean }).published), false);
  assert.deepEqual(checks.filter((c) => c.state !== 'pass'), [], JSON.stringify(checks));
  await context.close();
});
