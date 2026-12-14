import type { JSX } from 'react'
import type { ReviewComment, ParsedFile } from '../../../../shared/types'
import DiffLine from './DiffLine'
import CommentThread from '../CommentThread'
import CommentBox from '../CommentBox'
import styles from './UnifiedDiff.module.css'

interface Props {
  file: ParsedFile
  comments: ReviewComment[]
  language: string | null
  onStartComment: (diffLineNumber: number, side: 'left' | 'right') => void
  onExtendComment: (diffLineNumber: number) => void
  onHoverLine: (lineNumber: number) => void
  isSelecting: boolean
  selectionStart: number | null
  selectionEnd: number | null
  hoverLine: number | null
  allowDeleteComment?: boolean
  onDeleteComment?: (commentId: string) => void
  onResolveComment?: (commentId: string, status: 'resolved' | 'wont_fix') => void
  focusedCommentId?: string
  showCommentBox?: boolean
  commentBoxEndLine?: number | null
  commentBoxStartLine?: number | null
  onCommentBoxSubmit?: (body: string) => Promise<void>
  onCommentBoxCancel?: () => void
  matchedLineNumbers?: Set<number>
  activeMatchLineNumber?: number | null
}

export default function UnifiedDiff({
  file,
  comments: allComments,
  language,
  onStartComment,
  onExtendComment,
  onHoverLine,
  isSelecting,
  selectionStart,
  selectionEnd,
  hoverLine,
  allowDeleteComment,
  onDeleteComment,
  onResolveComment,
  focusedCommentId,
  showCommentBox,
  commentBoxEndLine,
  commentBoxStartLine,
  onCommentBoxSubmit,
  onCommentBoxCancel,
  matchedLineNumbers,
  activeMatchLineNumber,
}: Props): JSX.Element {
  // An outdated comment has no line in this diff, so it goes after the code
  const comments = allComments.filter((c) => !c.is_stale)
  const outdated = allComments.filter((c) => c.is_stale)

  const commentsByEndLine = new Map<number, ReviewComment[]>()
  for (const comment of comments) {
    const existing = commentsByEndLine.get(comment.end_line) ?? []
    commentsByEndLine.set(comment.end_line, [...existing, comment])
  }

  return (
    <table className={styles.table}>
      <tbody>
        {file.lines.map((line) => (
          <>
            <DiffLine
              key={`line-${line.diffLineNumber}`}
              line={line}
              language={language}
              comments={comments.filter(
                (c) => c.start_line <= line.diffLineNumber && c.end_line >= line.diffLineNumber
              )}
              onStartComment={onStartComment}
              onExtendComment={onExtendComment}
              onHoverLine={onHoverLine}
              isSelecting={isSelecting}
              selectionStart={selectionStart}
              selectionEnd={selectionEnd}
              hoverLine={hoverLine}
              side="right"
              isSearchMatch={matchedLineNumbers?.has(line.diffLineNumber) ?? false}
              isActiveSearchMatch={activeMatchLineNumber === line.diffLineNumber}
            />
            {(commentsByEndLine.get(line.diffLineNumber) ?? []).map((comment) => (
              <tr key={`comment-${comment.id}`}>
                <td colSpan={4}>
                  <CommentThread
                    comment={comment}
                    allowDelete={allowDeleteComment}
                    onDelete={onDeleteComment ? () => onDeleteComment(comment.id) : undefined}
                    onResolve={
                      onResolveComment
                        ? (status) => onResolveComment(comment.id, status)
                        : undefined
                    }
                    focused={focusedCommentId === comment.id}
                  />
                </td>
              </tr>
            ))}
            {showCommentBox &&
              commentBoxEndLine === line.diffLineNumber &&
              onCommentBoxSubmit &&
              onCommentBoxCancel && (
                <tr key="comment-box">
                  <td colSpan={4}>
                    <CommentBox
                      startLine={commentBoxStartLine ?? commentBoxEndLine}
                      endLine={commentBoxEndLine}
                      onSubmit={onCommentBoxSubmit}
                      onCancel={onCommentBoxCancel}
                    />
                  </td>
                </tr>
              )}
          </>
        ))}
        {outdated.map((comment) => (
          <tr key={`outdated-${comment.id}`}>
            <td colSpan={4}>
              <CommentThread
                comment={comment}
                allowDelete={allowDeleteComment}
                onDelete={onDeleteComment ? () => onDeleteComment(comment.id) : undefined}
                onResolve={
                  onResolveComment ? (status) => onResolveComment(comment.id, status) : undefined
                }
                focused={focusedCommentId === comment.id}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
