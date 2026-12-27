"use client";

import { useRef, useState } from "react";
import type { ChatSummary, EngineModels } from "@/lib/types";
import { ChartIcon, ChatIcon, ColumnsIcon, CubeIcon, DownloadIcon, PencilIcon, PlugIcon, PlusIcon, TransferIcon, TrashIcon } from "./icons";
import { ArchiveIcon, ChartIcon, ChatIcon, ColumnsIcon, CubeIcon, DownloadIcon, PencilIcon, PlugIcon, PlusIcon, TrashIcon } from "./icons";
import { ChartIcon, ChatIcon, ColumnsIcon, CubeIcon, DownloadIcon, PencilIcon, PinIcon, PlugIcon, PlusIcon, TrashIcon } from "./icons";
import { EngineStatus } from "./EngineStatus";
import type { useOllamaStatus } from "./OllamaStatus";
import { NotifyToggle } from "./NotifyToggle";
import { ThemeToggle } from "./ThemeToggle";
import { SearchBox, SearchResults, useChatSearch } from "./ChatSearch";

const DAY = 86_400_000;

function groupChats(chats: ChatSummary[]) {
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const groups: { label: string; chats: ChatSummary[] }[] = [
    { label: "Pinned", chats: [] },
    { label: "Today", chats: [] },
    { label: "Yesterday", chats: [] },
    { label: "Previous 7 days", chats: [] },
    { label: "Older", chats: [] },
  ];
  for (const chat of chats) {
    const age = startOfToday - chat.updated_at;
    groups[chat.pinned ? 0 : age < 0 ? 1 : age < DAY ? 2 : age < 7 * DAY ? 3 : 4].chats.push(chat);
  }
  return groups.filter((g) => g.chats.length > 0);
}

