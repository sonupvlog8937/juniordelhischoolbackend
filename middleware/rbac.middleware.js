const { RBAC_CATALOG, PERMISSION_ACTIONS } = require("../config/rbacCatalog");
const Role = require("../model/rbac/Role.model");
const RolePermission = require("../model/rbac/RolePermission.model");
const UserRoleAssignment = require("../model/rbac/UserRoleAssignment.model");
const AuditLog = require("../model/rbac/AuditLog.model");
const { seedSchoolRbac } = require("../services/rbacSeed.service");

const LEGACY_ROLE_MAP = {
  SUPERADMIN: "super_admin",
  SUPER_ADMIN: "super_admin",
  SCHOOL: "school_admin",
  ADMIN: "school_admin",
  VICEADMIN: "vice_principal",
  VICE_ADMIN: "vice_principal",
  TEACHER: "teacher",
  ACCOUNTANT: "accountant",
  RECEPTIONIST: "receptionist",
  LIBRARIAN: "librarian",
  PARENT: "parent",
  STUDENT: "student",
};

const METHOD_TO_ACTION = {
  GET: "view",
  HEAD: "view",
  POST: "add",
  PUT: "edit",
  PATCH: "edit",
  DELETE: "delete",
};

const API_PREFIX_RULES = (() => {
  const rules = [];
  for (const mod of RBAC_CATALOG) {
    for (const prefix of mod.apiPrefixes || []) {
      rules.push({ prefix, moduleKey: mod.moduleKey });
    }
  }
  return rules.sort((a, b) => b.prefix.length - a.prefix.length);
})();

