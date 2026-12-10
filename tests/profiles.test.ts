import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyDraft, type Draft } from '../shared/types';
import { applyProfile, fitProfile, hasChoices, keepSavedPages, matchingProfile, nameTaken, profileFromDraft, putProfile, setPlatformOn } from '../shared/profiles';
import { followMedia, youtubeTypeFor } from '../shared/validation';
import { parseProfiles } from '../server/services/contentValidator';

function draftWith(edit: (d: Draft) => void): Draft {
  const d = emptyDraft();
  edit(d);
  return d;
}

const sport = draftWith((d) => {
  d.platforms.facebook.enabled = true;
  d.platforms.youtube.enabled = true;
  d.platforms.whatsapp.enabled = true;
  d.meta.pages = [{ name: 'ChoufSport', instagram: true }, { name: 'Chouf TV', facebook: true, instagram: false }];
  d.youtube.channel = 'ChoufSport';
  d.whatsapp.channels = ['ChoufSport'];
  d.platforms.x.customText = 'kept';
});

test('profiles: saving keeps only the choices of platforms that are on', () => {
  const p = profileFromDraft('Sara', draftWith((d) => {
    d.platforms.x.enabled = true;
    d.youtube.channel = 'Hidden';
    d.whatsapp.channels = ['Hidden'];
    d.meta.pages = [{ name: 'Hidden', instagram: true }];
  }));
  assert.deepEqual(p, { name: 'Sara', platforms: ['x'], metaPages: [], youtubeChannel: '', whatsappChannels: [] });
});

test('profiles: applying one restores its choices on another post, and nothing else', () => {
  const saved = profileFromDraft('Sara · Sport', sport);
  const other = draftWith((d) => {
    d.sharedText = 'my text';
    d.platforms.x.enabled = true;
    d.youtube.title = 'my title';
  });
  const applied = applyProfile(other, saved);
  assert.equal(applied.sharedText, 'my text');
  assert.equal(applied.youtube.title, 'my title');
  assert.equal(applied.platforms.x.enabled, false, 'X is off in the profile');
  assert.deepEqual(profileFromDraft('Sara · Sport', applied), saved);
  // YouTube turned on without a video becomes a YouTube post, as with its switch.
  assert.equal(applied.youtube.postType, 'post');
  assert.equal(matchingProfile(applied, [profileFromDraft('X only', other), saved])?.name, 'Sara · Sport');
});

test('profiles: matching ignores order and stops when a choice changes', () => {
  const saved = profileFromDraft('Sara', sport);
  const twin = { ...saved, name: 'Hamza', metaPages: [...saved.metaPages].reverse() };
  assert.equal(hasChoices(sport, twin), true, 'same Pages in another order');
  assert.equal(matchingProfile(sport, [saved, twin])?.name, 'Sara');
  const changed = { ...sport, whatsapp: { channels: [] } };
  assert.equal(hasChoices(changed, saved), false);
  assert.equal(matchingProfile(changed, [saved, twin]), undefined);
});

test('profiles: Pages and channels no longer saved drop out when a profile is put on a post', () => {
  const saved = profileFromDraft('Sara', sport);
  const lists = { metaPages: [{ name: 'ChoufSport', instagram: false }, { name: 'Other', instagram: true }], youtubeChannels: ['Other'], whatsappChannels: ['ChoufSport'] };
  const fit = fitProfile(saved, lists);
  assert.deepEqual(fit.metaPages, [{ name: 'ChoufSport', facebook: true, instagram: false }], '"Chouf TV" left the list; ChoufSport lost its Instagram');
  assert.equal(fit.youtubeChannel, '');
  assert.deepEqual(fit.whatsappChannels, ['ChoufSport']);
  // A Page ticked for Instagram only, whose Instagram is gone, is dropped altogether.
  assert.deepEqual(keepSavedPages([{ name: 'A', facebook: false, instagram: true }], [{ name: 'A', instagram: false }]), []);
});

