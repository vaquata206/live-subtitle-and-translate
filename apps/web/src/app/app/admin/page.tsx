'use client';

import { useCallback, useEffect, useState } from 'react';

type Role = { id: string; name: string; systemKey: string | null; permissions: string[]; assignedUsers: number };
type User = { id: string; name: string; roleId: string | null; roleName: string | null; isCurrentUser: boolean };
type Permission = { key: string; label: string };

const errorLabels: Record<string, string> = {
  unauthorized: 'Bạn cần đăng nhập lại.',
  forbidden: 'Tài khoản chưa được cấp quyền thực hiện thao tác này.',
  permission_delegation_denied: 'Chỉ có thể cấp các quyền mà bạn đang có.',
  system_role_immutable: 'Vai trò hệ thống này không thể sửa hoặc xóa.',
  role_has_users: 'Hãy chuyển người dùng sang vai trò khác trước khi xóa.',
  last_admin_required: 'Hệ thống phải luôn còn ít nhất một quản trị viên.',
  self_role_assignment_denied: 'Bạn không thể tự đổi vai trò của mình.',
  admin_role_requires_system_admin: 'Chỉ quản trị viên hệ thống mới có thể gán vai trò quản trị viên.',
  invalid_input: 'Thông tin gửi lên chưa hợp lệ.',
  request_failed: 'Không thể hoàn tất yêu cầu. Vui lòng thử lại.',
};

function errorMessage(cause: unknown) {
  const code = cause instanceof Error ? cause.message : 'request_failed';
  return errorLabels[code] ?? errorLabels.request_failed;
}

const permissionLabels: Record<string, string> = {
  'dashboard.usage.read.own': 'Xem mức sử dụng của mình',
  'dashboard.usage.read.all': 'Xem mức sử dụng toàn hệ thống',
  'meetings.list.own': 'Liệt kê cuộc họp của mình',
  'meetings.list.all': 'Liệt kê cuộc họp toàn hệ thống',
  'meetings.metadata.read.own': 'Xem thông tin cuộc họp của mình',
  'meetings.metadata.read.all': 'Xem thông tin cuộc họp toàn hệ thống',
  'meetings.content.read.own': 'Xem nội dung cuộc họp của mình',
  'meetings.content.read.all': 'Xem nội dung cuộc họp của người khác (không cấp trong V1)',
  'users.read': 'Xem danh sách người dùng',
  'users.create': 'Tạo người dùng',
  'users.assign_role': 'Gán vai trò cho người dùng',
  'roles.manage': 'Quản lý vai trò',
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? 'request_failed');
  }
  return response.json() as Promise<T>;
}

