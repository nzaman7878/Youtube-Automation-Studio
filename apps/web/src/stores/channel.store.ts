import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { DashboardChannelCard } from '@yt-studio/shared';

export const DEFAULT_STUDIO_CHANNELS: readonly DashboardChannelCard[] = [
  {
    id: 'ch-demo-1',
    youtubeChannelId: 'UCdemoMainChannel01',
    title: 'Creator Lab Main',
    subscriberCount: 142000,
    viewCount: 11900000,
    videoCount: 164,
    syncStatus: 'IDLE',
    isDefault: true,
    isActive: true,
  },
  {
    id: 'ch-demo-2',
    youtubeChannelId: 'UCdemoShortsChan02',
    title: 'Creator Lab Shorts',
    subscriberCount: 42200,
    viewCount: 2920400,
    videoCount: 89,
    syncStatus: 'IDLE',
    isDefault: false,
    isActive: true,
  },
];

interface ChannelStoreState {
  channels: DashboardChannelCard[];
  selectedChannelId: string;
  setChannels: (channels: readonly DashboardChannelCard[]) => void;
  selectChannel: (channelId: string) => void;
  addConnectedChannel: (
    channel: DashboardChannelCard,
    options?: { select?: boolean; setAsDefault?: boolean },
  ) => void;
  markDefaultChannel: (channelId: string) => void;
  resetChannels: () => void;
}

export const useChannelStore = create<ChannelStoreState>()(
  persist(
    (set) => ({
      channels: [...DEFAULT_STUDIO_CHANNELS],
      selectedChannelId: 'ALL',
      setChannels: (channels) =>
        set((state) => {
          const validIds = new Set(channels.map((c) => c.id));
          const selectedChannelId =
            state.selectedChannelId === 'ALL' || validIds.has(state.selectedChannelId)
              ? state.selectedChannelId
              : 'ALL';
          return { channels: [...channels], selectedChannelId };
        }),
      selectChannel: (channelId) => set({ selectedChannelId: channelId }),
      addConnectedChannel: (channel, options) =>
        set((state) => {
          const filtered = state.channels.filter((c) => c.id !== channel.id);
          const nextList = [...filtered, channel].map((c) =>
            options?.setAsDefault ? { ...c, isDefault: c.id === channel.id } : c,
          );
          return {
            channels: nextList,
            selectedChannelId:
              options?.select !== false ? channel.id : state.selectedChannelId,
          };
        }),
      markDefaultChannel: (channelId) =>
        set((state) => ({
          channels: state.channels.map((c) => ({
            ...c,
            isDefault: c.id === channelId,
          })),
        })),
      resetChannels: () =>
        set({
          channels: [...DEFAULT_STUDIO_CHANNELS],
          selectedChannelId: 'ALL',
        }),
    }),
    {
      name: 'yt-studio-channel-selection',
    },
  ),
);
