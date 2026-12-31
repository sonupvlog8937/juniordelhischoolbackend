const test = require("node:test");
const assert = require("node:assert/strict");

const dashboardController = require("../controller/dashboard/dashboard.controller");
const dashboardRouter = require("../router/dashboard/dashboard.router");
const curriculumController = require("../controller/curriculumPlanning.controller");
const curriculumRouter = require("../router/curriculumPlanning.router");
const onlineClassController = require("../controller/onlineClass.controller");
const onlineClassRouter = require("../router/onlineClass.router");
const campusFeedController = require("../controller/campusFeed.controller");
const campusFeedRouter = require("../router/campusFeed.router");
const examController = require("../controller/exam.controller");
const examRouter = require("../router/exam.router");
const attendanceController = require("../controller/attendance.controller");
const attendanceRouter = require("../router/attendance.router");
const studentInfoController = require("../controller/studentInfo.controller");
const studentInfoRouter = require("../router/studentInfo.router");
const studentFeePaymentController = require("../controller/studentFeePayment.controller");
const studentFeeRouter = require("../router/studentFee.router");
const studentProfileController = require("../controller/studentProfile.controller");
const studentProfileRouter = require("../router/studentProfile.router");
const communicationController = require("../controller/communication.controller");
const communicationRouter = require("../router/communication.router");
const complaintBookController = require("../controller/schoolActivity/complaintBook.controller");
const complaintBookRouter = require("../router/schoolActivity/complaintBook.router");
const studentBankController = require("../controller/studentBank.controller");
const studentBankRouter = require("../router/studentBank.router");
const behaviourController = require("../controller/behaviour.controller");
const behaviourRouter = require("../router/behaviour.router");
const homeworkController = require("../controller/homework.controller");
const homeworkRouter = require("../router/homework.router");
const studentTimetableController = require("../controller/studentTimetable.controller");
const studentTimetableRouter = require("../router/studentTimetable.router");
const testAssignmentController = require("../controller/testAssignment.controller");
const academicContentController = require("../controller/academicContent.controller");
const academicContentRouter = require("../router/academicContent.router");
const { buildDefaultPermissionsForRole } = require("../services/rbacSeed.service");
const { resolveStudentApiPermission } = require("../middleware/rbac.middleware");

test("dashboard controller exports getStaffOverview and all existing staff handlers", () => {
  const required = [
    "getStaffDashboard",
    "getStaffOverview",
    "getStaffAttendance",
    "getUpcomingEvents",
    "getUpcomingHolidays",
    "getRecentNotices",
  ];
  for (const name of required) {
    assert.equal(typeof dashboardController[name], "function", `Expected ${name} to be a function`);
  }
});

test("dashboard router registers staff overview and staff dashboard GET routes", () => {
  const routePaths = dashboardRouter.stack
    .filter((layer) => layer.route && layer.route.methods?.get)
    .map((layer) => layer.route.path);

  const expected = [
    "/staff-dashboard",
    "/staff-overview",
    "/staff-attendance",
    "/upcoming-events",
    "/upcoming-holidays",
    "/recent-notices",
  ];
  for (const p of expected) {
    assert.ok(routePaths.includes(p), `Expected GET route ${p} to be registered`);
  }
});

test("RBAC middleware allows GET /api/dashboard/staff-overview as contextOnly", () => {
  const rule = resolveStudentApiPermission("GET", "/api/dashboard/staff-overview");
  assert.ok(rule, "Expected a matching RBAC rule for GET /api/dashboard/staff-overview");
  assert.equal(rule.contextOnly, true);
});

