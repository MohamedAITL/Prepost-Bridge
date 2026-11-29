import { useState } from 'react';
import { PencilSimpleIcon, PlusIcon, TrashIcon, UserCircleIcon } from '@phosphor-icons/react';
import type { DestinationProfile } from '../../shared/types';
import { nameTaken } from '../../shared/profiles';

interface Props {
  profiles: DestinationProfile[];
  /** The profile in use: the one matching this post's choices, else the one last picked ('' = none). */
  active: string;
  /** The choices were changed since `active` was picked: Modify saves them into it. */
  changed: boolean;
  /** Other posts that follow `active`: Modify updates them too. */
  followers: number;
  onApply: (profile: DestinationProfile) => void;
  /** Save this post's choices as a new profile, or over `replacing` (which may be renamed). */
  onSave: (name: string, replacing?: string) => void;
  onDelete: (name: string) => void;
}

/** Named, saved "Choose where to post" selections: pick yours, add one, or modify yours. */
export function ProfilePicker({ profiles, active, changed, followers, onApply, onSave, onDelete }: Props) {
  const [mode, setMode] = useState<'add' | 'modify' | null>(null);
  const [name, setName] = useState('');
  const trimmed = name.trim();
  const taken = nameTaken(profiles, trimmed, mode === 'modify' ? active : '');
  const open = (next: 'add' | 'modify') => {
    setName(next === 'modify' ? active : '');
    setMode(next);
  };

  if (mode) {
    return (
      <form
        className="profile-bar"
        onSubmit={(e) => {
          e.preventDefault();
          if (!trimmed || taken) return;
          onSave(trimmed, mode === 'modify' ? active : undefined);
          setMode(null);
        }}
      >
        <input
          className="input"
          autoFocus
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setMode(null)}
          placeholder="Profile name, e.g. Sara · Sport"
          aria-label="Profile name"
          aria-describedby="profile-hint"
        />
        <p id="profile-hint" className={`profile-hint${taken ? ' is-error' : ''}`}>
          {taken
            ? 'Another profile already has this name.'
            : mode === 'add'
              ? 'Saves the choices below as a new profile, followed by this post.'
              : `Saves the choices below into "${active}"${followers ? ` and the ${followers} other ${followers > 1 ? 'posts that follow' : 'post that follows'} it` : ''}. You can also rename it.`}
        </p>
        <div className="profile-actions">
          <button type="submit" className="btn primary small" disabled={!trimmed || taken}>
            {mode === 'add' ? 'Add profile' : 'Save changes'}
          </button>
          <button type="button" className="btn small ghost" onClick={() => setMode(null)}>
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
          value={changed ? '' : active}
          aria-label="Profile"
          onChange={(e) => {
            const profile = profiles.find((p) => p.name === e.target.value);
            if (profile) onApply(profile);
          }}
        >
          {/* Picking the changed profile again puts its saved choices back. */}
          <option value="" disabled={!!profiles.length}>
            {changed ? `${active} (changed)` : profiles.length ? 'Choose a profile…' : 'No saved profiles yet'}
          </option>
          {profiles.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <div className="profile-actions">
        <button type="button" className="btn small" onClick={() => open('add')}>
          <PlusIcon size={14} aria-hidden /> Add profile
        </button>
        {active && (
          <button type="button" className={`btn small${changed ? ' primary' : ''}`} onClick={() => open('modify')} title={changed ? 'Save the new choices into this profile' : 'Rename this profile'}>
            <PencilSimpleIcon size={14} aria-hidden /> Modify
          </button>
        )}
        {active && (
          <button type="button" className="btn icon ghost" aria-label={`Delete the profile "${active}"`} title="Delete this profile" onClick={() => window.confirm(`Delete the profile "${active}"?`) && onDelete(active)}>
            <TrashIcon size={15} />
          </button>
        )}
      </div>
    </div>
  );
}
