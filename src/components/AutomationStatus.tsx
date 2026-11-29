import { useState } from 'react';
import {
  ArrowClockwiseIcon,
  CaretDownIcon,
  CheckCircleIcon,
  CopyIcon,
  CircleNotchIcon,
  EyeIcon,
  PlayIcon,
  QuestionIcon,
  StopIcon,
  TrayIcon,
  WarningCircleIcon,
  XCircleIcon,
  XIcon,
} from '@phosphor-icons/react';
import { ACTIVE_STATUSES, JOB_STATUS_LABELS, type JobSnapshot } from '../types/platform';
import { PlatformLogo } from './Brand';

interface Props {
  jobs: JobSnapshot[];
  onRetry: (id: string) => void;
  onContinue: (id: string) => void;
  onCancel: (id: string) => void;
  onFocus: (id: string) => void;
  onDismiss: (id: string) => void;
}

const CHECK_ICON = {
  pass: <CheckCircleIcon size={16} weight="fill" aria-label="Passed" />,
  fail: <XCircleIcon size={16} weight="fill" aria-label="Failed" />,
  unverified: <QuestionIcon size={16} weight="bold" aria-label="Not verified" />,
};

/** What a job means for you; also the order the summaries list them in. */
type JobState = 'you' | 'failed' | 'busy' | 'ready' | 'published' | 'cancelled';
const STATE_ORDER: JobState[] = ['you', 'failed', 'busy', 'ready', 'published', 'cancelled'];
const STATE_TONE: Record<JobState, string> = { you: 'warn', failed: 'error', busy: 'busy', ready: 'ok', published: 'ok', cancelled: 'muted' };
const STATE_COUNT: Record<JobState, (n: number) => string> = {
  you: (n) => `${n} need${n === 1 ? 's' : ''} you`,
  failed: (n) => `${n} failed`,
  busy: (n) => `${n} in progress`,
  ready: (n) => `${n} ready to review`,
  published: (n) => `${n} published`,
  cancelled: (n) => `${n} cancelled`,
};

function jobState(job: JobSnapshot): JobState {
  if (job.awaitingUser || job.status === 'needs_attention' || job.status === 'login_required') return 'you';
  if (job.status === 'failed' || job.status === 'cancelled' || job.status === 'ready' || job.status === 'published') return job.status;
  return 'busy';
}

function StateIcon({ state }: { state: JobState }) {
  if (state === 'published') return <CheckCircleIcon size={16} weight="fill" aria-hidden />;
  if (state === 'ready') return <EyeIcon size={16} weight="bold" aria-hidden />;
  if (state === 'failed') return <XCircleIcon size={16} weight="fill" aria-hidden />;
  if (state === 'you') return <WarningCircleIcon size={16} weight="fill" aria-hidden />;
  if (state === 'cancelled') return <StopIcon size={16} aria-hidden />;
  return <CircleNotchIcon size={16} className="spin" aria-hidden />;
}

/** "2 need you · 1 failed · 3 published": the counts that exist, as coloured chips. */
function StatusSummary({ jobs, label }: { jobs: JobSnapshot[]; label: string }) {
  const counts = new Map<JobState, number>();
  for (const job of jobs) counts.set(jobState(job), (counts.get(jobState(job)) ?? 0) + 1);
  return (
    <ul className="job-summary" aria-label={label}>
      {STATE_ORDER.filter((s) => counts.has(s)).map((s) => (
        <li key={s} className={`status tone-${STATE_TONE[s]}`}>
          <StateIcon state={s} />
          {STATE_COUNT[s](counts.get(s)!)}
        </li>
      ))}
    </ul>
  );
}

