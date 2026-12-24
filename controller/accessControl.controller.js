const AccessControlResource = require("../model/accessControlResource.model");
const HumanResource = require("../model/humanResource.model");
const genericController = require("./genericResource.controller");

const getSchoolId = (req) => req.user?.schoolId || req.user?.school || null;
const getActorLabel = (req) =>
  String(req.user?.name || req.user?.username || req.user?.role || "OWNER").toUpperCase();

const DEFAULT_ROLES = [
  { key: "school", code: "1", label: "1 — School Admin", name: "School Admin" },
  { key: "viceadmin", code: "2", label: "2 — Vice Admin", name: "Vice Admin" },
  { key: "teacher", code: "3", label: "3 — teacher", name: "teacher" },
  { key: "accountant", code: "4", label: "4 — Accountant", name: "Accountant" },
  { key: "receptionist", code: "5", label: "5 — Receptionist", name: "Receptionist" },
];

const PORTAL_DEFAULT_MODULES = [
  { navId: "student-dashboard", label: "Dashboard", level: "Item", parent: "student-portal", route: "/student/dashboard" },
  { navId: "student-attendance", label: "Attendance", level: "Item", parent: "student-portal", route: "/student/attendance" },
  { navId: "student-homework", label: "Homework", level: "Item", parent: "student-portal", route: "/student/homework" },
  { navId: "student-timetable", label: "Timetable", level: "Item", parent: "student-portal", route: "/student/timetable" },
  { navId: "student-fees", label: "Fee Details", level: "Item", parent: "student-portal", route: "/student/fees" },
  { navId: "student-exams", label: "Exams & Results", level: "Item", parent: "student-portal", route: "/student/exams" },
  { navId: "student-library", label: "Library", level: "Item", parent: "student-portal", route: "/student/library" },
  { navId: "student-transport", label: "Transport", level: "Item", parent: "student-portal", route: "/student/transport" },
  { navId: "student-notice", label: "Notices & Events", level: "Item", parent: "student-portal", route: "/student/notices" },
  { navId: "student-behaviour", label: "Behaviour", level: "Item", parent: "student-portal", route: "/student/behaviour" },
];

const logAudit = async (school, action, moduleName, subject, by, createdBy) => {
  await AccessControlResource.create({
    school,
    resource: "audit-log",
    data: {
      when: new Date().toISOString(),
      action,
      module: moduleName,
      subject,
      by,
    },
    status: "Active",
    createdBy: createdBy || null,
  });
};

