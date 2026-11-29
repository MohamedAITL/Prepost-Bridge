import { DESTINATIONS, type DestinationId, type DestinationProfile, type Draft } from './types';

/** Turn a platform on or off. YouTube turned on for a post without a video becomes a YouTube post. */
export function setPlatformOn(draft: Draft, d: DestinationId, enabled: boolean): Draft {
  const next = { ...draft, platforms: { ...draft.platforms, [d]: { ...draft.platforms[d], enabled } } };
  if (d === 'youtube' && enabled && !draft.media.some((m) => m.kind === 'video')) next.youtube = { ...draft.youtube, postType: 'post' };
  return next;
}

/** This post's "Choose where to post" choices, as a profile. Choices of platforms left off aren't kept. */
export function profileFromDraft(name: string, draft: Draft): DestinationProfile {
  const on = (d: DestinationId) => draft.platforms[d].enabled;
  return {
    name,
    platforms: DESTINATIONS.filter(on),
    metaPages: on('facebook') ? draft.meta.pages.map((p) => ({ name: p.name, facebook: p.facebook !== false, instagram: p.instagram })) : [],
    youtubeChannel: on('youtube') ? draft.youtube.channel : '',
    whatsappChannels: on('whatsapp') ? [...draft.whatsapp.channels] : [],
  };
}

/** Put a profile's choices on this post; its text, media and other settings stay as they are. */
export function applyProfile(draft: Draft, profile: DestinationProfile): Draft {
  let next = draft;
  for (const d of DESTINATIONS) {
    const want = profile.platforms.includes(d);
    if (draft.platforms[d].enabled !== want) next = setPlatformOn(next, d, want);
  }
  const has = (d: DestinationId) => profile.platforms.includes(d);
  return {
    ...next,
    meta: has('facebook') ? { ...next.meta, pages: profile.metaPages.map((p) => ({ ...p })) } : next.meta,
    youtube: has('youtube') ? { ...next.youtube, channel: profile.youtubeChannel } : next.youtube,
    whatsapp: has('whatsapp') ? { channels: [...profile.whatsappChannels] } : next.whatsapp,
  };
}

/** Order-independent fingerprint of a profile's choices (not its name). */
function choicesKey(p: DestinationProfile): string {
  return JSON.stringify([
    [...p.platforms].sort(),
    p.metaPages.map((m) => `${m.name}\u0000${m.facebook !== false}\u0000${m.instagram}`).sort(),
    p.youtubeChannel,
    [...p.whatsappChannels].sort(),
  ]);
}

/** The saved profile whose choices are exactly this post's, if any; `prefer` wins among equal ones. */
export function matchingProfile(draft: Draft, profiles: DestinationProfile[], prefer = ''): DestinationProfile | undefined {
  const current = choicesKey(profileFromDraft('', draft));
  const matches = profiles.filter((p) => choicesKey(p) === current);
  return matches.find((p) => p.name === prefer) ?? matches[0];
}

/** Add a profile, or save over the one named `replacing` (in place, e.g. renamed). */
export function putProfile(profiles: DestinationProfile[], profile: DestinationProfile, replacing?: string): DestinationProfile[] {
  return replacing === undefined ? [...profiles, profile] : profiles.map((p) => (p.name === replacing ? profile : p));
}

/** Another profile than `except` already has this name (any case). */
export function nameTaken(profiles: DestinationProfile[], name: string, except = ''): boolean {
  const wanted = name.trim().toLowerCase();
  return profiles.some((p) => p.name !== except && p.name.toLowerCase() === wanted);
}
