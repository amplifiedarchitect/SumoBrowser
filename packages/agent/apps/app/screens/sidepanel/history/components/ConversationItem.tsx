import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { MessageSquare, Trash2 } from 'lucide-react'
import { type FC, useState } from 'react'
import { Link } from 'react-router'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { openThreadTab } from '@/lib/sumo/running-conversations'
import type { HistoryConversation } from './types'

dayjs.extend(relativeTime)

export interface ConversationItemProps {
  conversation: HistoryConversation
  onDelete?: (id: string) => void
  isActive: boolean
  /** Sumo: its turn is running now (a blue dot). */
  isRunning?: boolean
  /** Sumo: the tabs its panels are in; opening it brings the first up. */
  tabIds?: number[]
}

export const ConversationItem: FC<ConversationItemProps> = ({
  conversation,
  onDelete,
  isActive,
  isRunning = false,
  tabIds = [],
}) => {
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const label = conversation.title || conversation.lastUserMessage
  const relativeTimeAgo = dayjs(conversation.lastMessagedAt).fromNow()

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setShowDeleteDialog(true)
  }

  const handleConfirmDelete = () => {
    onDelete?.(conversation.id)
    setShowDeleteDialog(false)
  }

  return (
    <>
      <Link
        to={`/?conversationId=${conversation.id}`}
        // Sumo: a running thread also brings up the tab it works in,
        // with its panel attached to the live turn.
        onClick={() => {
          if (isRunning && tabIds.length > 0) void openThreadTab(tabIds)
        }}
        className={`group flex w-full items-start gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-muted/50 ${
          isActive ? 'bg-muted/70' : ''
        }`}
      >
        <div
          className={`mt-0.5 shrink-0 ${isActive ? 'text-primary' : 'text-muted-foreground'}`}
        >
          <MessageSquare className="h-4 w-4" />
        </div>
        {isRunning && (
          <span
            role="img"
            aria-label="Running now"
            title="Running now"
            className="mt-1.5 h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--accent-blue)]"
          />
        )}
        <div className="min-w-0 flex-1 overflow-hidden">
          <p className="truncate font-medium text-foreground text-sm">
            {label}
          </p>
          <p className="text-muted-foreground text-xs">{relativeTimeAgo}</p>
        </div>
        {onDelete && (
          <button
            type="button"
            onClick={handleDeleteClick}
            className="shrink-0 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
            title="Delete conversation"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </Link>

      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete conversation?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. This will permanently delete your
              conversation and all its messages.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
