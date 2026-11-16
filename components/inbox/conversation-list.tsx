"use client";

/**
 * The inbox's conversation list: newest activity first, a type icon for
 * media previews, and quiet markers for held AI drafts and running flows.
 * Unread threads are bold with a dot; unanswered ones say how long the
 * contact has been waiting, tinted as Instagram's 24h window runs out.
 */

import type { ComponentType } from "react";
import type { InboxConversationItem } from "@/lib/inbox/types";
import { formatTime, MEDIA_PREVIEW_KINDS, previewText } from "@/lib/inbox/display";
import { waitStatus, type WaitStatus } from "@/lib/inbox/reply-state";
import {
  BanIcon,
  CardIcon,
  FileIcon,
  FlowIcon,
  LinkIcon,
  MicIcon,
  PhotoIcon,
  ReelIcon,
  StickerIcon,
  StoryIcon,
  TapIcon,
  TimerIcon,
  VideoIcon,
} from "@/components/inbox/icons";

type IconComponent = ComponentType<{ size?: number; className?: string }>;

const KIND_ICONS: Record<string, IconComponent> = {
  image: PhotoIcon,
  video: VideoIcon,
  audio: MicIcon,
  file: FileIcon,
  card: CardIcon,
  share: LinkIcon,
  reel: ReelIcon,
  post: PhotoIcon,
  story_reply: StoryIcon,
  story_mention: StoryIcon,
  sticker: StickerIcon,
  ephemeral: TimerIcon,
  deleted: BanIcon,
  postback: TapIcon,
};

const WAIT_TONE: Record<WaitStatus["urgency"], string> = {
  normal: "bg-fill text-muted",
  closing: "bg-warning/15 text-warning",
  closed: "bg-error/10 text-error",
};

function waitLabel(status: WaitStatus): { text: string; title: string } {
  if (status.urgency === "closed") {
    return {
      text: `Waiting ${status.waited} · window closed`,
      title: `Waiting ${status.waited}. Instagram's 24h reply window has closed.`,
    };
  }
  if (status.urgency === "closing") {
    return {
      text: `Waiting ${status.waited} · ${status.left} left`,
      title: `Waiting ${status.waited}. Instagram's 24h reply window closes in ${status.left}.`,
    };
  }
  return {
    text: `Waiting ${status.waited}`,
    title: `Waiting ${status.waited} for a reply. ${status.left} left in Instagram's 24h window.`,
  };
}

/** Stable selection key: the participant, so a list refresh never loses it. */
export function conversationKey(c: InboxConversationItem): string {
  return c.contact.id || c.id;
}

interface ConversationListProps {
  conversations: InboxConversationItem[];
  activeKey: string | null;
  heldDraftKeys: Set<string>;
  /** Wait times are measured against this (refreshed by the page). */
  now: Date;
  onOpen: (key: string) => void;
}

export default function ConversationList({
  conversations,
  activeKey,
  heldDraftKeys,
  now,
  onOpen,
}: ConversationListProps) {
  return (
    <ul className="py-1">
      {conversations.map((c) => {
        const key = conversationKey(c);
        const isActive = key === activeKey;
        const last = c.lastMessage;
        const kind = last?.deleted ? "deleted" : last?.kind;
        const Icon = kind && MEDIA_PREVIEW_KINDS.has(kind) ? KIND_ICONS[kind] : null;
        const preview = last
          ? last.deleted
            ? "Message deleted"
            : previewText(last.text)
          : "";
        const unread = Boolean(c.unread);
        const status = c.unanswered ? waitStatus(c.unanswered, now) : null;
        const wait = status ? waitLabel(status) : null;
        return (
          <li key={key} className="px-1.5">
            <button
              type="button"
              onClick={() => onOpen(key)}
              aria-current={isActive ? "true" : undefined}
              className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors duration-100 active:bg-fill-strong ${
                isActive ? "bg-fill-strong" : "hover:bg-fill"
              }`}
            >
              <span
                aria-hidden="true"
                className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-fill-strong text-headline font-semibold text-muted"
              >
                {(c.contact.username ?? "?").charAt(0).toUpperCase()}
                {heldDraftKeys.has(c.contact.id) && (
                  <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-surface bg-warning" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <span
                      className={`truncate text-sm text-foreground ${unread ? "font-bold" : "font-medium"}`}
                    >
                      {c.contact.username ? `@${c.contact.username}` : "Unknown user"}
                    </span>
                    {unread && <span className="sr-only">Unread</span>}
                    {heldDraftKeys.has(c.contact.id) && (
                      <span className="sr-only">AI draft waiting for review</span>
                    )}
                    {c.hasActiveFlow && (
                      <span className="shrink-0 self-center text-faint" title="Flow running">
                        <FlowIcon size={12} />
                        <span className="sr-only">Flow running</span>
                      </span>
                    )}
                  </span>
                  <span
                    className={`shrink-0 text-caption tabular-nums ${
                      unread ? "font-semibold text-accent" : "text-faint"
                    }`}
                  >
                    {formatTime(c.updatedTime)}
                  </span>
                </span>
                {last && (
                  <span
                    className={`mt-0.5 flex min-w-0 items-center gap-1 text-footnote ${
                      unread ? "font-medium text-foreground" : "text-muted"
                    }`}
                  >
                    {last.fromMe && <span className="shrink-0">You:</span>}
                    {Icon && <Icon size={12} className="shrink-0 text-faint" />}
                    <span className={`min-w-0 flex-1 truncate ${last.deleted ? "italic" : ""}`}>{preview}</span>
                    {unread && (
                      <span aria-hidden="true" className="ml-1 h-2.5 w-2.5 shrink-0 rounded-full bg-accent" />
                    )}
                  </span>
                )}
                {status && wait && (
                  <span
                    title={wait.title}
                    className={`mt-1 block w-fit max-w-full truncate rounded-full px-2 py-px text-caption font-medium tabular-nums ${WAIT_TONE[status.urgency]}`}
                  >
                    {wait.text}
                  </span>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
