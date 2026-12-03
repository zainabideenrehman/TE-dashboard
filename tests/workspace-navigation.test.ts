import test from "node:test";
import assert from "node:assert/strict";
import { roleDefinitions, roleHome, rolePermissions, type UserRole, type WorkspaceAccess } from "../lib/user-roles";
import { dashboardPageAllowed, workspaceNavigation, type DashboardPage } from "../lib/workspace-navigation";

function access(role: UserRole, requirePasswordChange: boolean): WorkspaceAccess {
  return { role, permissions: rolePermissions(role), home: roleHome(role), localDevelopment: false,
    user: { id: `synthetic-${role}`, email: `${role}@example.test`, name: role, role, active: true, requirePasswordChange, createdAt: "", updatedAt: "", version: 1 } };
}

test("each role sees exactly its assigned tabs before and after password setup", () => {
  for (const role of ["admin", "bd", "hr", "social"] as const) {
    for (const pending of [true, false]) {
      const current = access(role, pending), links = workspaceNavigation(current);
      assert.deepEqual(links.map(link => link.name), roleDefinitions.find(definition => definition.id === role)!.sections);
      if (role === "bd") assert.deepEqual(links.map(link => link.name), ["Upwork BD"]);
      if (role === "social") assert.deepEqual(links.map(link => link.name), ["Calendar"]);
      assert.equal(dashboardPageAllowed(current, "Account"), true);
      for (const link of links) {
        if (pending) assert.equal(link.href, "/account?required=1");
        else if (role === "bd") assert.equal(link.href, "/bd/upwork");
        else if (role === "social") assert.equal(link.href, "/calendar");
        assert.equal(dashboardPageAllowed(current, link.name), !pending);
      }
    }
  }
});

test("showing assigned tabs never grants restricted roles another section", () => {
  for (const role of ["bd", "social"] as const) {
    for (const pending of [true, false]) {
      const current = access(role, pending);
      for (const page of ["Overview", "Employees", "Attendance", "Data Sources", "Users", "Integrations", "Local Chat"] as DashboardPage[]) assert.equal(dashboardPageAllowed(current, page), false);
    }
  }
  assert.deepEqual(workspaceNavigation(access("hr", false), true).map(link => link.name), ["Employees", "Attendance"]);
  assert.equal(workspaceNavigation(access("admin", false), true).some(link => link.name === "Data Sources" || link.name === "Upwork BD"), false);
});
