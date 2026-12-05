INSERT INTO "roles" ("key", "name", "is_system")
VALUES
	('user', 'User', true),
	('admin', 'Admin', true)
ON CONFLICT ("key") DO UPDATE
SET "name" = EXCLUDED."name",
	"is_system" = true,
	"updated_at" = now();
--> statement-breakpoint
INSERT INTO "permissions" ("key", "description", "catalog_version")
VALUES
	('dashboard.usage.read.own', 'Read usage metrics for the acting user.', 1),
	('dashboard.usage.read.all', 'Read usage metrics across all users.', 1),
	('meetings.list.own', 'List meetings owned by the acting user.', 1),
	('meetings.list.all', 'List meeting metadata across all users.', 1),
	('meetings.metadata.read.own', 'Read metadata for meetings owned by the acting user.', 1),
	('meetings.metadata.read.all', 'Read meeting metadata across all users.', 1),
	('meetings.content.read.own', 'Read content for meetings owned by the acting user.', 1),
	('meetings.content.read.all', 'Read meeting content across all users; not granted in V1.', 1),
	('users.read', 'Read allowed user profile fields.', 1),
	('users.create', 'Create or invite users through supported flows.', 1),
	('users.assign_role', 'Assign roles to users within delegated permission limits.', 1),
	('roles.manage', 'Manage custom roles and their delegated permissions.', 1)
ON CONFLICT ("key") DO UPDATE
SET "description" = EXCLUDED."description",
	"catalog_version" = EXCLUDED."catalog_version";
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT r."id", defaults."permission_key"
FROM (
	VALUES
		('user', 'dashboard.usage.read.own'),
		('user', 'meetings.list.own'),
		('user', 'meetings.metadata.read.own'),
		('user', 'meetings.content.read.own'),
		('admin', 'dashboard.usage.read.own'),
		('admin', 'dashboard.usage.read.all'),
		('admin', 'meetings.list.own'),
		('admin', 'meetings.list.all'),
		('admin', 'meetings.metadata.read.own'),
		('admin', 'meetings.metadata.read.all'),
		('admin', 'meetings.content.read.own'),
		('admin', 'users.read'),
		('admin', 'users.create'),
		('admin', 'users.assign_role'),
		('admin', 'roles.manage')
) AS defaults("role_key", "permission_key")
JOIN "roles" AS r ON r."key" = defaults."role_key"
ON CONFLICT ("role_id", "permission_key") DO NOTHING;
--> statement-breakpoint
UPDATE "users" AS u
SET "role_id" = r."id"
FROM "roles" AS r
WHERE u."role_id" IS NULL
	AND r."key" = u."role"::text;
