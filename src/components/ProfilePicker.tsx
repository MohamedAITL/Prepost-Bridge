import { useState } from 'react';
import { FloppyDiskIcon, TrashIcon, UserCircleIcon } from '@phosphor-icons/react';
import type { DestinationProfile } from '../../shared/types';

interface Props {
  profiles: DestinationProfile[];
  /** The saved profile matching this post's choices ('' = none does). */
  current: string;
  onApply: (profile: DestinationProfile) => void;
  onSave: (name: string) => void;
  onDelete: (name: string) => void;
}

/** Named, saved "Choose where to post" selections: pick yours, or save the current choices. */
export function ProfilePicker({ profiles, current, onApply, onSave, onDelete }: Props) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const trimmed = name.trim();
  const replaces = profiles.some((p) => p.name.toLowerCase() === trimmed.toLowerCase());

  if (naming) {
    return (
      <form
        className="profile-bar"
        onSubmit={(e) => {
          e.preventDefault();
          if (!trimmed) return;
          onSave(trimmed);
          setNaming(false);
        }}
      >
        <input
          className="input"
          autoFocus
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setNaming(false)}
          placeholder="Profile name, e.g. Sara · Sport"
          aria-label="Profile name"
        />
        <div className="profile-actions">
          <button type="submit" className="btn primary small" disabled={!trimmed}>
            {replaces ? 'Replace' : 'Save'}
          </button>
          <button type="button" className="btn small ghost" onClick={() => setNaming(false)}>
            Cancel
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="profile-bar">
      <label className="input-icon profile-select">
        <UserCircleIcon size={18} aria-hidden />
        <select
          className="input"
          value={current}
          aria-label="Profile"
          onChange={(e) => {
            const profile = profiles.find((p) => p.name === e.target.value);
            if (profile) onApply(profile);
          }}
        >
          <option value="" disabled={!!profiles.length}>
            {profiles.length ? 'Choose a profile…' : 'No saved profiles yet'}
          </option>
          {profiles.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <div className="profile-actions">
        <button
          type="button"
          className="btn small"
          onClick={() => {
            setName(current);
            setNaming(true);
          }}
        >
          <FloppyDiskIcon size={14} aria-hidden /> Save as profile
        </button>
        {current && (
          <button type="button" className="btn icon ghost" aria-label={`Delete the profile "${current}"`} title="Delete this profile" onClick={() => window.confirm(`Delete the profile "${current}"?`) && onDelete(current)}>
            <TrashIcon size={15} />
          </button>
        )}
      </div>
    </div>
  );
}
