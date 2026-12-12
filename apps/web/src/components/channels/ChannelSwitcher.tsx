import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, PlusCircle, Radio, Star, Tv } from 'lucide-react';
import { useChannelStore } from '../../stores/channel.store';

export interface ChannelSwitcherProps {
  onChannelSelect?: (channelId: string) => void;
}

export const ChannelSwitcher: React.FC<ChannelSwitcherProps> = ({
  onChannelSelect,
}) => {
  const { channels, selectedChannelId, selectChannel } = useChannelStore();
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const activeChannel =
    selectedChannelId === 'ALL'
      ? null
      : channels.find((c) => c.id === selectedChannelId) ?? null;

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const handleSelect = (channelId: string) => {
    selectChannel(channelId);
    onChannelSelect?.(channelId);
    setIsOpen(false);
  };

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label="Global Channel Switcher"
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        className="flex items-center space-x-2 px-3 py-1.5 min-h-[36px] rounded-lg bg-studio-surface-1 border border-studio-border-subtle hover:border-studio-border-medium text-xs font-medium text-studio-text-primary transition-colors max-w-[200px]"
      >
        <Tv className="w-3.5 h-3.5 text-studio-accent-cyan shrink-0" aria-hidden="true" />
        <span className="truncate">
          {activeChannel ? activeChannel.title : `All Channels (${channels.length})`}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`w-3.5 h-3.5 text-studio-text-muted shrink-0 transition-transform ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="listbox"
          aria-label="Workspace Channels"
          className="absolute right-0 mt-2 w-72 rounded-xl bg-studio-surface-1 border border-studio-border-medium shadow-elevation-3 p-2 z-50 space-y-1 motion-enter"
        >
          <button
            type="button"
            role="option"
            aria-selected={selectedChannelId === 'ALL'}
            onClick={() => handleSelect('ALL')}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-left text-xs transition-colors ${
              selectedChannelId === 'ALL'
                ? 'bg-studio-accent-cyan/10 text-studio-accent-cyan'
                : 'text-studio-text-secondary hover:bg-studio-surface-2 hover:text-studio-text-primary'
            }`}
          >
            <div className="flex items-center space-x-2">
              <Radio className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="font-semibold">All Channels ({channels.length})</span>
            </div>
            {selectedChannelId === 'ALL' && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
          </button>

          <div className="border-t border-studio-border-subtle my-1" />

          {channels.map((ch) => {
            const isSelected = selectedChannelId === ch.id;
            return (
              <button
                key={ch.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => handleSelect(ch.id)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-left text-xs transition-colors ${
                  isSelected
                    ? 'bg-studio-accent-red/10 text-studio-text-primary border border-studio-border-accent'
                    : 'text-studio-text-secondary hover:bg-studio-surface-2 hover:text-studio-text-primary'
                }`}
              >
                <div className="min-w-0 pr-2">
                  <div className="flex items-center space-x-1.5 font-semibold text-studio-text-primary truncate">
                    <span className="truncate">{ch.title}</span>
                    {ch.isDefault && (
                      <Star
                        className="w-3 h-3 text-studio-accent-amber fill-studio-accent-amber shrink-0"
                        aria-label="Default channel"
                      />
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-studio-text-muted">
                    {ch.subscriberCount.toLocaleString('en-US')} subs · {ch.videoCount} videos
                  </div>
                </div>
                {isSelected && <Check className="w-3.5 h-3.5 text-studio-accent-red shrink-0" aria-hidden="true" />}
              </button>
            );
          })}

          <div className="border-t border-studio-border-subtle pt-1 mt-1">
            <Link
              to="/channels/onboarding"
              onClick={() => setIsOpen(false)}
              className="w-full flex items-center space-x-2 px-3 py-2 rounded-lg text-xs font-semibold text-studio-accent-cyan hover:bg-studio-accent-cyan/10 transition-colors"
            >
              <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Connect New Channel</span>
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};