export default function AdminRolesPage() {
  const [roles, setRoles] = useState<Role[]>([]);
  const [assignableRoles, setAssignableRoles] = useState<Array<{ id: string; name: string }>>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [usersError, setUsersError] = useState('');
  const [canManageRoles, setCanManageRoles] = useState(false);
  const [canAssignRoles, setCanAssignRoles] = useState(false);
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      try {
        const roleResult = await api<{ roles: Role[]; permissionCatalog: Record<string, string> }>('/api/admin/roles');
        setRoles(roleResult.roles);
        setPermissions(
          Object.keys(roleResult.permissionCatalog).map((key) => ({ key, label: permissionLabels[key] ?? key })),
        );
        setCanManageRoles(true);
      } catch {
        setRoles([]);
        setPermissions([]);
        setCanManageRoles(false);
      }
      try {
        const assignableResult = await api<{ roles: Array<{ id: string; name: string }> }>(
          '/api/admin/roles/assignable',
        );
        setAssignableRoles(assignableResult.roles);
      } catch {
        setAssignableRoles([]);
      }
      try {
        const userResult = await api<{ users: User[]; canAssignRole: boolean }>('/api/admin/users');
        setUsers(userResult.users);
        setCanAssignRoles(userResult.canAssignRole);
        setUsersError('');
      } catch (cause) {
        setUsers([]);
        setCanAssignRoles(false);
        setUsersError(errorMessage(cause));
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  function startEdit(role: Role) {
    if (role.systemKey === 'admin') return;
    setEditing(role.id);
    setName(role.name);
    setSelected(role.permissions);
  }

  function resetForm() {
    setEditing(null);
    setName('');
    setSelected([]);
  }

  async function saveRole(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice('');
    try {
      if (editing) {
        await api(`/api/admin/roles/${editing}`, {
          method: 'PATCH',
          body: JSON.stringify({ name, permissions: selected }),
        });
        setNotice('Đã cập nhật vai trò.');
      } else {
        await api('/api/admin/roles', { method: 'POST', body: JSON.stringify({ name, permissions: selected }) });
        setNotice('Đã tạo vai trò.');
      }
      resetForm();
      await refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function deleteRole(role: Role) {
    if (!window.confirm(`Xóa vai trò “${role.name}”?`)) return;
    try {
      await api(`/api/admin/roles/${role.id}`, { method: 'DELETE' });
      setNotice('Đã xóa vai trò.');
      await refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function assignRole(user: User, roleId: string) {
    try {
      await api(`/api/admin/users/${user.id}/role`, { method: 'PATCH', body: JSON.stringify({ roleId }) });
      setNotice('Đã cập nhật vai trò người dùng.');
      await refresh();
    } catch (cause) {
      setError(errorMessage(cause));
      await refresh();
    }
  }

  if (busy && !roles.length)
    return (
      <main>
        <h1>Quản lý vai trò và người dùng</h1>
        <p>Đang tải…</p>
      </main>
    );

  return (
    <main className="mx-auto grid w-full max-w-6xl gap-8 px-4 py-10 sm:px-6">
      <header>
        <a className="text-sm underline" href="/app">
          ← Về không gian làm việc
        </a>
        <h1 className="mt-4 text-3xl font-semibold">Quản lý vai trò và người dùng</h1>
        <p className="mt-2 text-muted-foreground">Chỉ gán các quyền mà tài khoản của bạn đang có.</p>
      </header>

      {error && (
        <p role="alert" className="rounded-md border border-destructive p-3">
          Có lỗi: {error}
        </p>
      )}
      {usersError && <p role="status">{usersError}</p>}
      {notice && (
        <p role="status" className="rounded-md border p-3">
          {notice}
        </p>
      )}

      {canManageRoles && (
        <section aria-labelledby="roles-title" className="grid gap-6 lg:grid-cols-[1fr_1fr]">
          <div>
            <h2 id="roles-title" className="mb-3 text-xl font-semibold">
              Vai trò
            </h2>
            {roles.length === 0 ? (
              <p>Chưa có dữ liệu vai trò.</p>
            ) : (
              <ul className="grid gap-3">
                {roles.map((role) => (
                  <li key={role.id} className="rounded-lg border p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="font-medium">
                          {role.name}
                          {role.systemKey ? ` · hệ thống (${role.systemKey})` : ''}
                        </h3>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {role.permissions.length} quyền · {role.assignedUsers} người dùng
                        </p>
                      </div>
                      <div className="flex gap-3">
                        {role.systemKey !== 'admin' && (
                          <button
                            type="button"
                            className="underline focus-visible:outline-2"
                            onClick={() => startEdit(role)}
                          >
                            Sửa quyền
                          </button>
                        )}
                        {!role.systemKey && (
                          <button
                            type="button"
                            className="underline focus-visible:outline-2"
                            onClick={() => void deleteRole(role)}
                          >
                            Xóa
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <form onSubmit={saveRole} className="grid content-start gap-4 rounded-lg border p-4">
            <h2 className="text-xl font-semibold">{editing ? 'Sửa vai trò' : 'Tạo vai trò'}</h2>
            <label className="grid gap-1">
              Tên vai trò
              <input
                required
                maxLength={80}
                value={name}
                readOnly={roles.some((role) => role.id === editing && role.systemKey === 'user')}
                onChange={(event) => setName(event.target.value)}
                className="rounded-md border bg-background px-3 py-2 read-only:opacity-70"
              />
            </label>
            <fieldset className="grid gap-2">
              <legend className="mb-1 font-medium">Quyền được cấp</legend>
              {permissions.map((permission) => (
                <label key={permission.key} className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={selected.includes(permission.key)}
                    onChange={(event) =>
                      setSelected((current) =>
                        event.target.checked
                          ? [...current, permission.key]
                          : current.filter((key) => key !== permission.key),
                      )
                    }
                  />
                  <span>{permission.label}</span>
                </label>
              ))}
            </fieldset>
            <div className="flex gap-3">
              <button type="submit" className="rounded-md bg-primary px-4 py-2 text-primary-foreground">
                {editing ? 'Lưu thay đổi' : 'Tạo vai trò'}
              </button>
              {editing && (
                <button type="button" className="rounded-md border px-4 py-2" onClick={resetForm}>
                  Hủy
                </button>
              )}
            </div>
          </form>
        </section>
      )}

      {!usersError && (
        <section aria-labelledby="users-title">
          <h2 id="users-title" className="mb-3 text-xl font-semibold">
            Gán vai trò người dùng
          </h2>
          {usersError ? (
            <p role="status">{usersError}</p>
          ) : users.length === 0 ? (
            <p>Chưa có người dùng trong danh sách.</p>
          ) : (
            <div className="grid gap-3">
              {users.map((user) => (
                <div key={user.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
                  <span>
                    {user.name}
                    <span className="ml-2 text-sm text-muted-foreground">({user.roleName ?? 'Chưa gán vai trò'})</span>
                  </span>
                  <label className="flex items-center gap-2">
                    Vai trò
                    <select
                      aria-label={`Vai trò của ${user.name}`}
                      value={user.roleId ?? ''}
                      disabled={!canAssignRoles || user.isCurrentUser}
                      onChange={(event) => void assignRole(user, event.target.value)}
                      className="max-w-56 rounded-md border bg-background px-3 py-2 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <option value="" disabled>
                        Chọn vai trò
                      </option>
                      {assignableRoles.map((role) => (
                        <option key={role.id} value={role.id}>
                          {role.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ))}
            </div>
          )}
          <p className="mt-3 text-sm text-muted-foreground">
            Danh sách hiển thị tối đa 100 tài khoản và không hiển thị email.
          </p>
          {!canAssignRoles && (
            <p className="mt-2 text-sm text-muted-foreground">Tài khoản của bạn chưa có quyền gán vai trò.</p>
          )}
          {canAssignRoles && assignableRoles.length === 0 && (
            <p className="mt-2 text-sm text-muted-foreground">Bạn chưa thể gán vai trò nào với các quyền hiện có.</p>
          )}
        </section>
      )}
    </main>
  );
}
