'use client';

import { useState } from 'react';
import { openSharedMeeting } from '../_lib/viewer-api-client';
import type { SharedContent } from '../_lib/viewer-types';

/** Submits a PIN and reports either authorized content or a meeting that ended during entry. */
export function useViewerPin(slug: string, onOpen: (content: SharedContent) => void, onEnded: () => void) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const result = await openSharedMeeting(slug, pin);
      if (result.kind === 'ended') onEnded();
      else onOpen(result.content);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể tải cuộc họp.');
    } finally {
      setBusy(false);
    }
  }

  return { pin, setPin, error, busy, submit };
}