test("Teacher and subject_teacher defaults restore academics and grant curriculum_maps and resource_library CRUD", () => {
  for (const roleKey of ["teacher", "subject_teacher"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    for (const sub of [
      "academics.subject",
      "academics.student_timetable",
      "academics.teachers_timetable",
    ]) {
      assert.deepEqual(
        {
          view: perms[sub]?.view,
          add: perms[sub]?.add,
          edit: perms[sub]?.edit,
          delete: perms[sub]?.delete,
        },
        { view: true, add: false, edit: false, delete: false },
        `Expected ${sub} VIEW_ONLY for ${roleKey}`
      );
    }

    for (const allowedSub of [
      "curriculum_planning.curriculum_maps",
      "curriculum_planning.resource_library",
    ]) {
      assert.deepEqual(
        {
          view: perms[allowedSub]?.view,
          add: perms[allowedSub]?.add,
          edit: perms[allowedSub]?.edit,
          delete: perms[allowedSub]?.delete,
        },
        { view: true, add: true, edit: true, delete: true },
        `Expected ${allowedSub} CRUD for ${roleKey}`
      );
    }

    for (const sub of [
      "curriculum_planning.frameworks",
      "curriculum_planning.review_dashboard",
    ]) {
      assert.equal(Boolean(perms[sub]?.view), false, `Expected ${sub} not granted for ${roleKey}`);
    }
  }
});

test("curriculumPlanning router registers GET /options/curriculum-maps before GET /:resource", () => {
  assert.equal(typeof curriculumController.getMapOptions, "function");
  const getPaths = curriculumRouter.stack
    .filter((layer) => layer.route && layer.route.methods?.get)
    .map((layer) => layer.route.path);

  const optionsIdx = getPaths.indexOf("/options/curriculum-maps");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.ok(optionsIdx !== -1, "Expected /options/curriculum-maps GET route");
  assert.ok(resourceIdx !== -1, "Expected /:resource GET route");
  assert.ok(optionsIdx < resourceIdx, "Expected /options/curriculum-maps to be registered before /:resource");
});

test("onlineClass router registers GET /options/course before GET /:resource and teacher has CRUD", () => {
  assert.equal(typeof onlineClassController.getCourseOptions, "function");
  const getPaths = onlineClassRouter.stack
    .filter((layer) => layer.route && layer.route.methods?.get)
    .map((layer) => layer.route.path);

  const optionsIdx = getPaths.indexOf("/options/course");
  const detailsIdx = getPaths.indexOf("/live-dashboard/:id/details");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.equal(typeof onlineClassController.getLiveSessionDetails, "function");
  assert.equal(typeof onlineClassController.updateLiveSessionState, "function");
  assert.ok(optionsIdx !== -1, "Expected /options/course GET route");
  assert.ok(detailsIdx !== -1, "Expected /live-dashboard/:id/details GET route");
  assert.ok(resourceIdx !== -1, "Expected /:resource GET route");
  assert.ok(optionsIdx < resourceIdx, "Expected /options/course to be registered before /:resource");
  assert.ok(detailsIdx < resourceIdx, "Expected /live-dashboard/:id/details to be registered before /:resource");

  const postPaths = onlineClassRouter.stack
    .filter((layer) => layer.route && layer.route.methods?.post)
    .map((layer) => layer.route.path);
  assert.equal(typeof onlineClassController.prepareClassroomSession, "function");
  assert.ok(postPaths.includes("/live-dashboard/:id/state"), "Expected POST /live-dashboard/:id/state route");
  const prepareIdx = postPaths.indexOf("/my-classrooms/prepare");
  const postResourceIdx = postPaths.indexOf("/:resource");
  assert.ok(prepareIdx !== -1, "Expected POST /my-classrooms/prepare route");
  assert.ok(prepareIdx < postResourceIdx, "Expected POST /my-classrooms/prepare before POST /:resource");

  for (const roleKey of ["teacher", "subject_teacher"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    for (const sub of [
      "online_classes.course",
      "online_classes.lesson_report",
      "online_classes.live_class",
      "online_classes.live_dashboard",
      "online_classes.my_classrooms",
    ]) {
      assert.deepEqual(
        {
          view: perms[sub]?.view,
          add: perms[sub]?.add,
          edit: perms[sub]?.edit,
          delete: perms[sub]?.delete,
        },
        { view: true, add: true, edit: true, delete: true },
        `Expected ${sub} CRUD for ${roleKey}`
      );
    }
  }
});

test("campusFeed controller/router expose full endpoints and teacher has campus_feed.feed CRUD", () => {
  const requiredHandlers = [
    "getFeed",
    "createPost",
    "uploadMedia",
    "toggleLike",
    "addComment",
    "updatePost",
    "removePost",
    "votePoll",
    "togglePin",
    "removeComment",
  ];
  for (const name of requiredHandlers) {
    assert.equal(typeof campusFeedController[name], "function", `Expected campusFeedController.${name}`);
  }

  const hasRoute = (method, path) =>
    campusFeedRouter.stack.some((layer) => layer.route && layer.route.methods?.[method] && layer.route.path === path);

  assert.ok(hasRoute("get", "/"), "Expected GET /");
  assert.ok(hasRoute("post", "/posts"), "Expected POST /posts");
  assert.ok(hasRoute("post", "/upload"), "Expected POST /upload");
  assert.ok(hasRoute("post", "/posts/:id/like"), "Expected POST /posts/:id/like");
  assert.ok(hasRoute("post", "/posts/:id/comments"), "Expected POST /posts/:id/comments");
  assert.ok(hasRoute("put", "/posts/:id"), "Expected PUT /posts/:id");
  assert.ok(hasRoute("delete", "/posts/:id"), "Expected DELETE /posts/:id");

  for (const roleKey of ["teacher", "subject_teacher"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.deepEqual(
      {
        view: perms["campus_feed.feed"]?.view,
        add: perms["campus_feed.feed"]?.add,
        edit: perms["campus_feed.feed"]?.edit,
        delete: perms["campus_feed.feed"]?.delete,
      },
      { view: true, add: true, edit: true, delete: true },
      `Expected campus_feed.feed CRUD for ${roleKey}`
    );
  }
});

test("Teacher and subject_teacher defaults restore student_info and keep full student_profile", () => {
  const profileSubs = [
    "student_profile.pillars",
    "student_profile.event_types",
    "student_profile.event_master",
    "student_profile.all_entries",
    "student_profile.verification",
    "student_profile.sports_profile",
    "student_profile.sports_setup",
  ];
  for (const roleKey of ["teacher", "subject_teacher"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    for (const sub of [
      "student_info.current",
      "student_info.remarks",
      "student_info.performance",
    ]) {
      assert.deepEqual(
        {
          view: perms[sub]?.view,
          add: perms[sub]?.add,
          edit: perms[sub]?.edit,
          delete: perms[sub]?.delete,
        },
        { view: true, add: false, edit: false, delete: false },
        `Expected ${sub} VIEW_ONLY for ${roleKey}`
      );
    }
    assert.deepEqual(
      {
        view: perms["student_info.attendance"]?.view,
        add: perms["student_info.attendance"]?.add,
        edit: perms["student_info.attendance"]?.edit,
        delete: perms["student_info.attendance"]?.delete,
      },
      { view: true, add: true, edit: true, delete: false },
      `Expected student_info.attendance VIEW_ADD_EDIT for ${roleKey}`
    );

    for (const sub of profileSubs) {
      assert.deepEqual(
        {
          view: perms[sub]?.view,
          add: perms[sub]?.add,
          edit: perms[sub]?.edit,
          delete: perms[sub]?.delete,
          approve: perms[sub]?.approve,
          reject: perms[sub]?.reject,
          print: perms[sub]?.print,
        },
        { view: true, add: true, edit: true, delete: true, approve: true, reject: true, print: true },
        `Expected full permissions on ${sub} for ${roleKey}`
      );
    }
  }
});

test("exam router registers /approaches-to-learning/bulk before /:resource and teacher has exact 6 exam modules", () => {
  assert.equal(typeof examController.bulkApproachesToLearning, "function");
  const postPaths = examRouter.stack
    .filter((layer) => layer.route && layer.route.methods?.post)
    .map((layer) => layer.route.path);

  const atlIdx = postPaths.indexOf("/approaches-to-learning/bulk");
  const resourceIdx = postPaths.indexOf("/:resource");
  assert.ok(atlIdx !== -1, "Expected POST /approaches-to-learning/bulk");
  assert.ok(resourceIdx !== -1, "Expected POST /:resource");
  assert.ok(atlIdx < resourceIdx, "Expected POST /approaches-to-learning/bulk before POST /:resource");

  const expectedExamSubs = [
    "exam.approaches_to_learning",
    "exam.bulk_attendance_update",
    "exam.co_scholastic_marks",
    "exam.marks",
    "exam.subject_remarks",
    "exam.subject_remarks_all",
  ].sort();

  for (const roleKey of ["teacher", "subject_teacher"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    const grantedExamSubs = Object.entries(perms)
      .filter(([key, actions]) => key.startsWith("exam.") && actions?.view === true)
      .map(([key]) => key)
      .sort();

    assert.deepEqual(
      grantedExamSubs,
      expectedExamSubs,
      `Expected exact 6 exam submodules for ${roleKey}`
    );

    for (const sub of expectedExamSubs) {
      assert.deepEqual(
        {
          view: perms[sub]?.view,
          add: perms[sub]?.add,
          edit: perms[sub]?.edit,
          delete: perms[sub]?.delete,
          print: perms[sub]?.print,
        },
        { view: true, add: true, edit: true, delete: true, print: true },
        `Expected view/add/edit/delete/print on ${sub} for ${roleKey}`
      );
    }
  }
});

test("Student and Parent defaults remove Hostel/Chat overviews and enable all 13 Student Dashboard modules", () => {
  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(Boolean(perms["dashboards.hostel"]?.view), false, `Expected dashboards.hostel removed for ${roleKey}`);
    assert.equal(Boolean(perms["dashboards.chat"]?.view), false, `Expected dashboards.chat removed for ${roleKey}`);
    assert.equal(perms["dashboards.student"]?.view, true, `Expected dashboards.student granted for ${roleKey}`);
  }

  const studentPerms = buildDefaultPermissionsForRole("student");
  const requiredStudentSubs = [
    "exam.report_card",
    "exam.online_exam",
    "exam.schedule",
    "communicate.homework",
    "communicate.events",
    "communicate.holidays",
    "communicate.circular",
    "student_info.attendance",
    "student_info.leave_apply",
    "academics.student_timetable",
    "student_fee.overview",
    "curriculum_planning.resource_library",
  ];
  for (const sub of requiredStudentSubs) {
    assert.equal(studentPerms[sub]?.view, true, `Expected ${sub} view enabled for student`);
  }
  assert.equal(Boolean(studentPerms["student_fee.demand_notice"]?.view), false, "Expected student_fee.demand_notice removed for student");
  assert.equal(Boolean(studentPerms["student_fee.search_payment"]?.view), false, "Expected student_fee.search_payment removed for student");

  const allowedRules = [
    ["GET", "/api/exam/report-card"],
    ["GET", "/api/exam/online-exam"],
    ["GET", "/api/exam/schedule"],
    ["GET", "/api/communicate/homework"],
    ["GET", "/api/communicate/events"],
    ["GET", "/api/communicate/holidays"],
    ["GET", "/api/communicate/circular"],
    ["GET", "/api/student-timetable/options"],
    ["GET", "/api/student-fee/overview"],
    ["GET", "/api/curriculum-planning/resource-library"],
    ["PUT", "/api/my-profile"],
  ];
  for (const [method, url] of allowedRules) {
    assert.ok(resolveStudentApiPermission(method, url), `Expected RBAC allow rule for ${method} ${url}`);
  }
});

test("attendance controller/router expose getMyMonthlyAttendance on GET /my-monthly", () => {
  assert.equal(typeof attendanceController.getMyMonthlyAttendance, "function");
  const getPaths = attendanceRouter.stack
    .filter((layer) => layer.route && layer.route.methods?.get)
    .map((layer) => layer.route.path);
  assert.ok(getPaths.includes("/my-monthly"), "Expected GET /my-monthly route on attendanceRouter");
});

test("studentInfo router exposes DELETE /student-leave/:id before /:resource/:id and RBAC allows student cancel", () => {
  assert.equal(typeof studentInfoController.cancelStudentLeave, "function");
  const delPaths = studentInfoRouter.stack
    .filter((layer) => layer.route && layer.route.methods?.delete)
    .map((layer) => layer.route.path);
  const cancelIdx = delPaths.indexOf("/student-leave/:id");
  const resourceIdx = delPaths.indexOf("/:resource/:id");
  assert.ok(cancelIdx !== -1, "Expected DELETE /student-leave/:id route");
  assert.ok(resourceIdx !== -1, "Expected DELETE /:resource/:id route");
  assert.ok(cancelIdx < resourceIdx, "Expected DELETE /student-leave/:id before DELETE /:resource/:id");

  const rule = resolveStudentApiPermission("DELETE", "/api/student-info/student-leave/507f1f77bcf86cd799439011");
  assert.ok(rule, "Expected RBAC allow rule for DELETE /api/student-info/student-leave/:id");
  assert.equal(rule.key, "student_info.leave_apply");
});

test("studentFee router exposes GET /my-fees before /:resource and RBAC allows student view", () => {
  assert.equal(typeof studentFeePaymentController.getMyFees, "function");
  const getPaths = studentFeeRouter.stack
    .filter((layer) => layer.route && layer.route.methods?.get)
    .map((layer) => layer.route.path);
  const myFeesIdx = getPaths.indexOf("/my-fees");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.ok(myFeesIdx !== -1, "Expected GET /my-fees route on studentFeeRouter");
  assert.ok(resourceIdx !== -1, "Expected GET /:resource route on studentFeeRouter");
  assert.ok(myFeesIdx < resourceIdx, "Expected GET /my-fees before GET /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/student-fee/my-fees");
  assert.ok(rule, "Expected RBAC allow rule for GET /api/student-fee/my-fees");
  assert.equal(rule.key, "student_fee.overview");
});

test("studentProfile router exposes my-entries CRUD before /:resource and student has full self-service permissions", () => {
  for (const name of ["myEntries", "createMyEntry", "updateMyEntry", "deleteMyEntry"]) {
    assert.equal(typeof studentProfileController[name], "function", `Expected studentProfileController.${name}`);
  }
  const postPaths = studentProfileRouter.stack.filter((l) => l.route?.methods?.post).map((l) => l.route.path);
  const putPaths = studentProfileRouter.stack.filter((l) => l.route?.methods?.put).map((l) => l.route.path);
  const delPaths = studentProfileRouter.stack.filter((l) => l.route?.methods?.delete).map((l) => l.route.path);
  assert.ok(postPaths.indexOf("/my-entries") < postPaths.indexOf("/:resource"), "POST /my-entries before /:resource");
  assert.ok(putPaths.indexOf("/my-entries/:id") < putPaths.indexOf("/:resource/:id"), "PUT /my-entries/:id before /:resource/:id");
  assert.ok(delPaths.indexOf("/my-entries/:id") < delPaths.indexOf("/:resource/:id"), "DELETE /my-entries/:id before /:resource/:id");

  const perms = buildDefaultPermissionsForRole("student");
  assert.deepEqual(
    {
      view: perms["student_profile.all_entries"]?.view,
      add: perms["student_profile.all_entries"]?.add,
      edit: perms["student_profile.all_entries"]?.edit,
      delete: perms["student_profile.all_entries"]?.delete,
      print: perms["student_profile.all_entries"]?.print,
    },
    { view: true, add: true, edit: true, delete: true, print: true }
  );

  for (const [method, url] of [
    ["GET", "/api/student-profile/my-entries"],
    ["POST", "/api/student-profile/my-entries"],
    ["PUT", "/api/student-profile/my-entries/507f1f77bcf86cd799439011"],
    ["DELETE", "/api/student-profile/my-entries/507f1f77bcf86cd799439011"],
  ]) {
    assert.ok(resolveStudentApiPermission(method, url), `Expected allow rule for ${method} ${url}`);
  }
});

test("studentProfile router exposes GET /my-annual before /:resource and roles grant annual_profile", () => {
  assert.equal(typeof studentProfileController.myAnnualProfile, "function");
  const getPaths = studentProfileRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const annualIdx = getPaths.indexOf("/my-annual");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.ok(annualIdx !== -1, "Expected GET /my-annual");
  assert.ok(resourceIdx !== -1, "Expected GET /:resource");
  assert.ok(annualIdx < resourceIdx, "Expected GET /my-annual before GET /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/student-profile/my-annual");
  assert.ok(rule, "Expected RBAC allow rule for GET /api/student-profile/my-annual");
  assert.equal(rule.key, "student_profile.annual_profile");

  for (const roleKey of ["student", "parent", "teacher", "subject_teacher"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["student_profile.annual_profile"]?.view, true, `Expected annual_profile view for ${roleKey}`);
  }
});

test("studentProfile router exposes GET /my-cv before /:resource and roles grant school_cv", () => {
  assert.equal(typeof studentProfileController.myCV, "function");
  const getPaths = studentProfileRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const cvIdx = getPaths.indexOf("/my-cv");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.ok(cvIdx !== -1, "Expected GET /my-cv");
  assert.ok(resourceIdx !== -1, "Expected GET /:resource");
  assert.ok(cvIdx < resourceIdx, "Expected GET /my-cv before GET /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/student-profile/my-cv");
  assert.ok(rule, "Expected RBAC allow rule for GET /api/student-profile/my-cv");
  assert.equal(rule.key, "student_profile.school_cv");

  for (const roleKey of ["student", "parent", "teacher", "subject_teacher"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["student_profile.school_cv"]?.view, true, `Expected school_cv view for ${roleKey}`);
  }
});

test("studentProfile router exposes GET /my-sports-report before /:resource and roles grant sports_profile", () => {
  assert.equal(typeof studentProfileController.mySportsReport, "function");
  const getPaths = studentProfileRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const sportsIdx = getPaths.indexOf("/my-sports-report");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.ok(sportsIdx !== -1, "Expected GET /my-sports-report");
  assert.ok(resourceIdx !== -1, "Expected GET /:resource");
  assert.ok(sportsIdx < resourceIdx, "Expected GET /my-sports-report before GET /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/student-profile/my-sports-report");
  assert.ok(rule, "Expected RBAC allow rule for GET /api/student-profile/my-sports-report");
  assert.equal(rule.key, "student_profile.sports_profile");

  for (const roleKey of ["student", "parent", "teacher", "subject_teacher"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["student_profile.sports_profile"]?.view, true, `Expected sports_profile view for ${roleKey}`);
  }
});

test("communication router exposes GET /my-notifications before /:resource and roles grant communicate.circular", () => {
  assert.equal(typeof communicationController.myNotifications, "function");
  const getPaths = communicationRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const notifIdx = getPaths.indexOf("/my-notifications");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.ok(notifIdx !== -1, "Expected GET /my-notifications");
  assert.ok(resourceIdx !== -1, "Expected GET /:resource");
  assert.ok(notifIdx < resourceIdx, "Expected GET /my-notifications before GET /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/communicate/my-notifications");
  assert.ok(rule, "Expected RBAC allow rule for GET /api/communicate/my-notifications");
  assert.equal(rule.key, "communicate.circular");

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["communicate.circular"]?.view, true, `Expected communicate.circular view for ${roleKey}`);
  }
});

test("communication router exposes /chat-support CRUD before /:resource and roles grant chat_support", () => {
  for (const fn of [
    "listMyChatTickets",
    "createMyChatTicket",
    "getMyChatTicket",
    "sendMyChatMessage",
    "updateMyChatTicketStatus",
  ]) {
    assert.equal(typeof communicationController[fn], "function", `Expected communicationController.${fn}`);
  }

  const getPaths = communicationRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const postPaths = communicationRouter.stack.filter((l) => l.route?.methods?.post).map((l) => l.route.path);
  const patchPaths = communicationRouter.stack.filter((l) => l.route?.methods?.patch).map((l) => l.route.path);
  assert.ok(getPaths.indexOf("/chat-support") < getPaths.indexOf("/:resource"), "GET /chat-support before /:resource");
  assert.ok(postPaths.indexOf("/chat-support") < postPaths.indexOf("/:resource"), "POST /chat-support before /:resource");
  assert.ok(patchPaths.indexOf("/chat-support/:id/status") < patchPaths.indexOf("/:resource/:id/status"), "PATCH /chat-support/:id/status before /:resource/:id/status");

  for (const [method, url] of [
    ["GET", "/api/communicate/chat-support"],
    ["GET", "/api/communicate/chat-support/507f1f77bcf86cd799439011"],
    ["POST", "/api/communicate/chat-support"],
    ["POST", "/api/communicate/chat-support/507f1f77bcf86cd799439011/messages"],
    ["PATCH", "/api/communicate/chat-support/507f1f77bcf86cd799439011/status"],
  ]) {
    const rule = resolveStudentApiPermission(method, url);
    assert.ok(rule, `Expected allow rule for ${method} ${url}`);
    assert.equal(rule.key, "communicate.chat_support");
  }

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["communicate.chat_support"]?.view, true, `Expected chat_support view for ${roleKey}`);
    assert.equal(perms["communicate.chat_support"]?.add, true, `Expected chat_support add for ${roleKey}`);
    assert.equal(perms["communicate.chat_support"]?.edit, true, `Expected chat_support edit for ${roleKey}`);
  }
});