const STUDENT_API_RULES = [
  { method: "GET", path: /^\/api\/rbac\/my-permissions$/, contextOnly: true },
  { method: "GET", path: /^\/api\/school\/fetch-single$/, contextOnly: true },
  { method: "GET", path: /^\/api\/master-configuration\/.+$/, contextOnly: true },
  { method: "GET", path: /^\/api\/my-profile$/, contextOnly: true },
  { method: "PUT", path: /^\/api\/my-profile$/, contextOnly: true },
  { method: "POST", path: /^\/api\/my-profile\/leave$/, key: "student_info.leave_apply", action: "add" },
  { method: "DELETE", path: /^\/api\/my-profile\/leave\/[^/]+$/, key: "student_info.leave_apply", action: "add" },
  { method: "GET", path: /^\/api\/dashboard\/student-dashboard$/, contextOnly: true },
  { method: "GET", path: /^\/api\/dashboard\/staff-dashboard$/, contextOnly: true },
  { method: "GET", path: /^\/api\/dashboard\/staff-overview$/, contextOnly: true },
  { method: "GET", path: /^\/api\/dashboard\/staff-attendance$/, contextOnly: true },
  { method: "GET", path: /^\/api\/dashboard\/upcoming-events$/, contextOnly: true },
  { method: "GET", path: /^\/api\/dashboard\/upcoming-holidays$/, contextOnly: true },
  { method: "GET", path: /^\/api\/dashboard\/notices$/, contextOnly: true },
  { method: "GET", path: /^\/api\/dashboard\/recent-notices$/, contextOnly: true },
  { method: "GET", path: /^\/api\/student\/dashboard$/, key: "dashboards.dashboard", action: "view" },
  { method: "GET", path: /^\/api\/student\/fetch-own$/, key: "student_profile.all_entries", action: "view" },
  { method: "GET", path: /^\/api\/student\/fetch-single\/[^/]+$/, key: "student_profile.all_entries", action: "view" },
  { method: "GET", path: /^\/api\/homework\/all$/, key: "communicate.homework", action: "view" },
  { method: "GET", path: /^\/api\/homework\/my$/, key: "communicate.homework", action: "view" },
  { method: "POST", path: /^\/api\/homework\/my\/submit$/, key: "communicate.homework", action: "add" },
  { method: "GET", path: /^\/api\/homework\/[^/]+$/, key: "communicate.homework", action: "view" },
  { method: "POST", path: /^\/api\/homework\/submit$/, key: "communicate.homework", action: "add" },
  { method: "POST", path: /^\/api\/leave\/apply$/, key: "student_info.leave_apply", action: "add" },
  { method: "GET", path: /^\/api\/leave\/my$/, key: "student_info.leave_records", action: "view" },
  { method: "POST", path: /^\/api\/student-info\/student-leave\/apply$/, key: "student_info.leave_apply", action: "add" },
  { method: "DELETE", path: /^\/api\/student-info\/student-leave\/[^/]+$/, key: "student_info.leave_apply", action: "add" },
  { method: "GET", path: /^\/api\/student-info\/student-leave\/records$/, key: "student_info.leave_apply", action: "view" },
  { method: "GET", path: /^\/api\/student-info\/dropdowns\/classes$/, key: "student_info.attendance", action: "view" },
  { method: "GET", path: /^\/api\/student-info\/dropdowns\/students$/, key: "student_info.leave_apply", action: "view" },
  { method: "GET", path: /^\/api\/student-info\/(student-leave\/quotas|leave-quota\/usage)$/, key: "student_info.leave_apply", action: "view" },
  { method: "GET", path: /^\/api\/notices\/fetch\/student$/, key: "communicate.circular", action: "view" },
  { method: "GET", path: /^\/api\/campus-feed\/?$/, key: "campus_feed.feed", action: "view" },
  { method: "GET", path: /^\/api\/events\/?$/, key: "communicate.events", action: "view" },
  { method: "GET", path: /^\/api\/events\/upcoming$/, key: "communicate.events", action: "view" },
  { method: "GET", path: /^\/api\/events\/[^/]+$/, key: "communicate.events", action: "view" },
  { method: "POST", path: /^\/api\/events\/[^/]+\/rsvp$/, key: "communicate.events", action: "add" },
  { method: "GET", path: /^\/api\/communicate\/homework$/, key: "communicate.homework", action: "view" },
  { method: "GET", path: /^\/api\/communicate\/events(\/[^/]+)?$/, key: "communicate.events", action: "view" },
  { method: "GET", path: /^\/api\/communicate\/my-events$/, key: "communicate.events", action: "view" },
  { method: "POST", path: /^\/api\/communicate\/my-events\/(event|communication)\/[^/]+\/rsvp$/, key: "communicate.events", action: "add" },
  { method: "GET", path: /^\/api\/communicate\/holidays$/, key: "communicate.holidays", action: "view" },
  { method: "GET", path: /^\/api\/communicate\/my-holidays$/, key: "communicate.holidays", action: "view" },
  { method: "GET", path: /^\/api\/communicate\/circular(\/options)?$/, key: "communicate.circular", action: "view" },
  { method: "GET", path: /^\/api\/communicate\/my-notifications$/, key: "communicate.circular", action: "view" },
  { method: "GET", path: /^\/api\/communicate\/chat-support(\/[^/]+)?$/, key: "communicate.chat_support", action: "view" },
  { method: "POST", path: /^\/api\/communicate\/chat-support$/, key: "communicate.chat_support", action: "add" },
  { method: "POST", path: /^\/api\/communicate\/chat-support\/[^/]+\/messages$/, key: "communicate.chat_support", action: "add" },
  { method: "PATCH", path: /^\/api\/communicate\/chat-support\/[^/]+\/status$/, key: "communicate.chat_support", action: "edit" },
  { method: "GET", path: /^\/api\/communicate\/(academic-calendar|gallery|birthdays|stats)$/, key: "communicate.circular", action: "view" },
  { method: "GET", path: /^\/api\/communicate\/my-gallery$/, key: "communicate.gallery", action: "view" },
  { method: "GET", path: /^\/api\/communicate\/my-academic-calendar$/, key: "communicate.academic_calendar", action: "view" },
  { method: "GET", path: /^\/api\/attendance\/sheet$/, key: "student_info.attendance", action: "view" },
  { method: "GET", path: /^\/api\/attendance\/my-monthly$/, key: "student_info.attendance", action: "view" },
  { method: "GET", path: /^\/api\/attendance\/[^/]+$/, key: "student_info.attendance", action: "view" },
  { method: "GET", path: /^\/api\/examination\/fetch-class\/[^/]+$/, key: "exam.schedule", action: "view" },
  { method: "GET", path: /^\/api\/exam\/(options|summary|terms|system|grading-system|students)$/, key: "exam.schedule", action: "view" },
  { method: "GET", path: /^\/api\/exam\/(schedule|hall-ticket|hall-ticket\/students)$/, key: "exam.schedule", action: "view" },
  { method: "GET", path: /^\/api\/exam\/my-schedule$/, key: "exam.schedule", action: "view" },
  { method: "GET", path: /^\/api\/exam\/(online-exam|questions|test-assignments|test-assignments\/[^/]+)$/, key: "exam.online_exam", action: "view" },
  { method: "GET", path: /^\/api\/exam\/my-tests$/, key: "exam.online_exam", action: "view" },
  { method: "GET", path: /^\/api\/exam\/(report-card|report-card-config|report-card-data|marks|marks-report|co-scholastic-marks|subject-remarks|subject-remarks-all)$/, key: "exam.report_card", action: "view" },
  { method: "GET", path: /^\/api\/exam\/my-results$/, key: "exam.report_card", action: "view" },
  { method: "GET", path: /^\/api\/student-timetable\/my$/, key: "academics.student_timetable", action: "view" },
  { method: "GET", path: /^\/api\/student-timetable\/(options|[^/]+)$/, key: "academics.student_timetable", action: "view" },
  { method: "GET", path: /^\/api\/timetable-resource\/active-timetable$/, key: "timetable.view_active", action: "view" },
  { method: "GET", path: /^\/api\/student-fee\/(overview|summary|options|resources)$/, key: "student_fee.overview", action: "view" },
  { method: "GET", path: /^\/api\/student-fee\/my-fees$/, key: "student_fee.overview", action: "view" },
  { method: "GET", path: /^\/api\/student-fee\/payment\/(student\/[^/]+|search-receipts)$/, key: "student_fee.overview", action: "view" },
  { method: "GET", path: /^\/api\/student-fee\/(student-dues\/search|demand-notice\/search)$/, key: "student_fee.overview", action: "view" },
  { method: "GET", path: /^\/api\/curriculum-planning\/(resource-library|curriculum-maps|options\/curriculum-maps)$/, key: "curriculum_planning.resource_library", action: "view" },
  { method: "GET", path: /^\/api\/student-profile\/my-entries$/, key: "student_profile.all_entries", action: "view" },
  { method: "POST", path: /^\/api\/student-profile\/my-entries$/, key: "student_profile.all_entries", action: "add" },
  { method: "PUT", path: /^\/api\/student-profile\/my-entries\/[^/]+$/, key: "student_profile.all_entries", action: "edit" },
  { method: "DELETE", path: /^\/api\/student-profile\/my-entries\/[^/]+$/, key: "student_profile.all_entries", action: "delete" },
  { method: "GET", path: /^\/api\/student-profile\/my-annual$/, key: "student_profile.annual_profile", action: "view" },
  { method: "GET", path: /^\/api\/student-profile\/my-cv$/, key: "student_profile.school_cv", action: "view" },
  { method: "GET", path: /^\/api\/student-profile\/my-sports-report$/, key: "student_profile.sports_profile", action: "view" },
  { method: "GET", path: /^\/api\/school-activity\/complaint-books\/my$/, key: "school_activity.complaint_books", action: "view" },
  { method: "POST", path: /^\/api\/school-activity\/complaint-books\/my$/, key: "school_activity.complaint_books", action: "add" },
  { method: "DELETE", path: /^\/api\/school-activity\/complaint-books\/my\/[^/]+$/, key: "school_activity.complaint_books", action: "add" },
  { method: "GET", path: /^\/api\/student-bank\/my-wallet$/, key: "student_bank.wallets", action: "view" },
  { method: "GET", path: /^\/api\/behaviour-resource\/my-dashboard$/, key: "behaviour.dashboard", action: "view" },
  { method: "GET", path: /^\/api\/behaviour-resource\/my-tickets$/, key: "behaviour.escalation_tickets", action: "view" },
  { method: "GET", path: /^\/api\/library\/book\/all$/, key: "library.book_list", action: "view" },
  { method: "GET", path: /^\/api\/library\/book\/[^/]+$/, key: "library.book_list", action: "view" },
  { method: "GET", path: /^\/api\/academic-content-resource\/my-syllabus$/, key: "curriculum_planning.resource_library", action: "view" },
  { method: "GET", path: /^\/api\/study-material\/all$/, key: "academic_content.upload_content", action: "view" },
  { method: "GET", path: /^\/api\/study-material\/[^/]+$/, key: "academic_content.upload_content", action: "view" },
  { method: "POST", path: /^\/api\/study-material\/[^/]+\/download$/, key: "academic_content.upload_content", action: "export" },
];

