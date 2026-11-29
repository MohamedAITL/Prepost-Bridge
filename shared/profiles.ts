import { DESTINATIONS, type DestinationId, type DestinationProfile, type Draft, type MetaPage } from './types';
import { youtubeTypeFor } from './validation';

/** Turn a platform on or off. YouTube turned on takes the type its media calls for (video or channel post). */
export function setPlatformOn(draft: Draft, d: DestinationId, enabled: boolean): Draft {
  const next = { ...draft, platforms: { ...draft.platforms, [d]: { ...draft.platforms[d], enabled } } };
  if (d === 'youtube' && enabled) next.youtube = { ...draft.youtube, postType: youtubeTypeFor(draft) };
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

/** Ticked Pages still in the saved list; Instagram only where the Page still has it; none = dropped. */
export function keepSavedPages(ticked: MetaPage[], saved: MetaPage[]): MetaPage[] {
  return saved.flatMap((p) => {
    const t = ticked.find((s) => s.name === p.name);
    const next = t && { ...t, instagram: t.instagram && p.instagram };
    return next && (next.facebook !== false || next.instagram) ? [next] : [];
  });
}

/** A profile without the Pages and channels that left your saved lists since it was saved. */
export function fitProfile(profile: DestinationProfile, lists: { metaPages: MetaPage[]; youtubeChannels: string[]; whatsappChannels: string[] }): DestinationProfile {
  return {
    ...profile,
    metaPages: keepSavedPages(profile.metaPages, lists.metaPages),
    youtubeChannel: lists.youtubeChannels.includes(profile.youtubeChannel) ? profile.youtubeChannel : '',
    whatsappChannels: profile.whatsappChannels.filter((c) => lists.whatsappChannels.includes(c)),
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

/** This post's choices are exactly the profile's. */
export function hasChoices(draft: Draft, profile: DestinationProfile): boolean {
  return choicesKey(profileFromDraft('', draft)) === choicesKey(profile);
}

/** The first saved profile whose choices are exactly this post's, if any. */
export function matchingProfile(draft: Draft, profiles: DestinationProfile[]): DestinationProfile | undefined {
  return profiles.find((p) => hasChoices(draft, p));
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