test("communication router exposes /my-events and RSVP before /:resource and roles grant communicate.events", () => {
  assert.equal(typeof communicationController.myEvents, "function");
  assert.equal(typeof communicationController.rsvpMyEvent, "function");

  const getPaths = communicationRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const postPaths = communicationRouter.stack.filter((l) => l.route?.methods?.post).map((l) => l.route.path);
  assert.ok(getPaths.indexOf("/my-events") < getPaths.indexOf("/:resource"), "GET /my-events before /:resource");
  assert.ok(postPaths.indexOf("/my-events/:source/:id/rsvp") < postPaths.indexOf("/:resource"), "POST /my-events/:source/:id/rsvp before /:resource");

  const getRule = resolveStudentApiPermission("GET", "/api/communicate/my-events");
  assert.ok(getRule, "Expected allow rule for GET /api/communicate/my-events");
  assert.equal(getRule.key, "communicate.events");

  const postRule = resolveStudentApiPermission("POST", "/api/communicate/my-events/event/507f1f77bcf86cd799439011/rsvp");
  assert.ok(postRule, "Expected allow rule for POST /api/communicate/my-events/event/:id/rsvp");
  assert.equal(postRule.key, "communicate.events");

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["communicate.events"]?.view, true, `Expected communicate.events view for ${roleKey}`);
    assert.equal(perms["communicate.events"]?.add, true, `Expected communicate.events add for ${roleKey}`);
  }
});

