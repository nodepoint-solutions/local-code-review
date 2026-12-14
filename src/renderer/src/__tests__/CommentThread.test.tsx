import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CommentThread from '../components/CommentThread'
import type { ReviewComment } from '../../../shared/types'

const base: ReviewComment = {
  id: 'RVW-001',
  file: 'src/foo.ts',
  start_line: 3,
  end_line: 3,
  side: 'right',
  body: 'This needs a null check',
  is_stale: false,
  context: [],
  status: 'open',
  resolution: null,
  created_at: '2026-04-08T10:00:00Z',
}

describe('CommentThread', () => {
  it('renders the comment body', () => {
    render(<CommentThread comment={base} />)
    expect(screen.getByText('This needs a null check')).toBeInTheDocument()
  })

  it('shows stale indicator for stale comments', () => {
    render(<CommentThread comment={{ ...base, is_stale: true }} />)
    expect(screen.getByText(/outdated/i)).toBeInTheDocument()
  })

  it('shows no badge for open comments', () => {
    render(<CommentThread comment={base} />)
    expect(screen.queryByText(/resolved/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/won't fix/i)).not.toBeInTheDocument()
  })

  it('shows Resolved badge for resolved comments', () => {
    render(<CommentThread comment={{ ...base, status: 'resolved' }} />)
    expect(screen.getByText('Resolved')).toBeInTheDocument()
  })

  it("shows Won't fix badge for wont_fix comments", () => {
    render(<CommentThread comment={{ ...base, status: 'wont_fix' }} />)
    expect(screen.getByText("Won't fix")).toBeInTheDocument()
  })

  it('shows no resolution panel when resolution is null', () => {
    render(<CommentThread comment={{ ...base, status: 'resolved', resolution: null }} />)
    expect(screen.queryByText(/claude code/i)).not.toBeInTheDocument()
  })

  it('shows resolution panel with agent comment when resolution is present', () => {
    render(
      <CommentThread
        comment={{
          ...base,
          status: 'resolved',
          resolution: {
            comment: 'Added null guard on line 3.',
            resolved_by: 'Claude Code',
            resolved_at: '2026-04-08T12:00:00Z',
          },
        }}
      />
    )
    expect(screen.getByText('Added null guard on line 3.')).toBeInTheDocument()
    expect(screen.getByText('Claude Code')).toBeInTheDocument()
  })

  it('does not show delete button by default', () => {
    render(<CommentThread comment={base} />)
    expect(screen.queryByRole('button', { name: /delete comment/i })).not.toBeInTheDocument()
  })

  it('shows delete button when allowDelete is true', () => {
    render(<CommentThread comment={base} allowDelete onDelete={() => {}} />)
    expect(screen.getByRole('button', { name: /delete comment/i })).toBeInTheDocument()
  })

  it('calls onDelete when delete button clicked', async () => {
    const onDelete = vi.fn()
    render(<CommentThread comment={base} allowDelete onDelete={onDelete} />)
    await userEvent.click(screen.getByRole('button', { name: /delete comment/i }))
    expect(onDelete).toHaveBeenCalledOnce()
  })

  it('applies focused class when focused prop is true', () => {
    const { container } = render(<CommentThread comment={base} focused />)
    expect((container.firstChild as HTMLElement)?.className).toContain('focused')
  })
})

describe('CommentThread reviewer resolution', () => {
  it("offers Resolve and Won't fix for an open comment when a handler is given", async () => {
    const onResolve = vi.fn()
    render(<CommentThread comment={base} onResolve={onResolve} />)
    await userEvent.click(screen.getByRole('button', { name: 'Resolve' }))
    expect(onResolve).toHaveBeenCalledWith('resolved')
    await userEvent.click(screen.getByRole('button', { name: "Won't fix" }))
    expect(onResolve).toHaveBeenCalledWith('wont_fix')
  })

  it('offers no actions without a handler', () => {
    render(<CommentThread comment={base} />)
    expect(screen.queryByRole('button', { name: 'Resolve' })).not.toBeInTheDocument()
  })

  it('offers no actions once the comment is resolved', () => {
    render(<CommentThread comment={{ ...base, status: 'resolved' }} onResolve={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Resolve' })).not.toBeInTheDocument()
  })

  it('lets the reviewer settle an open comment whose code has changed', () => {
    render(<CommentThread comment={{ ...base, is_stale: true }} onResolve={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Resolve' })).toBeInTheDocument()
  })

  it('prefixes the line reference with the file path when asked', () => {
    render(<CommentThread comment={base} showFile />)
    expect(screen.getByText('src/foo.ts · Line 3')).toBeInTheDocument()
  })
})
