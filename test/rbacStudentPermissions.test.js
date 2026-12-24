const test = require("node:test");
const assert = require("node:assert/strict");
const { RBAC_CATALOG, PERMISSION_ACTIONS } = require("../config/rbacCatalog");
const { buildDefaultPermissionsForRole } = require("../services/rbacSeed.service");
const { resolveStudentApiPermission } = require("../middleware/rbac.middleware");

const expectedStudentActions = {
  "dashboards.dashboard": ["view"],
  "academics.student_timetable": ["view", "print"],
  "communicate.homework": ["view", "add"],
  "communicate.circular": ["view"],
  "communicate.holidays": ["view"],
  "communicate.events": ["view", "add"],
  "communicate.academic_calendar": ["view"],
  "communicate.birthday": ["view"],
  "campus_feed.feed": ["view"],
  "student_profile.all_entries": ["view", "print"],
  "student_info.attendance": ["view", "print"],
  "student_info.leave_apply": ["view", "add"],
  "student_info.leave_records": ["view"],
  "exam.schedule": ["view", "print"],
  "exam.hall_ticket": ["view", "print"],
  "exam.marks_report": ["view", "print"],
  "exam.report_card": ["view", "print"],
  "timetable.view_active": ["view", "print"],
  "library.book_list": ["view"],
  "academic_content.upload_content": ["view", "export"],
};

test("Student defaults grant only the reviewed student-facing action matrix", () => {
  const permissions = buildDefaultPermissionsForRole("student");
  const actualKeys = Object.keys(permissions).sort();
  assert.deepEqual(actualKeys, Object.keys(expectedStudentActions).sort());

  for (const [key, grantedActions] of Object.entries(expectedStudentActions)) {
    for (const action of PERMISSION_ACTIONS) {
      assert.equal(Boolean(permissions[key][action]), grantedActions.includes(action), `${key}.${action}`);
    }
  }

  for (const mod of RBAC_CATALOG) {
    for (const submodule of mod.submodules) {
      if (!expectedStudentActions[submodule.key]) {
        assert.equal(permissions[submodule.key], undefined, submodule.key);
      }
    }
  }
});

test("Student API policy permits only mapped read/self-service operations", () => {
  assert.equal(
    resolveStudentApiPermission("GET", "/api/rbac/my-permissions")?.contextOnly,
    true
  );
  assert.equal(resolveStudentApiPermission("POST", "/api/rbac/my-permissions"), null);
  assert.equal(resolveStudentApiPermission("GET", "/api/school/fetch-single")?.contextOnly, true);
  assert.equal(resolveStudentApiPermission("GET", "/api/school/all"), null);
  assert.equal(resolveStudentApiPermission("POST", "/api/school/fetch-single"), null);
  assert.deepEqual(
    resolveStudentApiPermission("GET", "/api/student/dashboard"),
    { method: "GET", path: /^\/api\/student\/dashboard$/, key: "dashboards.dashboard", action: "view" }
  );
  assert.deepEqual(
    resolveStudentApiPermission("GET", "/api/homework/all"),
    { method: "GET", path: /^\/api\/homework\/all$/, key: "communicate.homework", action: "view" }
  );
  assert.deepEqual(
    resolveStudentApiPermission("POST", "/api/homework/submit"),
    { method: "POST", path: /^\/api\/homework\/submit$/, key: "communicate.homework", action: "add" }
  );
  assert.equal(resolveStudentApiPermission("POST", "/api/homework/65f000000000000000000000/submissions"), null);
  assert.equal(resolveStudentApiPermission("POST", "/api/dashboard/refresh"), null);
  assert.equal(resolveStudentApiPermission("GET", "/api/student-info/dropdowns/students"), null);
  assert.equal(resolveStudentApiPermission("POST", "/api/student-info/student-leave/records"), null);
  assert.equal(resolveStudentApiPermission("GET", "/api/rbac/bootstrap"), null);
  assert.equal(resolveStudentApiPermission("POST", "/api/attendance/mark"), null);
});