test("communication router exposes GET /my-holidays before /:resource and roles grant communicate.holidays", () => {
  assert.equal(typeof communicationController.myHolidays, "function");
  const getPaths = communicationRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  assert.ok(getPaths.indexOf("/my-holidays") < getPaths.indexOf("/:resource"), "GET /my-holidays before /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/communicate/my-holidays");
  assert.ok(rule, "Expected allow rule for GET /api/communicate/my-holidays");
  assert.equal(rule.key, "communicate.holidays");

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["communicate.holidays"]?.view, true, `Expected communicate.holidays view for ${roleKey}`);
  }
});

test("communication router exposes GET /my-gallery before /:resource and roles grant communicate.gallery", () => {
  assert.equal(typeof communicationController.myGallery, "function");
  const getPaths = communicationRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  assert.ok(getPaths.indexOf("/my-gallery") < getPaths.indexOf("/:resource"), "GET /my-gallery before /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/communicate/my-gallery");
  assert.ok(rule, "Expected allow rule for GET /api/communicate/my-gallery");
  assert.equal(rule.key, "communicate.gallery");

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["communicate.gallery"]?.view, true, `Expected communicate.gallery view for ${roleKey}`);
  }
});

test("complaintBook router exposes /my routes before /:id and roles grant complaint_books", () => {
  for (const fn of ["myComplaints", "createMyComplaint", "deleteMyComplaint"]) {
    assert.equal(typeof complaintBookController[fn], "function", `Expected complaintBookController.${fn}`);
  }
  const delPaths = complaintBookRouter.stack.filter((l) => l.route?.methods?.delete).map((l) => l.route.path);
  assert.ok(delPaths.indexOf("/my/:id") !== -1, "Expected DELETE /my/:id");
  assert.ok(delPaths.indexOf("/my/:id") < delPaths.indexOf("/:id"), "DELETE /my/:id before /:id");

  for (const [method, url] of [
    ["GET", "/api/school-activity/complaint-books/my"],
    ["POST", "/api/school-activity/complaint-books/my"],
    ["DELETE", "/api/school-activity/complaint-books/my/507f1f77bcf86cd799439011"],
  ]) {
    const rule = resolveStudentApiPermission(method, url);
    assert.ok(rule, `Expected allow rule for ${method} ${url}`);
    assert.equal(rule.key, "school_activity.complaint_books");
  }

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["school_activity.complaint_books"]?.view, true, `Expected complaint_books view for ${roleKey}`);
    assert.equal(perms["school_activity.complaint_books"]?.add, true, `Expected complaint_books add for ${roleKey}`);
  }
});

