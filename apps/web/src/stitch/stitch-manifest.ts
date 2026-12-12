export interface StitchScreenImportRecord {
  id: string;
  projectId: string;
  designSystemId: string;
  title: string;
  deviceType: 'DESKTOP' | 'MOBILE' | 'TABLET';
  sourceHtmlPath: string;
  importedComponents: readonly string[];
}

export const STUDIO_OBSIDIAN_TOKENS = {
  colors: {
    base: '#07090E',
    surface1: '#0D111A',
    surface2: '#131824',
    accentRed: '#FF2A36',
    accentCyan: '#00F2FE',
    accentAmber: '#FFB800',
    accentEmerald: '#00E599',
    accentPurple: '#A855F7',
    textPrimary: '#F8FAFC',
    textSecondary: '#94A3B8',
    textMuted: '#64748B',
  },
  fonts: {
    sans: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    mono: '"JetBrains Mono", "Fira Code", monospace',
  },
  motion: {
    snappy: 'cubic-bezier(0.16, 1, 0.3, 1)',
    drawer: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  },
} as const;

export const STITCH_IMPORTED_SCREENS: readonly StitchScreenImportRecord[] = [
  {
    id: '5c4c0209fff548c5b301ce879237875d',
    projectId: '17462997026973519976',
    designSystemId: 'assets/45dd8980de514ddea37250f9b809cd6b',
    title: 'YT Automation Studio — Command Center',
    deviceType: 'DESKTOP',
    sourceHtmlPath: 'apps/web/src/stitch/command-center.screen.html',
    importedComponents: [
      'StudioButton',
      'StudioBadge',
      'StudioCard',
      'StudioStatCard',
      'QuotaMeterWidget',
      'TelemetryLogPanel',
      'StudioDataTable',
      'StudioPageHeader',
      'StudioInput',
      'StudioSelect',
    ],
  },
];