function resolveStudentApiPermission(method, originalUrl = "") {
  const pathOnly = String(originalUrl || "").split("?")[0].toLowerCase();
  return STUDENT_API_RULES.find(
    (rule) => rule.method === String(method || "").toUpperCase() && rule.path.test(pathOnly)
  ) || null;
}

const getSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id || null;
const getUserId = (req) => String(req.user?.id || req.user?._id || "");

const emptyActions = () =>
  PERMISSION_ACTIONS.reduce((acc, a) => {
    acc[a] = false;
    return acc;
  }, {});

async function recordAuditLog({
  school,
  req,
  action,
  module,
  targetType = "",
  targetId = "",
  summary,
  details = {},
}) {
  try {
    if (!school) return;
    await AuditLog.create({
      school,
      actorId: getUserId(req),
      actorName: String(
        req.user?.owner_name || req.user?.name || req.user?.username || req.user?.email || "USER"
      ).trim(),
      actorRole: String(req.user?.role || "").trim(),
      action,
      module,
      targetType,
      targetId: String(targetId || ""),
      summary,
      details,
      ipAddress: req.ip || req.headers["x-forwarded-for"] || "",
    });
  } catch (err) {
    console.error("AuditLog write failed:", err.message);
  }
}

async function resolveUserRbac(req) {
  if (req.rbac) return req.rbac;

  const school = getSchoolId(req);
  const userId = getUserId(req);
  const userEmail = String(req.user?.email || "").trim().toLowerCase();

  if (!school || !userId) {
    return null;
  }

  // Ensure default 28 roles & permissions exist for this school
  const roleCount = await Role.countDocuments({ school });
  if (roleCount === 0) {
    await seedSchoolRbac(school, userId);
  }

  const assignmentQuery = {
    school,
    active: true,
    $or: [{ userId }],
  };
  if (userEmail) {
    assignmentQuery.$or.push({ userEmail });
  }

  const assignment = await UserRoleAssignment.findOne(assignmentQuery).lean();

  let roleKeys = [];
  let scope = {
    assignedClassIds: [],
    assignedSections: [],
    assignedSubjects: [],
    studentIds: [],
  };

  const portalUpper = String(req.user?.portalRole || "").trim().toUpperCase();
  if (portalUpper === "STUDENT" || portalUpper === "PARENT") {
    roleKeys = [portalUpper === "STUDENT" ? "student" : "parent"];
    if (assignment) {
      scope = {
        assignedClassIds: assignment.assignedClassIds || [],
        assignedSections: assignment.assignedSections || [],
        assignedSubjects: assignment.assignedSubjects || [],
        studentIds: assignment.studentIds || [],
      };
    }
  } else if (assignment && Array.isArray(assignment.roleKeys) && assignment.roleKeys.length > 0) {
    roleKeys = assignment.roleKeys;
    scope = {
      assignedClassIds: assignment.assignedClassIds || [],
      assignedSections: assignment.assignedSections || [],
      assignedSubjects: assignment.assignedSubjects || [],
      studentIds: assignment.studentIds || [],
    };
  } else if (Array.isArray(req.user?.rbacRoleKeys) && req.user.rbacRoleKeys.length > 0) {
    roleKeys = req.user.rbacRoleKeys;
  } else {
    const legacyUpper = String(req.user?.role || "TEACHER").trim().toUpperCase();
    const mappedKey = LEGACY_ROLE_MAP[legacyUpper] || "teacher";
    roleKeys = [mappedKey];
  }

  const roleDocs = await Role.find({
    school,
    key: { $in: roleKeys },
    active: true,
  }).lean();

  const isSuperAdmin = roleDocs.some((r) => r.isSuperAdmin || r.key === "super_admin");
  const effectiveRoleIds = roleDocs.map((r) => r._id);

  const permRows = effectiveRoleIds.length
    ? await RolePermission.find({
        school,
        role: { $in: effectiveRoleIds },
      }).lean()
    : [];

  const permissions = {};
  const moduleActions = {};

  if (isSuperAdmin) {
    for (const mod of RBAC_CATALOG) {
      moduleActions[mod.moduleKey] = emptyActions();
      for (const a of PERMISSION_ACTIONS) moduleActions[mod.moduleKey][a] = true;
      for (const sub of mod.submodules) {
        permissions[sub.key] = { ...moduleActions[mod.moduleKey] };
      }
    }
  } else {
    for (const row of permRows) {
      const subKey = row.submoduleKey;
      const modKey = row.moduleKey;
      if (!permissions[subKey]) permissions[subKey] = emptyActions();
      if (!moduleActions[modKey]) moduleActions[modKey] = emptyActions();

      for (const a of PERMISSION_ACTIONS) {
        if (row.actions?.[a]) {
          permissions[subKey][a] = true;
          moduleActions[modKey][a] = true;
        }
      }
    }
  }

  req.rbac = {
    schoolId: String(school),
    userId,
    roleKeys,
    roles: roleDocs.map((r) => ({ _id: String(r._id), key: r.key, name: r.name, isSuperAdmin: r.isSuperAdmin })),
    isSuperAdmin,
    permissions,
    moduleActions,
    scope,
  };

  return req.rbac;
}