test("studentBank router exposes GET /my-wallet before /:resource and roles grant student_bank.wallets", () => {
  assert.equal(typeof studentBankController.myWallet, "function");
  const getPaths = studentBankRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const walletIdx = getPaths.indexOf("/my-wallet");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.ok(walletIdx !== -1, "Expected GET /my-wallet");
  assert.ok(resourceIdx !== -1, "Expected GET /:resource");
  assert.ok(walletIdx < resourceIdx, "GET /my-wallet before /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/student-bank/my-wallet");
  assert.ok(rule, "Expected allow rule for GET /api/student-bank/my-wallet");
  assert.equal(rule.key, "student_bank.wallets");

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["student_bank.wallets"]?.view, true, `Expected student_bank.wallets view for ${roleKey}`);
  }
});

test("behaviour router exposes GET /my-dashboard before /:resource and roles grant behaviour.dashboard", () => {
  assert.equal(typeof behaviourController.getMyDashboard, "function");
  const getPaths = behaviourRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const myIdx = getPaths.indexOf("/my-dashboard");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.ok(myIdx !== -1, "Expected GET /my-dashboard");
  assert.ok(resourceIdx !== -1, "Expected GET /:resource");
  assert.ok(myIdx < resourceIdx, "GET /my-dashboard before /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/behaviour-resource/my-dashboard");
  assert.ok(rule, "Expected allow rule for GET /api/behaviour-resource/my-dashboard");
  assert.equal(rule.key, "behaviour.dashboard");

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["behaviour.dashboard"]?.view, true, `Expected behaviour.dashboard view for ${roleKey}`);
  }
});

