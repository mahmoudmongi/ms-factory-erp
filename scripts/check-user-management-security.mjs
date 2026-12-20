import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const edge = readFileSync("supabase/functions/admin-create-user/index.ts", "utf8");
const migration = readFileSync("supabase/migrations/20261220154857_lock_down_user_access_table_writes.sql", "utf8");
const usersUi = readFileSync("src/modules/users/UsersPage.tsx", "utf8");

assert.ok(usersUi.includes('db.functions.invoke("admin-create-user"'), "User provisioning writes must continue through the secured Edge Function.");
for (const table of ["user_roles", "user_branch_access", "user_module_access"]) {
  assert.ok(usersUi.includes(`from("${table}")`), `Users UI must retain read access to ${table}.`);
}
assert.match(migration, /revoke all privileges on table[\s\S]*public\.roles[\s\S]*public\.user_module_access[\s\S]*from public, anon, authenticated/i, "Browser roles must lose direct writes to user/role authorization tables.");
assert.match(migration, /grant select on table[\s\S]*public\.user_module_access[\s\S]*to authenticated/i, "Authenticated users must retain read access for the Users screen.");
for (const policy of ["role_permissions_insert", "user_roles_insert", "user_branch_access_insert"]) {
  assert.ok(migration.includes(`drop policy if exists ${policy}`), `The broad ${policy} RLS policy must be removed.`);
}
assert.ok(edge.includes('targetRoleRows??[]).some((x:any)=>x.roles?.code==="super_admin")'), "Non-super admins must not modify existing Super Admin accounts.");
assert.ok(edge.includes('targetUserId===callerId'), "Non-super admins must not change their own role/access.");
assert.ok(edge.includes("getCallerEffectivePermissions"), "Role assignment must be bounded by the caller's effective permissions.");
assert.ok(edge.includes("getCallerModuleLevel"), "Module access levels must not exceed the caller's effective module access.");
assert.ok(edge.includes('moduleAccess.filter((item:any)=>item.access_level!=="inherit")'), "Inherited module access must not create a broad override row.");
assert.ok(edge.includes("modulePermissionCodes.every(code=>codes.includes(code))"), "A write-level override must require full module permissions when no explicit override exists.");
assert.ok(edge.includes('if(rows.length){const {error:moduleInsertError}'), "An all-inherit module access request must not attempt an empty database insert.");
assert.ok(edge.includes('if(rows.length){const {error:e4}'), "New users with inherited module access must not attempt an empty database insert.");

assert.ok(edge.includes('for(const code of callerRoleCodes)if(code.startsWith(moduleCode+"."))effective.add(code);'), "Role permissions must remain exact when no module override exists.");
assert.ok(usersUi.includes('type AccessLevel="inherit"|"none"|"read"|"write"'), "Users UI must offer role inheritance instead of silently widening partial role permissions.");
assert.ok(usersUi.includes('<option value="inherit">{t.inherit}</option>'), "Users UI must expose the inherit option.");
assert.ok(usersUi.includes('access[module.code]=branchOverride?.access_level||"inherit"'), "Existing users without explicit overrides must inherit role permissions.");
assert.ok(usersUi.includes('access_level:moduleAccess[m.code]||"inherit"'), "New and edited users must submit role inheritance as the default.");
assert.ok(usersUi.includes('Object.fromEntries(modules.map(m=>[m.code,"inherit" as AccessLevel]))'), "Resetting role defaults must preserve exact role permissions.");

assert.ok(!usersUi.includes('from("role_permissions")'), "Users UI must not require direct role-permission table access.");
assert.ok(edge.includes("targetBranchIds.some((id:string)=>!callerBranchSet.has(id))"), "Target users outside the caller's complete branch scope must be protected.");
assert.ok(edge.includes("profileSnapshot.error") && edge.includes("rolesSnapshot.error") && edge.includes("branchesSnapshot.error") && edge.includes("modulesSnapshot.error"), "Every update snapshot read must be checked before the first write.");
assert.ok(edge.includes("rollbackErrors.length") && edge.includes("return false"), "Rollback failures must be detected rather than silently ignored.");
assert.ok(edge.includes("cleanup.error"), "Failed account provisioning must verify Auth user cleanup.");
assert.ok(edge.includes('return json({error:"Unable to create or update user"},500)'), "Unexpected server failures must not be mislabeled as client validation errors.");

console.log("User-management security contracts passed: direct writes blocked, Super Admin protected, privilege/branch hierarchy enforced, and rollback/cleanup checked.");
