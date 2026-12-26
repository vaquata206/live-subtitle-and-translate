'use client';

import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import styles from './plan-details.module.css';

type PlanTab = 'features' | 'permissions';
const tabs: ReadonlyArray<{ id: PlanTab; label: string }> = [
  { id: 'features', label: 'Tính năng & hạn mức' },
  { id: 'permissions', label: 'Quyền truy cập' },
];

export function PlanTabs({ features, permissions }: { features: ReactNode; permissions: ReactNode }) {
  const [selected, setSelected] = useState<PlanTab>('features');
  const refs = useRef<Record<PlanTab, HTMLButtonElement | null>>({ features: null, permissions: null });

  function handleKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === 'Home'
        ? 'features'
        : event.key === 'End'
          ? 'permissions'
          : selected === 'features'
            ? 'permissions'
            : 'features';
    setSelected(next);
    refs.current[next]?.focus();
  }

  return (
    <div className={styles.tabCard}>
      <div className={styles.tabs} role="tablist" aria-label="Thông tin gói và quyền">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            ref={(element) => {
              refs.current[id] = element;
            }}
            type="button"
            role="tab"
            id={`plan-tab-${id}`}
            aria-controls={`plan-panel-${id}`}
            aria-selected={selected === id}
            tabIndex={selected === id ? 0 : -1}
            onClick={() => setSelected(id)}
            onKeyDown={handleKey}
          >
            {label}
          </button>
        ))}
      </div>
      {tabs.map(({ id }) => (
        <div
          key={id}
          className={styles.tabPanel}
          role="tabpanel"
          id={`plan-panel-${id}`}
          aria-labelledby={`plan-tab-${id}`}
          hidden={selected !== id}
          tabIndex={0}
        >
          {id === 'features' ? features : permissions}
        </div>
      ))}
    </div>
  );
}