/** WordPress: the article's title and link, copied together like the Chouf News Desk did. */
function ArticleLink({ article }: { article: NonNullable<JobSnapshot['article']> }) {
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${article.title}\n${article.url}`);
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
  };
  return (
    <div className="article-link">
      <div className="article-link-text">
        <strong dir="auto">{article.title}</strong>
        <a href={article.url} target="_blank" rel="noreferrer" dir="ltr">
          {article.url}
        </a>
        <span className="muted small">
          {copied === 'yes' ? 'Title and link copied.' : copied === 'failed' ? 'Copy blocked by the browser: select the title and link and copy them.' : article.published ? 'Published.' : 'The link works once you publish the article in WordPress.'}
        </span>
      </div>
      <button type="button" className="btn small" onClick={copy}>
        <CopyIcon size={14} aria-hidden /> Copy title &amp; link
      </button>
    </div>
  );
}

function JobRow({ job, onRetry, onContinue, onCancel, onFocus, onDismiss }: { job: JobSnapshot } & Omit<Props, 'jobs'>) {
  const [open, setOpen] = useState(false);
  const active = ACTIVE_STATUSES.includes(job.status);
  const state = jobState(job);
  const tone = STATE_TONE[state];
  const logo = job.moduleId === 'meta' ? 'facebook' : job.moduleId;
  // The post's name is already the group heading.
  const prefix = `${job.postTitle} · `;
  const name = job.postTitle && job.label.startsWith(prefix) ? job.label.slice(prefix.length) : job.label;

  return (
    <li className={`job tone-${tone}`}>
      <div className="job-head">
        <span className="job-logo">
          <PlatformLogo id={logo} size={20} />
        </span>
        <div className="job-title">
          <div className="job-name">
            <strong>{name}</strong>
            <span className={`status tone-${tone}`}>
              <StateIcon state={state} />
              {job.awaitingUser ? 'Your turn' : JOB_STATUS_LABELS[job.status]}
            </span>
          </div>
          {job.message && <span className="job-message">{job.message}</span>}
        </div>
        <div className="job-actions">
          {job.hasPage && (job.status === 'ready' || job.status === 'needs_attention' || job.status === 'published') && (
            <button type="button" className="btn primary small" onClick={() => onFocus(job.id)}>
              <EyeIcon size={14} aria-hidden /> {job.status === 'published' ? 'Show tab' : 'Review post'}
            </button>
          )}
          {(job.status === 'failed' || job.status === 'cancelled' || job.status === 'needs_attention') && (
            <button type="button" className="btn small" onClick={() => onRetry(job.id)}>
              <ArrowClockwiseIcon size={14} aria-hidden /> Retry
            </button>
          )}
          {active && (
            <button type="button" className="btn small ghost danger" onClick={() => onCancel(job.id)}>
              <StopIcon size={14} aria-hidden /> Cancel
            </button>
          )}
          <button type="button" className="btn small ghost details-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            Details <CaretDownIcon size={12} aria-hidden />
          </button>
        </div>
        {!active && (
          <button type="button" className="btn icon ghost job-dismiss" aria-label="Remove from list" onClick={() => onDismiss(job.id)}>
            <XIcon size={14} />
          </button>
        )}
      </div>
      {active && <progress className="job-progress" max={100} value={job.progress} aria-label="Progress" />}

      {job.awaitingUser && (
        <div className="awaiting">
          <p>{job.awaitingUser}</p>
          <div className="row">
            <button type="button" className="btn primary small" onClick={() => onContinue(job.id)}>
              <PlayIcon size={14} weight="fill" aria-hidden /> Continue
            </button>
            {job.hasPage && (
              <button type="button" className="btn small" onClick={() => onFocus(job.id)}>
                <EyeIcon size={14} aria-hidden /> Show tab
              </button>
            )}
          </div>
        </div>
      )}

      {job.article && <ArticleLink article={job.article} />}

      {open && (
        <div className="job-details">
          {job.checks.length > 0 && (
            <ul className="checks">
              {job.checks.map((c) => (
                <li key={c.label} className={`check-${c.state}`}>
                  {CHECK_ICON[c.state]}
                  <span>
                    {c.label}
                    {c.detail && <small> · {c.detail}</small>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {job.currentStep && active && <p className="muted">Current step: {job.currentStep}</p>}
          <pre className="job-logs">{job.logs.map((l) => `${new Date(l.ts).toLocaleTimeString()}  ${l.message}`).join('\n')}</pre>
        </div>
      )}
    </li>
  );
}

export function AutomationStatus(props: Props) {
  if (props.jobs.length === 0) {
    return (
      <div className="empty">
        <TrayIcon size={28} aria-hidden />
        <p>
          <strong>Nothing prepared yet.</strong>
          <span>Write your post, choose where it goes, then press Prepare posts.</span>
        </p>
      </div>
    );
  }
  const byPost = new Map<string, { title: string; jobs: JobSnapshot[] }>();
  for (const job of props.jobs) {
    const g = byPost.get(job.postId) ?? { title: job.postTitle || 'Post', jobs: [] };
    g.jobs.push(job);
    byPost.set(job.postId, g);
  }
  const list = (jobs: JobSnapshot[]) => (
    <ul className="job-list">
      {jobs.map((job) => (
        <JobRow key={job.id} job={job} {...props} />
      ))}
    </ul>
  );
  return (
    <div className="job-board">
      {props.jobs.length > 1 && <StatusSummary jobs={props.jobs} label="All posts" />}
      {byPost.size > 1
        ? [...byPost].map(([postId, g]) => (
            <section key={postId} className="job-group" aria-label={g.title}>
              <header className="job-group-head">
                <h3 className="job-group-title">{g.title}</h3>
                <StatusSummary jobs={g.jobs} label={`${g.title}: status`} />
              </header>
              {list(g.jobs)}
            </section>
          ))
        : list(props.jobs)}
    </div>
  );
}