module.exports = {
  list: genericController.list("accessControl"),
  create: genericController.create("accessControl"),
  update: genericController.update("accessControl"),
  remove: genericController.remove("accessControl"),

  getBootstrap: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const [
        rolesDocs,
        rolePermDocs,
        userOverrideDocs,
        portalPermDocs,
        modulesDocs,
        staffRecords,
      ] = await Promise.all([
        AccessControlResource.find({ school, resource: "roles" }).lean(),
        AccessControlResource.find({ school, resource: "role-permissions" }).lean(),
        AccessControlResource.find({ school, resource: "user-overrides" }).lean(),
        AccessControlResource.find({ school, resource: "portal-permissions" }).lean(),
        AccessControlResource.find({ school, resource: "modules" }).sort({ "data.order": 1, createdAt: 1 }).lean(),
        HumanResource.find({ school, resource: "add-staff" }).lean(),
      ]);

      const roles = rolesDocs.length
        ? rolesDocs.map((r) => r.data)
        : DEFAULT_ROLES;

      const rolePermissions = {};
      rolePermDocs.forEach((doc) => {
        if (doc.data?.roleKey) {
          rolePermissions[doc.data.roleKey] = doc.data.permissions || {};
        }
      });

      const userOverrides = {};
      userOverrideDocs.forEach((doc) => {
        if (doc.data?.userId) {
          userOverrides[doc.data.userId] = doc.data.permissions || {};
        }
      });

      const portalPermissions = {};
      portalPermDocs.forEach((doc) => {
        if (doc.data?.portalRole) {
          portalPermissions[doc.data.portalRole] = doc.data.permissions || {};
        }
      });

      const users = staffRecords
        .map((s) => {
          const d = s.data || {};
          const name = String(
            d.name || `${d.firstName || ""} ${d.lastName || ""}`.trim() || d.staffName || ""
          ).trim();
          if (!name) return null;
          const roleName = String(d.designation || d.role || "teacher").trim();
          return {
            _id: String(s._id),
            name,
            role: roleName,
            roleKey: roleName.toLowerCase().includes("principal") || roleName.toLowerCase().includes("admin")
              ? "viceadmin"
              : "teacher",
          };
        })
        .filter(Boolean)
        .sort((a, b) => a.name.localeCompare(b.name));

      const syncedModules = modulesDocs.map((m) => m.data);

      return res.json({
        success: true,
        data: {
          roles,
          rolePermissions,
          userOverrides,
          portalPermissions,
          syncedModules,
          portalModules: PORTAL_DEFAULT_MODULES,
          users,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load access control configuration",
        error: error.message,
      });
    }
  },

  seedRoles: async (req, res) => {
    try {
      const school = getSchoolId(req);
      await AccessControlResource.deleteMany({ school, resource: "roles" });
      await AccessControlResource.insertMany(
        DEFAULT_ROLES.map((role) => ({
          school,
          resource: "roles",
          data: role,
          status: "Active",
          createdBy: req.user?.id || req.user?._id || null,
        }))
      );

      await logAudit(
        school,
        "create",
        "roles",
        `seeded ${DEFAULT_ROLES.length} roles`,
        getActorLabel(req),
        req.user?.id || req.user?._id
      );

      return res.json({
        success: true,
        data: DEFAULT_ROLES,
        message: "Roles seeded from menu successfully",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to seed roles",
        error: error.message,
      });
    }
  },

  syncModules: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const modules = Array.isArray(req.body?.modules) ? req.body.modules : [];
      if (!modules.length) {
        return res.status(400).json({ success: false, message: "No modules provided to sync" });
      }

      await AccessControlResource.deleteMany({ school, resource: "modules" });
      await AccessControlResource.insertMany(
        modules.map((mod, idx) => ({
          school,
          resource: "modules",
          data: { ...mod, order: idx },
          status: "Active",
          createdBy: req.user?.id || req.user?._id || null,
        }))
      );

      await logAudit(
        school,
        "create",
        "navigation-registry",
        `${modules.length} modules synced`,
        getActorLabel(req),
        req.user?.id || req.user?._id
      );

      return res.json({
        success: true,
        data: modules,
        message: `Synced ${modules.length} modules from navigation`,
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to sync modules",
        error: error.message,
      });
    }
  },

  saveRolePermissions: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { roleKey, roleLabel, permissions = {} } = req.body || {};
      if (!roleKey) {
        return res.status(400).json({ success: false, message: "Role is required" });
      }

      const existing = await AccessControlResource.findOne({
        school,
        resource: "role-permissions",
        "data.roleKey": roleKey,
      }).lean();

      await AccessControlResource.findOneAndUpdate(
        { school, resource: "role-permissions", "data.roleKey": roleKey },
        {
          school,
          resource: "role-permissions",
          data: { roleKey, roleLabel: roleLabel || roleKey, permissions },
          status: "Active",
          createdBy: req.user?.id || req.user?._id || null,
        },
        { upsert: true, new: true }
      );

      const changedModule = Object.keys(permissions)[0] || "role-access";
      await logAudit(
        school,
        existing ? "update" : "create",
        changedModule,
        `role = ${roleLabel || roleKey}`,
        getActorLabel(req),
        req.user?.id || req.user?._id
      );

      return res.json({
        success: true,
        data: { roleKey, permissions },
        message: "Role permissions saved successfully",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to save role permissions",
        error: error.message,
      });
    }
  },

  saveUserOverrides: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { userId, userName, permissions = {} } = req.body || {};
      if (!userId) {
        return res.status(400).json({ success: false, message: "User is required" });
      }

      const existing = await AccessControlResource.findOne({
        school,
        resource: "user-overrides",
        "data.userId": userId,
      }).lean();

      await AccessControlResource.findOneAndUpdate(
        { school, resource: "user-overrides", "data.userId": userId },
        {
          school,
          resource: "user-overrides",
          data: { userId, userName: userName || userId, permissions },
          status: "Active",
          createdBy: req.user?.id || req.user?._id || null,
        },
        { upsert: true, new: true }
      );

      await logAudit(
        school,
        existing ? "update" : "create",
        "user-overrides",
        `user = ${userName || userId}`,
        getActorLabel(req),
        req.user?.id || req.user?._id
      );

      return res.json({
        success: true,
        data: { userId, permissions },
        message: "User overrides saved successfully",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to save user overrides",
        error: error.message,
      });
    }
  },

  savePortalPermissions: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { portalRole, permissions = {} } = req.body || {};
      if (!["Student", "Parent"].includes(portalRole)) {
        return res.status(400).json({ success: false, message: "Select Student or Parent" });
      }

      const existing = await AccessControlResource.findOne({
        school,
        resource: "portal-permissions",
        "data.portalRole": portalRole,
      }).lean();

      await AccessControlResource.findOneAndUpdate(
        { school, resource: "portal-permissions", "data.portalRole": portalRole },
        {
          school,
          resource: "portal-permissions",
          data: { portalRole, permissions },
          status: "Active",
          createdBy: req.user?.id || req.user?._id || null,
        },
        { upsert: true, new: true }
      );

      await logAudit(
        school,
        existing ? "update" : "create",
        "portal-menu",
        `role = ${portalRole}`,
        getActorLabel(req),
        req.user?.id || req.user?._id
      );

      return res.json({
        success: true,
        data: { portalRole, permissions },
        message: `${portalRole} menu access saved successfully`,
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to save portal permissions",
        error: error.message,
      });
    }
  },

  getAuditLogs: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 15));

      const [total, logs] = await Promise.all([
        AccessControlResource.countDocuments({ school, resource: "audit-log" }),
        AccessControlResource.find({ school, resource: "audit-log" })
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
      ]);

      return res.json({
        success: true,
        data: {
          logs: logs.map((l) => ({
            _id: l._id,
            when: l.data?.when || l.createdAt,
            action: l.data?.action || "update",
            module: l.data?.module || "-",
            subject: l.data?.subject || "-",
            by: l.data?.by || "OWNER",
          })),
          total,
          page,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load audit logs",
        error: error.message,
      });
    }
  },
};
