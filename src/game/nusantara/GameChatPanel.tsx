import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MessageSquare, Minus, Send, Swords, Users } from 'lucide-react';
import type { PlayerRole } from './schoolMap';
import { QUICK_EMOTES, type ChatMessage } from './types';

export interface OnlinePeerItem {
  id: string;
  name: string;
  role: PlayerRole;
  zone: string;
}

interface GameChatPanelProps {
  chatLog: ChatMessage[];
  chatOpen: boolean;
  unreadCount: number;
  isTouch: boolean;
  onlinePeers: OnlinePeerItem[];
  chatInputRef: React.RefObject<HTMLInputElement | null>;
  onToggleOpen: (open: boolean) => void;
  onSendChat: (text: string) => void;
  onSendEmote: (emoji: string) => void;
  onChallengeChess?: (targetId: string) => void;
}

function formatChatTime(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export const GameChatPanel: React.FC<GameChatPanelProps> = ({
  chatLog,
  chatOpen,
  unreadCount,
  isTouch,
  onlinePeers,
  chatInputRef,
  onToggleOpen,
  onSendChat,
  onSendEmote,
  onChallengeChess,
}) => {
  const [chatText, setChatText] = useState('');
  const [tab, setTab] = useState<'chat' | 'peers'>('chat');
  const [filter, setFilter] = useState<'all' | 'user' | 'system'>('all');
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const visibleMessages = useMemo(() => {
    if (filter === 'user') return chatLog.filter((m) => !m.system);
    if (filter === 'system') return chatLog.filter((m) => m.system);
    return chatLog;
  }, [chatLog, filter]);

  useEffect(() => {
    if (chatOpen && tab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [visibleMessages, chatOpen, tab]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = chatText.trim();
    if (trimmed) {
      onSendChat(trimmed);
      setChatText('');
    }
    chatInputRef.current?.blur();
  };

  if (!chatOpen) {
    return (
      <button
        type="button"
        onClick={() => onToggleOpen(true)}
        className="pointer-events-auto fixed z-30 flex items-center gap-2 px-3.5 py-2 rounded-full bg-slate-900/95 hover:bg-slate-800 border border-slate-700/80 text-slate-100 text-xs font-semibold shadow-xl transition-colors cursor-pointer"
        style={
          isTouch
            ? {
                left: 'calc(1rem + env(safe-area-inset-left))',
                bottom: 'calc(10.25rem + env(safe-area-inset-bottom))',
              }
            : { left: '0.875rem', bottom: '0.875rem' }
        }
        aria-label="Buka Live Chat"
      >
        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
        <MessageSquare className="w-3.5 h-3.5 text-sky-400" />
        <span>Live Chat</span>
        {unreadCount > 0 && (
          <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold leading-none">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>
    );
  }

  return (
    <div className="pointer-events-auto fixed bottom-3.5 left-3.5 z-30 w-80 max-sm:w-[min(22rem,calc(100vw-1.5rem))] sm:w-96 bg-slate-900/95 border border-slate-700/85 rounded-xl p-3 shadow-2xl">
      {/* Header & Tabs */}
      <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-800">
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <button
            type="button"
            onClick={() => setTab('chat')}
            className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
              tab === 'chat'
                ? 'bg-sky-600/25 text-sky-300 border border-sky-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Live Chat
          </button>
          <button
            type="button"
            onClick={() => setTab('peers')}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
              tab === 'peers'
                ? 'bg-sky-600/25 text-sky-300 border border-sky-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Users className="w-3 h-3" />
            <span>Teman ({onlinePeers.length + 1})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => onToggleOpen(false)}
          className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
          aria-label="Perkecil Live Chat"
          title="Perkecil Live Chat"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
      </div>

      {tab === 'chat' ? (
        <>
          {/* Filter Pills */}
          <div className="flex items-center gap-1 mb-1.5">
            {(
              [
                { id: 'all', label: 'Semua' },
                { id: 'user', label: 'Obrolan' },
                { id: 'system', label: 'Info Kampus' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
                  filter === f.id
                    ? 'bg-slate-700 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="h-36 overflow-y-auto chat-scroll space-y-1.5 text-xs pr-1">
            {visibleMessages.length === 0 ? (
              <div className="text-slate-500 italic text-[11px] py-4 text-center">
                Belum ada pesan. Sapa teman sekelasmu sekarang!
              </div>
            ) : (
              visibleMessages.map((m) => (
                <div key={m.id} className="leading-snug break-words">
                  {m.timestamp && (
                    <span className="text-[10px] text-slate-500 font-mono mr-1.5">
                      {formatChatTime(m.timestamp)}
                    </span>
                  )}
                  {m.system ? (
                    <span className="text-amber-300/90 italic">{m.text}</span>
                  ) : (
                    <>
                      {m.role === 'guru' && (
                        <span className="text-[9px] px-1 py-0.2 rounded bg-amber-500/20 text-amber-300 font-bold mr-1">
                          GURU
                        </span>
                      )}
                      {m.role === 'osis' && (
                        <span className="text-[9px] px-1 py-0.2 rounded bg-sky-500/20 text-sky-300 font-bold mr-1">
                          OSIS
                        </span>
                      )}
                      <span
                        className={`font-semibold mr-1 ${
                          m.role === 'guru'
                            ? 'text-amber-400'
                            : m.role === 'osis'
                            ? 'text-sky-400'
                            : 'text-slate-100'
                        }`}
                      >
                        {m.sender}
                      </span>
                      {m.zone && (
                        <span className="text-[10px] text-slate-500 mr-1.5">
                          ({m.zone.split(' ')[0]})
                        </span>
                      )}
                      <span className="text-slate-200">{m.text}</span>
                    </>
                  )}
                </div>
              ))
            )}
            <div ref={chatEndRef} />
          </div>

          <div className="mt-2 pt-2 border-t border-slate-800 flex items-center gap-1 overflow-x-auto">
            {QUICK_EMOTES.map((em) => (
              <button
                key={em.key}
                type="button"
                onClick={() => onSendEmote(em.emoji)}
                title={`${em.label} [${em.key}]`}
                className="px-2 py-1 rounded-md bg-slate-800/80 hover:bg-slate-700 text-sm transition-colors cursor-pointer shrink-0"
              >
                {em.emoji}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="mt-2 flex gap-1.5">
            <input
              ref={chatInputRef}
              type="text"
              maxLength={200}
              value={chatText}
              onChange={(e) => setChatText(e.target.value)}
              placeholder="Ketik pesan lalu Enter..."
              className="flex-1 h-9 px-3 rounded-lg bg-slate-950/90 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              aria-label="Kirim pesan"
              className="px-3 h-9 rounded-lg bg-sky-600 hover:bg-sky-500 text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </>
      ) : (
        <div className="h-56 overflow-y-auto chat-scroll space-y-1.5 pr-1">
          {onlinePeers.length === 0 ? (
            <div className="text-xs text-slate-400 text-center py-8">
              Hanya kamu yang sedang berada di lobi kelas ini.
            </div>
          ) : (
            onlinePeers.map((peer) => (
              <div
                key={peer.id}
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-slate-950/70 border border-slate-800"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-100 truncate">{peer.name}</div>
                  <div className="text-[10px] text-slate-400 truncate">📍 {peer.zone}</div>
                </div>
                {onChallengeChess && (
                  <button
                    type="button"
                    onClick={() => onChallengeChess(peer.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold shrink-0 cursor-pointer"
                  >
                    <Swords className="w-3 h-3" />
                    <span>Catur</span>
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
