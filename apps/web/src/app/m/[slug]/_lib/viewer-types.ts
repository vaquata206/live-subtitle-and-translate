export interface SharedContent {
  meeting: { id: string; title: string; status: 'live' | 'ended'; startedAt: string; endedAt: string | null };
  shareStatus?: 'active' | 'paused';
  hostName?: string | null;
  speakers?: Record<string, string>;
  segments: Array<{ id: string; seq?: number; speaker: number | null; startMs: number; text: string }>;
  translations: Array<{ segmentId: string; lang: string; text: string }>;
  summary: { liveText?: string | null; minutes?: { title: string; summary: string } | null } | null;
  grantToken: string;
  grantExpiresAt: string;
}

export type LifecycleEvent = { action: 'paused' | 'resumed'; revision: number; at: number; afterSeq?: number };
export type ViewerAccess = 'checking' | 'available' | 'ended' | 'error';
export type ViewerStreamStatus = 'connecting' | 'live' | 'paused' | 'ended' | 'disconnected' | 'denied';
export type ViewerMode = 'bilingual' | 'original' | 'translation';
