export type AdminRole = {
  id: string;
  name: string;
  systemKey: string | null;
  permissions: string[];
  assignedUsers: number;
};

export type AdminUser = {
  id: string;
  name: string;
  roleId: string | null;
  roleName: string | null;
  isCurrentUser: boolean;
};

export type AdminPermission = {
  key: string;
  label: string;
};

export type AssignableRole = {
  id: string;
  name: string;
};