test("behaviour router exposes GET /my-tickets before /:resource and roles grant behaviour.escalation_tickets", () => {
  assert.equal(typeof behaviourController.getMyTickets, "function");
  const getPaths = behaviourRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const myIdx = getPaths.indexOf("/my-tickets");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.ok(myIdx !== -1, "Expected GET /my-tickets");
  assert.ok(resourceIdx !== -1, "Expected GET /:resource");
  assert.ok(myIdx < resourceIdx, "GET /my-tickets before /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/behaviour-resource/my-tickets");
  assert.ok(rule, "Expected allow rule for GET /api/behaviour-resource/my-tickets");
  assert.equal(rule.key, "behaviour.escalation_tickets");

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["behaviour.escalation_tickets"]?.view, true, `Expected behaviour.escalation_tickets view for ${roleKey}`);
  }
});

test("communication router exposes GET /my-academic-calendar before /:resource and roles grant communicate.academic_calendar", () => {
  assert.equal(typeof communicationController.myAcademicCalendar, "function");
  const getPaths = communicationRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const calIdx = getPaths.indexOf("/my-academic-calendar");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.ok(calIdx !== -1, "Expected GET /my-academic-calendar");
  assert.ok(resourceIdx !== -1, "Expected GET /:resource");
  assert.ok(calIdx < resourceIdx, "GET /my-academic-calendar before /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/communicate/my-academic-calendar");
  assert.ok(rule, "Expected allow rule for GET /api/communicate/my-academic-calendar");
  assert.equal(rule.key, "communicate.academic_calendar");

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["communicate.academic_calendar"]?.view, true, `Expected communicate.academic_calendar view for ${roleKey}`);
  }
});

