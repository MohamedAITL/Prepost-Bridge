import { useEffect, useRef, useState } from 'react';
import { CheckSquareIcon, CopyIcon, DotsThreeIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { enabledDestinations, planJobs } from '../../shared/validation';
import type { BatchPost } from '../../shared/types';

interface Props {
  posts: BatchPost[];
  activeId: string;
  /** post id → true when that post has a blocking error. */
  errors: Record<string, boolean>;
  /** Saved profile names: a post shows the one it follows while that profile exists. */
  profiles: string[];
  onSelect: (id: string) => void;
  onAdd: () => void;
  onDuplicate: (id: string) => void;
  onRemove: (ids: string[]) => void;
  /** Make these posts follow this profile. */
  onLink: (ids: string[], profile: string) => void;
  onRename: (id: string, title: string) => void;
}

/** Short summary for a post tab: its profile, then "3 tabs" or "no platform". */
function summary(post: BatchPost, profiles: string[]): string {
  const tabs = planJobs(post.draft).length;
  const what = enabledDestinations(post.draft).length === 0 ? 'no platform' : `${tabs} ${tabs === 1 ? 'tab' : 'tabs'}`;
  return post.profile && profiles.includes(post.profile) ? `${post.profile} · ${what}` : what;
}

export function PostStrip({ posts, activeId, errors, profiles, onSelect, onAdd, onDuplicate, onRemove, onLink, onRename }: Props) {
  const [menuId, setMenuId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const menuRef = useRef<HTMLDivElement>(null);
  const chosen = picked.filter((id) => posts.some((p) => p.id === id)); // posts deleted meanwhile drop out
  const stopSelecting = () => {
    setSelecting(false);
    setPicked([]);
  };

  useEffect(() => {
    if (!menuId) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuId(null);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuId]);

  if (posts.length === 1 && !errors[posts[0].id] && !editingId) {
    // A single post: just the "+ New post" affordance, no clutter.
    const profile = posts[0].profile && profiles.includes(posts[0].profile) ? posts[0].profile : '';
    return (
      <div className="post-strip">
        <span className="post-tab is-active single">
          {posts[0].title}
          {profile && <small> · {profile}</small>}
        </span>
        <button type="button" className="btn small ghost" onClick={onAdd}>
          <PlusIcon size={15} aria-hidden /> New post
        </button>
      </div>
    );
  }

  if (selecting) {
    const all = chosen.length === posts.length;
    return (
      <div className="post-strip is-selecting" role="group" aria-label="Choose posts">
        {posts.map((p) => (
          <label key={p.id} className={`post-tab post-pick${chosen.includes(p.id) ? ' is-picked' : ''}`}>
            <input type="checkbox" checked={chosen.includes(p.id)} onChange={() => setPicked(chosen.includes(p.id) ? chosen.filter((x) => x !== p.id) : [...chosen, p.id])} />
            <span className="post-tab-main">
              <span className="post-title">{p.title}</span>
              <small>{summary(p, profiles)}</small>
            </span>
          </label>
        ))}
        <div className="post-select-bar">
          <button type="button" className="btn small ghost" onClick={() => setPicked(all ? [] : posts.map((p) => p.id))}>
            {all ? 'Select none' : 'Select all'}
          </button>
          {profiles.length > 0 && (
            <select
              className="input post-link"
              value=""
              disabled={!chosen.length}
              aria-label="Make the selected posts follow a profile"
              onChange={(e) => {
                if (e.target.value) onLink(chosen, e.target.value);
              }}
            >
              <option value="">Link to profile…</option>
              {profiles.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="btn small danger"
            disabled={!chosen.length}
            onClick={() => {
              const n = chosen.length;
              if (!window.confirm(`Delete ${n === 1 ? 'this post' : `these ${n} posts`}? ${n === 1 ? 'Its' : 'Their'} text and media are removed; anything already prepared stays in step 4.`)) return;
              onRemove(chosen);
              stopSelecting();
            }}
          >
            <TrashIcon size={14} aria-hidden /> Delete{chosen.length ? ` (${chosen.length})` : ''}
          </button>
          <button type="button" className="btn small" onClick={stopSelecting}>
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="post-strip" role="tablist" aria-label="Posts">
      {posts.map((p) => (
        <div key={p.id} className={`post-tab${p.id === activeId ? ' is-active' : ''}${menuId === p.id ? ' has-menu' : ''}`}>
          {editingId === p.id ? (
            <input
              autoFocus
              className="post-rename"
              defaultValue={p.title}
              onBlur={(e) => {
                onRename(p.id, e.target.value);
                setEditingId(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') setEditingId(null);
              }}
            />
          ) : (
            <button type="button" role="tab" aria-selected={p.id === activeId} className="post-tab-main" onClick={() => onSelect(p.id)} onDoubleClick={() => setEditingId(p.id)}>
              {errors[p.id] && <span className="dot is-error" aria-label="Has errors" />}
              <span className="post-title">{p.title}</span>
              <small>{summary(p, profiles)}</small>
            </button>
          )}
          <div className="menu-anchor" ref={menuId === p.id ? menuRef : undefined}>
            <button type="button" className="btn icon ghost post-menu-btn" aria-label={`${p.title} options`} aria-expanded={menuId === p.id} onClick={() => setMenuId(menuId === p.id ? null : p.id)}>
              <DotsThreeIcon size={16} weight="bold" />
            </button>
            {menuId === p.id && (
              <div className="popover post-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setEditingId(p.id);
                    setMenuId(null);
                  }}
                >
                  <PencilSimpleIcon size={15} aria-hidden /> Rename
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onDuplicate(p.id);
                    setMenuId(null);
                  }}
                >
                  <CopyIcon size={15} aria-hidden /> Duplicate
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="danger"
                  disabled={posts.length === 1}
                  onClick={() => {
                    onRemove([p.id]);
                    setMenuId(null);
                  }}
                >
                  <TrashIcon size={15} aria-hidden /> Delete
                </button>
              </div>
            )}
          </div>
        </div>
      ))}
      <button type="button" className="btn small ghost post-add" onClick={onAdd}>
        <PlusIcon size={15} aria-hidden /> New post
      </button>
      {posts.length > 1 && (
        <button type="button" className="btn small ghost post-add" onClick={() => setSelecting(true)}>
          <CheckSquareIcon size={15} aria-hidden /> Select
        </button>
      )}
    </div>
  );
}
