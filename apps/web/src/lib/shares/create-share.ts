import { randomBytes, randomInt } from 'node:crypto';
import { eq, schema, type Database } from '@lst/db';
import { hashSharePin, verifySharePin } from './pin';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export class ShareConflict extends Error {
  constructor(readonly code: 'meeting_ended' | 'share_conflict' | 'invalid_pin' | 'legacy_pin_required') {
    super(code);
  }
}

/**
 * The caller must lock the owner, then the live meeting in its transaction.
 * Both creation endpoints use this path so retries never rotate a PIN or revive a revoked share.
 */
export async function getOrCreateShare(
  tx: Transaction,
  meetingId: string,
  legacyPin?: string,
  options: { expiresAt?: Date | null; allowDownload?: boolean } = {},
) {
  const [existing] = await tx
    .select({
      slug: schema.meetingShares.slug,
      pinHash: schema.meetingShares.pinHash,
      pinPlain: schema.meetingShares.pinPlain,
      enabled: schema.meetingShares.enabled,
      expiresAt: schema.meetingShares.expiresAt,
    })
    .from(schema.meetingShares)
    .where(eq(schema.meetingShares.meetingId, meetingId))
    .for('update')
    .limit(1);
  if (existing) {
    if (!existing.enabled || !existing.pinHash || (existing.expiresAt && existing.expiresAt <= new Date())) {
      throw new ShareConflict('share_conflict');
    }
    // A supplied recovery PIN is always checked, even if an earlier retry already restored it.
    if (legacyPin && !(await verifySharePin(legacyPin, existing.pinHash))) throw new ShareConflict('invalid_pin');
    const pin = existing.pinPlain ?? legacyPin;
    if (!pin) throw new ShareConflict('legacy_pin_required');
    if (!(await verifySharePin(pin, existing.pinHash))) throw new ShareConflict('share_conflict');
    if (!existing.pinPlain) {
      await tx.update(schema.meetingShares).set({ pinPlain: pin }).where(eq(schema.meetingShares.meetingId, meetingId));
    }
    return { meetingId, slug: existing.slug, pin };
  }

  // Recovery input must not turn into a client-selected PIN for a new share.
  if (legacyPin || (options.expiresAt && options.expiresAt <= new Date())) throw new ShareConflict('share_conflict');
  const pin = String(randomInt(1_000_000)).padStart(6, '0');
  const [share] = await tx
    .insert(schema.meetingShares)
    .values({
      meetingId,
      slug: randomBytes(18).toString('base64url'),
      pinHash: await hashSharePin(pin),
      pinPlain: pin,
      enabled: true,
      allowTranscriptAfter: false,
      expiresAt: options.expiresAt ?? null,
      allowDownload: options.allowDownload ?? false,
    })
    .returning({ slug: schema.meetingShares.slug });
  if (!share) throw new Error('share_creation_failed');
  return { meetingId, slug: share.slug, pin };
}