test("exam router exposes GET /my-results before /:resource and roles grant exam.report_card", () => {
  assert.equal(typeof examController.myResults, "function");
  const getPaths = examRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const myIdx = getPaths.indexOf("/my-results");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.ok(myIdx !== -1, "Expected GET /my-results");
  assert.ok(resourceIdx !== -1, "Expected GET /:resource");
  assert.ok(myIdx < resourceIdx, "GET /my-results before /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/exam/my-results");
  assert.ok(rule, "Expected allow rule for GET /api/exam/my-results");
  assert.equal(rule.key, "exam.report_card");

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["exam.report_card"]?.view, true, `Expected exam.report_card view for ${roleKey}`);
  }
});

test("homework router exposes GET /my and POST /my/submit before /:id and roles grant communicate.homework", () => {
  assert.equal(typeof homeworkController.getMyHomework, "function");
  assert.equal(typeof homeworkController.submitMyHomework, "function");
  const getPaths = homeworkRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const myIdx = getPaths.indexOf("/my");
  const idIdx = getPaths.indexOf("/:id");
  assert.ok(myIdx !== -1, "Expected GET /my");
  assert.ok(idIdx !== -1, "Expected GET /:id");
  assert.ok(myIdx < idIdx, "GET /my before /:id");

  const postPaths = homeworkRouter.stack.filter((l) => l.route?.methods?.post).map((l) => l.route.path);
  assert.ok(postPaths.includes("/my/submit"), "Expected POST /my/submit");

  const getRule = resolveStudentApiPermission("GET", "/api/homework/my");
  assert.ok(getRule, "Expected allow rule for GET /api/homework/my");
  assert.equal(getRule.key, "communicate.homework");

  const postRule = resolveStudentApiPermission("POST", "/api/homework/my/submit");
  assert.ok(postRule, "Expected allow rule for POST /api/homework/my/submit");
  assert.equal(postRule.key, "communicate.homework");

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["communicate.homework"]?.view, true, `Expected communicate.homework view for ${roleKey}`);
  }
});