test('profiles: add, modify (in place, renamed), names unique in any case; the engine keeps one per name', () => {
  const a = profileFromDraft('Sara', sport);
  const h = profileFromDraft('Hamza', emptyDraft());
  const both = putProfile([a], h);
  assert.deepEqual(both.map((p) => p.name), ['Sara', 'Hamza']);
  const modified = putProfile(both, profileFromDraft('Sara · Sport', emptyDraft()), 'Sara');
  assert.deepEqual(modified.map((p) => p.name), ['Sara · Sport', 'Hamza']);
  assert.deepEqual(modified[0].platforms, []);
  assert.equal(nameTaken(both, ' sara '), true);
  assert.equal(nameTaken(both, 'SARA', 'Sara'), false, 'keeping its own name while modifying');
  assert.equal(nameTaken(both, 'hamza', 'Sara'), true);
  const b = profileFromDraft('sara', emptyDraft());
  assert.deepEqual(parseProfiles([a, { ...b, name: ' SARA ' }]).map((p) => p.name), ['Sara']);
  assert.throws(() => parseProfiles([{ ...a, platforms: ['myspace'] }]));
  assert.throws(() => parseProfiles([{ ...a, name: '  ' }]));
});

test('YouTube: its type follows the media YouTube gets; a type picked by hand stays until that changes', () => {
  const video = { id: 'v', name: 'reel.mp4', mime: 'video/mp4', size: 1, kind: 'video' as const, source: 'upload' as const };
  const image = { id: 'i', name: 'a.png', mime: 'image/png', size: 1, kind: 'image' as const, source: 'upload' as const };
  // Turned on (by hand or by a profile) before the video is added: a channel post; the video makes it a video.
  let d = setPlatformOn(emptyDraft(), 'youtube', true);
  assert.equal(d.youtube.postType, 'post');
  d = followMedia(d, { ...d, media: [video] });
  assert.equal(d.youtube.postType, 'video');
  // Turned on with the video already there: a video, even when the last post was a channel post.
  assert.equal(setPlatformOn(draftWith((x) => { x.media = [video]; x.youtube.postType = 'post'; }), 'youtube', true).youtube.postType, 'video');
  // A channel post picked by hand stays while YouTube's media keeps its video...
  const picked = { ...d, youtube: { ...d.youtube, postType: 'post' as const } };
  assert.equal(followMedia(picked, { ...picked, media: [video, image] }).youtube.postType, 'post');
  // ...and the last video going makes it a channel post.
  assert.equal(followMedia(d, { ...d, media: [image] }).youtube.postType, 'post');
  // YouTube-only images instead of the shared video: YouTube gets no video.
  assert.equal(youtubeTypeFor(draftWith((x) => { x.media = [video, { ...image, youtubeOnly: true }]; })), 'post');
});

test('Meta: a single video becomes a Reel when it arrives, even if "Regular post" was remembered; picked by hand it stays', () => {
  const video = { id: 'v', name: 'reel.mp4', mime: 'video/mp4', size: 1, kind: 'video' as const, source: 'upload' as const };
  const image = { id: 'i', name: 'a.png', mime: 'image/png', size: 1, kind: 'image' as const, source: 'upload' as const };
  const remembered = draftWith((x) => { x.meta.videoAs = 'post'; }); // copied from an earlier post
  const reel = followMedia(remembered, { ...remembered, media: [video] });
  assert.equal(reel.meta.videoAs, 'reel');
  const picked = { ...reel, meta: { ...reel.meta, videoAs: 'post' as const } };
  assert.equal(followMedia(picked, { ...picked, sharedText: 'edited' }).meta.videoAs, 'post', 'Regular post picked by hand stays');
  assert.equal(followMedia(remembered, { ...remembered, media: [video, image] }).meta.videoAs, 'post', 'several files are not a Reel');
  const withImage = { ...remembered, media: [video, image] };
  assert.equal(followMedia(withImage, { ...withImage, media: [video] }).meta.videoAs, 'reel', 'down to one video: a Reel');
});
