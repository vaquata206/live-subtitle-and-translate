import { permissionCatalog, type PermissionKey } from '@lst/db/permissions';
import { FEATURES, FEATURE_KEYS, UNLIMITED, type Entitlements } from '@lst/entitlements';
import { Badge } from '@lst/ui/components/badge';
import { Button } from '@lst/ui/components/button';
import { Card, CardContent, CardHeader } from '@lst/ui/components/card';
import { ArrowUpRight, Check, CircleCheck, CircleMinus } from 'lucide-react';
import Link from 'next/link';
import { PlanTabs } from './plan-tabs';
import styles from './plan-details.module.css';

const permissionNames: Record<string, string> = {
  'dashboard.usage.read': 'Xem mức sử dụng',
  'meetings.list': 'Xem danh sách cuộc họp',
  'meetings.metadata.read': 'Xem thông tin cuộc họp',
  'meetings.content.read': 'Xem nội dung cuộc họp',
  'users.read': 'Xem thông tin tài khoản được phép',
  'users.create': 'Tạo hoặc mời tài khoản',
  'users.assign_role': 'Gán vai trò trong phạm vi được phép',
  'roles.manage': 'Quản lý vai trò và quyền',
};

function featureValue(value: boolean | number | string[]) {
  if (typeof value === 'boolean') return value ? 'Đã bật' : 'Chưa bật';
  if (typeof value === 'number') {
    if (value === UNLIMITED) {
      return (
        <>
          <span aria-hidden="true">∞ </span>Không giới hạn
        </>
      );
    }
    return new Intl.NumberFormat('vi-VN').format(value);
  }
  if (value.includes('*')) return 'Tất cả';
  return value.length ? value.join(', ') : 'Chưa có';
}

function EntitlementDetails({ entitlements }: { entitlements: Entitlements }) {
  const features = FEATURE_KEYS.filter((key) => FEATURES[key].type === 'bool');
  const limits = FEATURE_KEYS.filter((key) => FEATURES[key].type !== 'bool');

  return (
    <div className={styles.groups}>
      <section aria-labelledby="plan-features-title">
        <div className={styles.sectionHeading}>
          <h2 id="plan-features-title">Tính năng</h2>
          <p>Trạng thái hiện áp dụng cho tài khoản của bạn.</p>
        </div>
        {features.length ? (
          <ul className={styles.featureList}>
            {features.map((key) => {
              const enabled = entitlements.values[key] === true;
              return (
                <li className={styles.featureRow} key={key}>
                  <span>{FEATURES[key].description}</span>
                  <span className={enabled ? styles.enabled : styles.disabled}>
                    {enabled ? (
                      <CircleCheck size={17} aria-hidden="true" />
                    ) : (
                      <CircleMinus size={17} aria-hidden="true" />
                    )}
                    {enabled ? 'Đã bật' : 'Chưa bật'}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className={styles.emptyState}>Không có tính năng để hiển thị.</p>
        )}
      </section>
      <section aria-labelledby="plan-limits-title">
        <div className={styles.sectionHeading}>
          <h2 id="plan-limits-title">Hạn mức</h2>
          <p>Giá trị hiệu lực, bao gồm các quyền lợi được cấp riêng.</p>
        </div>
        {limits.length ? (
          <dl className={styles.featureList}>
            {limits.map((key) => (
              <div className={styles.featureRow} key={key}>
                <dt>{FEATURES[key].description}</dt>
                <dd className={styles.limitValue}>{featureValue(entitlements.values[key])}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className={styles.emptyState}>Không có hạn mức để hiển thị.</p>
        )}
      </section>
    </div>
  );
}

function PermissionDetails({ permissions }: { permissions: ReadonlySet<PermissionKey> }) {
  const scoped = new Map<string, { own?: string; all?: string }>();
  const unscoped: string[] = [];
  const granted = new Set<string>(permissions);

  for (const key of Object.keys(permissionCatalog)) {
    const scope = key.endsWith('.own') ? 'own' : key.endsWith('.all') ? 'all' : null;
    if (!scope) {
      unscoped.push(key);
      continue;
    }
    const name = key.slice(0, -scope.length - 1);
    const row = scoped.get(name) ?? {};
    row[scope] = key;
    scoped.set(name, row);
  }

  function status(key: string | undefined) {
    return key && granted.has(key) ? (
      <span className={styles.permissionGranted}>
        <Check size={16} aria-hidden="true" /> Được cấp
      </span>
    ) : (
      <span>
        <span aria-hidden="true">—</span>
        <span className={styles.srOnly}>Chưa được cấp</span>
      </span>
    );
  }

  return (
    <div className={styles.permissionContent}>
      <div className={styles.sectionHeading}>
        <h2>Quyền truy cập</h2>
        <p>Phạm vi thao tác được cấp cho vai trò của bạn.</p>
      </div>
      {!permissions.size && (
        <p className={styles.emptyState} role="status">
          Tài khoản chưa được cấp quyền truy cập chức năng web.
        </p>
      )}
      {scoped.size > 0 && (
        <table className={styles.permissionTable}>
          <caption className={styles.srOnly}>Quyền theo phạm vi truy cập</caption>
          <thead>
            <tr>
              <th scope="col">Quyền</th>
              <th scope="col">Của mình</th>
              <th scope="col">Toàn hệ thống</th>
            </tr>
          </thead>
          <tbody>
            {[...scoped].map(([key, row]) => (
              <tr key={key}>
                <th scope="row">{permissionNames[key] ?? key}</th>
                <td>{status(row.own)}</td>
                <td>{status(row.all)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {unscoped.length > 0 && (
        <section className={styles.unscoped} aria-labelledby="other-permissions-title">
          <h3 id="other-permissions-title">Quyền khác</h3>
          <ul className={styles.featureList}>
            {unscoped.map((key) => (
              <li className={styles.featureRow} key={key}>
                <span>{permissionNames[key] ?? key}</span>
                <span className={granted.has(key) ? styles.permissionGranted : styles.disabled}>
                  {granted.has(key) ? (
                    <>
                      <Check size={16} aria-hidden="true" /> Được cấp
                    </>
                  ) : (
                    'Chưa được cấp'
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function PlanDetails({
  planName,
  roleName,
  permissions,
  entitlements,
}: {
  planName: string | null;
  roleName: string;
  permissions: ReadonlySet<PermissionKey>;
  entitlements: Entitlements;
}) {
  return (
    <div className={styles.page}>
      <header className={styles.pageHeading}>
        <h1>Gói và quyền</h1>
        <p>Thông tin gói và quyền hiện đang áp dụng cho tài khoản của bạn.</p>
      </header>

      <Card className={styles.banner}>
        <CardHeader className={styles.bannerDetails}>
          <p className={styles.bannerLabel}>Gói hiện tại</p>
          <h2>{planName ?? 'Chưa có gói đăng ký'}</h2>
          <Badge variant="secondary" className={styles.roleBadge}>
            Vai trò: {roleName}
          </Badge>
        </CardHeader>
        <CardContent className={styles.bannerActions}>
          <Button asChild variant="outline">
            <Link href="/#goi-cuoc">
              Xem các gói tham khảo <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
            </Link>
          </Button>
          <p>Chưa hỗ trợ thanh toán, các mức giá chỉ mang tính minh họa.</p>
        </CardContent>
      </Card>

      <PlanTabs
        features={<EntitlementDetails entitlements={entitlements} />}
        permissions={<PermissionDetails permissions={permissions} />}
      />
    </div>
  );
}