function hasRbacAction(rbac, targetKey, action = "view") {
  if (!rbac) return false;
  if (rbac.isSuperAdmin) return true;
  if (rbac.permissions?.[targetKey]?.[action]) return true;
  if (rbac.moduleActions?.[targetKey]?.[action]) return true;
  return false;
}

function requirePermission(targetKey, explicitAction = null) {
  return async (req, res, next) => {
    try {
      const rbac = await resolveUserRbac(req);
      if (!rbac) {
        return res.status(401).json({ success: false, message: "Unauthorized" });
      }
      const action = explicitAction || METHOD_TO_ACTION[req.method] || "view";
      if (!hasRbacAction(rbac, targetKey, action)) {
        return res.status(403).json({
          success: false,
          message: `Access denied: missing '${action}' permission for '${targetKey}'`,
        });
      }
      return next();
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "RBAC verification failed",
        error: error.message,
      });
    }
  };
}

function resolveModuleKeyFromPath(originalUrl = "") {
  const pathOnly = String(originalUrl || "").split("?")[0].toLowerCase();
  for (const rule of API_PREFIX_RULES) {
    if (pathOnly.startsWith(rule.prefix.toLowerCase())) {
      return rule.moduleKey;
    }
  }
  return null;
}

function enforceApiRbac(req, res, next) {
  const pathOnly = String(req.originalUrl || "").split("?")[0].toLowerCase();
  if (String(req.user?.role || "").toUpperCase() === "STUDENT") {
    const permission = resolveStudentApiPermission(req.method, pathOnly);
    if (!permission) {
      return res.status(403).json({
        success: false,
        message: "Access denied: this API is not available to the Student role",
      });
    }
    if (permission.contextOnly) return next();
    return requirePermission(permission.key, permission.action)(req, res, next);
  }

  // Public / auth / self-service endpoints bypass module gate
  if (
    !pathOnly.startsWith("/api/") ||
    pathOnly.startsWith("/api/auth") ||
    pathOnly.startsWith("/api/public") ||
    pathOnly.startsWith("/api/rbac/my-permissions") ||
    pathOnly.startsWith("/api/my-profile") ||
    pathOnly.startsWith("/api/master-config/all-settings") ||
    pathOnly.startsWith("/api/school/login") ||
    pathOnly.startsWith("/api/school/register") ||
    pathOnly.startsWith("/api/teacher/login") ||
    pathOnly.startsWith("/api/student/login")
  ) {
    return next();
  }

  // Only enforce when authMiddleware has populated req.user
  if (!req.user) {
    return next();
  }

  const moduleKey = resolveModuleKeyFromPath(pathOnly);
  if (!moduleKey) {
    return next();
  }

  return requirePermission(moduleKey)(req, res, next);
}

module.exports = {
  resolveUserRbac,
  hasRbacAction,
  requirePermission,
  enforceApiRbac,
  recordAuditLog,
  resolveStudentApiPermission,
};