function ChatItem({
  chat,
  active,
  onSelect,
  onDelete,
  onRename,
  onPin,
}: {
  chat: ChatSummary;
  active: boolean;
  onSelect: () => void;
  onDelete: () => void;
  onRename: (title: string) => void;
  onPin: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);

  function commit(value: string) {
    setEditing(false);
    const title = value.trim();
    if (!cancelled.current && title && title !== chat.title) onRename(title);
  }

  if (editing) {
    return (
      <input
        autoFocus
        defaultValue={chat.title}
        maxLength={120}
        aria-label="Chat title"
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => commit(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            cancelled.current = true;
            e.currentTarget.blur();
          }
        }}
        className="w-full rounded-lg border border-accent bg-surface-2 px-3 py-2 text-sm outline-none"
      />
    );
  }

  if (confirming) {
    return (
      <div
        role="group"
        aria-label={`Delete chat "${chat.title}"?`}
        onKeyDown={(e) => e.key === "Escape" && setConfirming(false)}
        className="flex items-center gap-1 rounded-lg bg-surface-2 px-2 py-1.5 text-sm"
      >
        <span className="min-w-0 flex-1 truncate text-muted">Delete this chat?</span>
        <button
          onClick={onDelete}
          className="rounded-md bg-danger px-2 py-0.5 text-xs font-medium text-black hover:opacity-90"
        >
          Delete
        </button>
        {/* Focus lands on the safe choice */}
        <button
          autoFocus
          onClick={() => setConfirming(false)}
          className="rounded-md px-2 py-0.5 text-xs text-muted hover:text-fg"
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div
      className={`group flex items-center rounded-lg transition-colors ${
        active ? "bg-accent-soft" : "hover:bg-surface-2"
      }`}
    >
      <button
        onClick={onSelect}
        onDoubleClick={() => {
          cancelled.current = false;
          setEditing(true);
        }}
        aria-current={active ? "page" : undefined}
        title={chat.title}
        className={`min-w-0 flex-1 truncate rounded-lg px-3 py-2 text-left text-sm ${active ? "font-medium" : ""}`}
      >
        {chat.title}
      </button>
      <button
        onClick={onPin}
        data-pin={chat.id}
        aria-pressed={chat.pinned}
        aria-label={`Pin chat "${chat.title}"`}
        title={chat.pinned ? "Unpin chat" : "Pin chat"}
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-opacity hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 ${
          chat.pinned ? "text-fg" : "text-muted opacity-0"
        }`}
      >
        <PinIcon width={15} height={15} />
      </button>
      <button
        onClick={() => {
          cancelled.current = false;
          setEditing(true);
        }}
        aria-label={`Rename chat "${chat.title}"`}
        title="Rename chat"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted opacity-0 transition-opacity hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
      >
        <PencilIcon width={15} height={15} />
      </button>
      <button
        onClick={() => setConfirming(true)}
        aria-label={`Delete chat "${chat.title}"`}
        title="Delete chat"
        className="mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted opacity-0 transition-opacity hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
      >
        <TrashIcon width={15} height={15} />
      </button>
    </div>
  );
}

export function Sidebar({
  ollama,
  engines,
  enginesLoaded,
  chats,
  chatsError,
  activeId,
  onNewChat,
  onSelect,
  onDelete,
  onRename,
  onPin,
  onOpenModels,
  onOpenEngines,
  onOpenFiles,
  onOpenBackup,
  onOpenResult,
  onOpenDiscover,
  onOpenCompare,
  onOpenDashboard,
}: {
  ollama: ReturnType<typeof useOllamaStatus>;
  engines: EngineModels[];
  enginesLoaded: boolean;
  chats: ChatSummary[];
  chatsError: string | null;
  activeId: number | null;
  onNewChat: () => void;
  onSelect: (id: number) => void;
  onDelete: (id: number) => void;
  onRename: (id: number, title: string) => void;
  onPin: (id: number, pinned: boolean) => Promise<void>;
  onOpenModels: () => void;
  onOpenEngines: () => void;
  onOpenFiles: () => void;
  onOpenBackup: () => void;
  onOpenResult: (chatId: number, messageId: number | null) => void;
  onOpenDiscover: () => void;
  onOpenCompare: () => void;
  onOpenDashboard: () => void;
}) {
  const search = useChatSearch();
  const list = useRef<HTMLElement>(null);
  // The chat moves to another group of the list, which takes the keyboard's focus away: give it back.
  const pin = async (chat: ChatSummary) => {
    await onPin(chat.id, !chat.pinned);
    setTimeout(() => {
      if (document.activeElement === document.body) list.current?.querySelector<HTMLElement>(`[data-pin="${chat.id}"]`)?.focus({ preventScroll: true });
    }, 0);
  };
  return (
    <div className="flex h-full w-72 flex-col gap-3 border-r border-border bg-panel p-3">
      <div className="flex items-center gap-2 px-1 pt-1">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon.png" alt="" width={32} height={32} className="h-8 w-8" />
        <span className="text-[15px] font-semibold tracking-tight">Loam</span>
      </div>

      <button
        onClick={onNewChat}
        className="flex items-center gap-2 rounded-xl border border-border surface-glossy px-3 py-2.5 text-sm font-medium transition-colors hover:border-accent"
      >
        <PlusIcon width={16} height={16} />
        New chat
      </button>

      <SearchBox query={search.query} onChange={search.setQuery} />

      <nav ref={list} aria-label="Saved chats" className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        {search.active ? (
          <SearchResults hits={search.hits} onOpen={onOpenResult} />
        ) : chatsError && chats.length === 0 ? (
          <div role="alert" className="px-3 py-6 text-sm">
            <p className="font-medium text-danger">Your chats can&apos;t be opened.</p>
            <p className="mt-1 break-words text-xs text-muted">{chatsError}</p>
          </div>
        ) : chats.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-muted">
            <ChatIcon width={22} height={22} />
            <p>No saved chats.</p>
            <p className="text-xs">Your conversations will show up here.</p>
          </div>
        ) : (
          groupChats(chats).map((group) => (
            <section key={group.label} className="mb-3">
              <h2 className="px-2 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-muted">{group.label}</h2>
              <div className="flex flex-col gap-0.5">
                {group.chats.map((chat) => (
                  <ChatItem
                    key={chat.id}
                    chat={chat}
                    active={chat.id === activeId}
                    onSelect={() => onSelect(chat.id)}
                    onDelete={() => onDelete(chat.id)}
                    onRename={(title) => onRename(chat.id, title)}
                    onPin={() => void pin(chat)}
                  />
                ))}
              </div>
            </section>
          ))
        )}
      </nav>

      <button
        onClick={onOpenDiscover}
        className="-mb-2 flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg"
      >
        <DownloadIcon width={16} height={16} />
        Discover models
      </button>
      <button
        onClick={onOpenCompare}
        className="-mb-2 flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg"
      >
        <ColumnsIcon width={16} height={16} />
        Compare models
      </button>
      <button
        onClick={onOpenDashboard}
        className="-mb-2 flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg"
      >
        <ChartIcon width={16} height={16} />
        Usage & benchmark
      </button>
      <button
        onClick={onOpenModels}
        className="-mb-2 flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg"
      >
        <CubeIcon width={16} height={16} />
        Models & memory
      </button>
      <button
        onClick={onOpenEngines}
        className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg"
      >
        <PlugIcon width={16} height={16} />
        Engines
      </button>
      <EngineStatus engines={engines} loaded={enginesLoaded} ollama={ollama} onOpenEngines={onOpenEngines} />
      <div className="flex items-stretch gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <ThemeToggle />
        </div>
        <button
          onClick={onOpenFiles}
          aria-label="Import and export chats"
          title="Import and export chats"
          className="flex w-9 shrink-0 items-center justify-center rounded-lg border border-border surface-glossy text-muted transition-colors hover:text-fg"
        >
          <TransferIcon width={16} height={16} />
          onClick={onOpenBackup}
          aria-label="Back up and restore"
          title="Back up and restore"
          className="flex w-9 shrink-0 items-center justify-center rounded-lg border border-border surface-glossy text-muted transition-colors hover:text-fg"
        >
          <ArchiveIcon width={16} height={16} />
        </button>
        <NotifyToggle />
      </div>
    </div>
  );
}
