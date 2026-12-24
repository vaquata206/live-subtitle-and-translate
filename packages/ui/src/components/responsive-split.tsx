'use client';

import { GripVertical } from 'lucide-react';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { useSyncExternalStore, type ReactNode } from 'react';

const query = '(min-width: 64rem)';

function subscribe(onChange: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

function isWide() {
  return window.matchMedia(query).matches;
}

/** Provides keyboard- and pointer-resizable columns, stacking content on narrow screens. */
export function ResponsiveSplit({
  primary,
  secondary,
  handleLabel,
}: {
  primary: ReactNode;
  secondary: ReactNode;
  handleLabel: string;
}) {
  const wide = useSyncExternalStore(subscribe, isWide, () => false);
  if (!wide)
    return (
      <div className="flex min-w-0 flex-col gap-5">
        {primary}
        {secondary}
      </div>
    );

  return (
    <Group orientation="horizontal" className="w-full">
      <Panel defaultSize="65%" minSize="35%" className="min-w-0">
        {primary}
      </Panel>
      <Separator
        aria-label={handleLabel}
        className="flex w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <GripVertical aria-hidden="true" className="size-4" />
      </Separator>
      <Panel defaultSize="35%" minSize="25%" className="min-w-0">
        {secondary}
      </Panel>
    </Group>
  );
}