test("studentTimetable router exposes GET /my before /:classId and roles grant academics.student_timetable", () => {
  assert.equal(typeof studentTimetableController.getMyTimetable, "function");
  const getPaths = studentTimetableRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const myIdx = getPaths.indexOf("/my");
  const classIdx = getPaths.indexOf("/:classId");
  assert.ok(myIdx !== -1, "Expected GET /my");
  assert.ok(classIdx !== -1, "Expected GET /:classId");
  assert.ok(myIdx < classIdx, "GET /my before /:classId");

  const rule = resolveStudentApiPermission("GET", "/api/student-timetable/my");
  assert.ok(rule, "Expected allow rule for GET /api/student-timetable/my");
  assert.equal(rule.key, "academics.student_timetable");

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["academics.student_timetable"]?.view, true, `Expected academics.student_timetable view for ${roleKey}`);
  }
});

test("exam router exposes GET /my-tests before /:resource and roles grant exam.online_exam", () => {
  assert.equal(typeof testAssignmentController.myTests, "function");
  const getPaths = examRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const myIdx = getPaths.indexOf("/my-tests");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.ok(myIdx !== -1, "Expected GET /my-tests");
  assert.ok(resourceIdx !== -1, "Expected GET /:resource");
  assert.ok(myIdx < resourceIdx, "GET /my-tests before /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/exam/my-tests");
  assert.ok(rule, "Expected allow rule for GET /api/exam/my-tests");
  assert.equal(rule.key, "exam.online_exam");

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["exam.online_exam"]?.view, true, `Expected exam.online_exam view for ${roleKey}`);
  }
  const studentPerms = buildDefaultPermissionsForRole("student");
  assert.equal(Boolean(studentPerms["exam.test_assignment"]?.view), false, "Expected duplicate exam.test_assignment removed for student");
});

test("exam router exposes GET /my-schedule before /:resource and roles grant exam.schedule", () => {
  assert.equal(typeof examController.myExamSchedule, "function");
  const getPaths = examRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const myIdx = getPaths.indexOf("/my-schedule");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.ok(myIdx !== -1, "Expected GET /my-schedule");
  assert.ok(resourceIdx !== -1, "Expected GET /:resource");
  assert.ok(myIdx < resourceIdx, "GET /my-schedule before /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/exam/my-schedule");
  assert.ok(rule, "Expected allow rule for GET /api/exam/my-schedule");
  assert.equal(rule.key, "exam.schedule");

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["exam.schedule"]?.view, true, `Expected exam.schedule view for ${roleKey}`);
  }
});

test("academicContent router exposes GET /my-syllabus before /:resource and roles grant upload_content", () => {
  assert.equal(typeof academicContentController.mySyllabus, "function");
  const getPaths = academicContentRouter.stack.filter((l) => l.route?.methods?.get).map((l) => l.route.path);
  const myIdx = getPaths.indexOf("/my-syllabus");
  const resourceIdx = getPaths.indexOf("/:resource");
  assert.ok(myIdx !== -1, "Expected GET /my-syllabus");
  assert.ok(resourceIdx !== -1, "Expected GET /:resource");
  assert.ok(myIdx < resourceIdx, "GET /my-syllabus before /:resource");

  const rule = resolveStudentApiPermission("GET", "/api/academic-content-resource/my-syllabus");
  assert.ok(rule, "Expected allow rule for GET /api/academic-content-resource/my-syllabus");
  assert.equal(rule.key, "curriculum_planning.resource_library");

  for (const roleKey of ["student", "parent"]) {
    const perms = buildDefaultPermissionsForRole(roleKey);
    assert.equal(perms["curriculum_planning.resource_library"]?.view, true, `Expected resource_library view for ${roleKey}`);
  }
});

test("student role removes all 8 requested sidebar items while keeping core endpoints accessible", () => {
  const perms = buildDefaultPermissionsForRole("student");
  const removed = [
    "student_info.leave_records",
    "exam.hall_ticket",
    "exam.marks_report",
    "exam.test_assignment",
    "student_bank.transactions",
    "library.book_list",
    "academic_content.upload_content",
    "behaviour.my_escalations",
  ];
  for (const key of removed) {
    assert.equal(Boolean(perms[key]?.view), false, `Expected ${key} removed for student`);
  }

  // Kept essentials continue working
  assert.equal(perms["student_info.leave_apply"]?.view, true);
  assert.equal(perms["exam.online_exam"]?.view, true);
  assert.equal(perms["exam.report_card"]?.view, true);
  assert.equal(perms["exam.schedule"]?.view, true);
  assert.equal(perms["student_bank.wallets"]?.view, true);
  assert.equal(perms["curriculum_planning.resource_library"]?.view, true);
  assert.equal(perms["behaviour.dashboard"]?.view, true);
  assert.equal(perms["behaviour.escalation_tickets"]?.view, true);

  // API rules remain usable without removed keys
  assert.equal(resolveStudentApiPermission("GET", "/api/student-info/student-leave/records")?.key, "student_info.leave_apply");
  assert.equal(resolveStudentApiPermission("GET", "/api/academic-content-resource/my-syllabus")?.key, "curriculum_planning.resource_library");
});
