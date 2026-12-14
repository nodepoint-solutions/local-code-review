import { useState, type JSX } from 'react'
import type { PRFile, ReviewComment, PrDetail, ReviewFile } from '../../../shared/types'
import { PRWorkflow } from '../../../shared/pr-workflow'
import SubmitFixDialog from './SubmitFixDialog'
import styles from './ReviewPanel.module.css'

interface Props {
  pr: PRFile
  review: ReviewFile | null
  reviews: ReviewFile[]
  comments: ReviewComment[]
  prId: string
  repoPath: string
  onClose: () => void
  onSubmitted: (updated: PrDetail | null) => void
}

function XIcon(): JSX.Element {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  )
}

function CheckIcon(): JSX.Element {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  )
}

export default function ReviewPanel({
  pr,
  review,
  reviews,
  comments,
  prId,
  repoPath,
  onClose,
  onSubmitted,
}: Props): JSX.Element {
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [exportError, setExportError] = useState('')
  const [reopening, setReopening] = useState(false)
  const [fixDialog, setFixDialog] = useState<{
    assignee: 'claude' | 'copilot'
    reviewId: string
    count: number
  } | null>(null)
  const workflow = new PRWorkflow(pr, review ?? null, reviews)

  async function handleSubmit(): Promise<void> {
    if (!review) return
    setSubmitting(true)
    setError('')
    const result = await window.api.submitReview(repoPath, prId, review.id)
    if ('error' in result) {
      setError(result.error)
      setSubmitting(false)
      return
    }
    const updated = await window.api.getPr(repoPath, prId)
    if (updated && 'error' in updated) {
      setSubmitting(false)
      return
    }
    onSubmitted(updated as PrDetail | null)
    setSubmitting(false)
    const submittedPr = (updated as PrDetail | null)?.pr
    if (submittedPr?.assignee) {
      setFixDialog({ assignee: submittedPr.assignee, reviewId: review.id, count: comments.length })
    }
  }

  async function handleReopen(): Promise<void> {
    if (!review) return
    setReopening(true)
    setError('')
    const result = await window.api.reopenReview(repoPath, prId, review.id)
    if ('error' in result) {
      setError(result.error)
      setReopening(false)
      return
    }
    const updated = await window.api.getPr(repoPath, prId)
    onSubmitted(updated && 'error' in updated ? null : (updated as PrDetail | null))
    setReopening(false)
  }

  async function handleExport(): Promise<void> {
    if (!review) return
    setExportError('')
    const result = await window.api.downloadMarkdown(repoPath, prId, review.id)
    if ('error' in result && result.error !== 'cancelled') {
      setExportError('Export failed — see logs for details.')
    }
  }

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <div className={styles.headerTitle}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span>Review</span>
          {comments.length > 0 && <span className={styles.badge}>{comments.length}</span>}
        </div>
        <button className={styles.closeBtn} onClick={onClose} title="Close panel">
          <XIcon />
        </button>
      </div>

      {(workflow.phase === 'reviewed' || workflow.phase === 'in_fix') && (
        <div className={styles.submittedBanner}>
          <CheckIcon />
          <span className={styles.submittedText}>Review submitted</span>
          {workflow.allowsReopenReview() && (
            <button className={styles.reopenBtn} onClick={handleReopen} disabled={reopening}>
              {reopening ? 'Reopening…' : 'Return to editing'}
            </button>
          )}
        </div>
      )}

      {workflow.phase === 'fix_complete' && (
        <div className={styles.completeBanner}>
          <CheckIcon />
          All comments addressed
        </div>
      )}

      {error && !workflow.allowsSubmit() && <div className={styles.bannerError}>{error}</div>}

      <div className={styles.list}>
        {comments.length === 0 ? (
          <div className={styles.empty}>
            {workflow.phase === 'awaiting_review' ? (
              <>
                <p className={styles.emptyTitle}>No review started</p>
                <p className={styles.emptyText}>
                  Open <strong>Files changed</strong> and click the <strong>+</strong> button on any
                  diff line — your first comment starts the review.
                </p>
              </>
            ) : workflow.phase === 'fix_complete' ? (
              <>
                <p className={styles.emptyTitle}>All comments addressed</p>
                <p className={styles.emptyText}>
                  Adding a new comment on the diff starts the next review round.
                </p>
              </>
            ) : (
              <>
                <p className={styles.emptyTitle}>No comments yet</p>
                <p className={styles.emptyText}>
                  Click the <strong>+</strong> button on any diff line to add a comment.
                </p>
              </>
            )}
          </div>
        ) : (
          comments.map((comment) => (
            <div key={comment.id} className={styles.commentItem}>
              <div className={styles.commentFile}>
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                </svg>
                <span className={styles.commentFileName} title={comment.file}>
                  {comment.file}
                </span>
                <span className={styles.commentLines}>
                  :{comment.start_line}
                  {comment.start_line !== comment.end_line ? `–${comment.end_line}` : ''}
                </span>
                {comment.is_stale && <span className={styles.staleTag}>outdated</span>}
              </div>
              <p className={styles.commentBody}>{comment.body}</p>
            </div>
          ))
        )}
      </div>

      {review !== null && comments.length > 0 && (
        <div className={styles.exportRow}>
          <button className={styles.exportBtn} onClick={handleExport}>
            Export as Markdown
          </button>
          {exportError && <span className={styles.exportError}>{exportError}</span>}
        </div>
      )}

      {workflow.allowsSubmit() && (
        <div className={styles.footer}>
          {error && (
            <div className={styles.error}>
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              {error}
            </div>
          )}
          <button
            className="primary"
            onClick={handleSubmit}
            disabled={submitting || comments.length === 0}
            style={{ width: '100%' }}
          >
            {submitting
              ? 'Submitting…'
              : `Submit review (${comments.length} comment${comments.length !== 1 ? 's' : ''})`}
          </button>
        </div>
      )}

      {fixDialog && (
        <SubmitFixDialog
          assignee={fixDialog.assignee}
          commentCount={fixDialog.count}
          repoPath={repoPath}
          prId={prId}
          reviewId={fixDialog.reviewId}
          onClose={() => setFixDialog(null)}
          onUpdated={onSubmitted}
        />
      )}
    </div>
  )
}
