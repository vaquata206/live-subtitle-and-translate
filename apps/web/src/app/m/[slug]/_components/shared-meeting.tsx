'use client';

import { useEffect, useState } from 'react';
import { isMeetingEnded } from '../_lib/viewer-api-client';
import type { SharedContent, ViewerAccess } from '../_lib/viewer-types';
import { ViewerAccessStatus, ViewerPinEntry } from './viewer-access';
import { ViewerSession } from './viewer-session';

/** Coordinates public access and mounts a separate session only after PIN authorization. */
export function SharedMeeting({ slug }: { slug: string }) {
  const [access, setAccess] = useState<ViewerAccess>('checking');
  const [statusAttempt, setStatusAttempt] = useState(0);
  const [content, setContent] = useState<SharedContent | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        setAccess('checking');
        const ended = await isMeetingEnded(slug, controller.signal);
        if (!controller.signal.aborted) setAccess(ended ? 'ended' : 'available');
      } catch {
        if (!controller.signal.aborted) setAccess('error');
      }
    })();
    return () => controller.abort();
  }, [slug, statusAttempt]);

  if (access !== 'available') {
    return <ViewerAccessStatus access={access} onRetry={() => setStatusAttempt((attempt) => attempt + 1)} />;
  }
  if (!content) {
    return <ViewerPinEntry slug={slug} onOpen={setContent} onEnded={() => setAccess('ended')} />;
  }
  return <ViewerSession initialContent={content} />;
}
