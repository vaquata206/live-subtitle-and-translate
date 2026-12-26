INSERT INTO "permissions" ("key", "description", "catalog_version")
VALUES
	('dashboard.usage.read.own', 'Read usage metrics for the acting user.', 2),
	('dashboard.usage.read.all', 'Read usage metrics across all users.', 2),
	('meetings.list.own', 'List meetings owned by the acting user.', 2),
	('meetings.list.all', 'List meeting metadata across all users.', 2),
	('meetings.metadata.read.own', 'Read metadata for meetings owned by the acting user.', 2),
	('meetings.metadata.read.all', 'Read meeting metadata across all users.', 2),
	('meetings.content.read.own', 'Read content for meetings owned by the acting user.', 2),
	('meetings.content.read.all', 'Read meeting content across all users; not granted in V1.', 2),
	('users.read', 'Read allowed user profile fields.', 2),
	('users.create', 'Create or invite users through supported flows.', 2),
	('users.assign_role', 'Assign roles to users within delegated permission limits.', 2),
	('roles.manage', 'Manage custom roles and their delegated permissions.', 2),
	('user.manage', 'Change display names and lock, unlock, or soft-delete accounts.', 2)
ON CONFLICT ("key") DO UPDATE
SET "description" = EXCLUDED."description",
	"catalog_version" = EXCLUDED."catalog_version";
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT "id", 'user.manage'
FROM "roles"
WHERE "key" = 'admin' AND "is_system" = true
ON CONFLICT ("role_id", "permission_key") DO NOTHING;