const bcryptjs = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { RBAC_CATALOG, PERMISSION_ACTIONS } = require("../config/rbacCatalog");
const Role = require("../model/rbac/Role.model");
const Permission = require("../model/rbac/Permission.model");
const RolePermission = require("../model/rbac/RolePermission.model");
const UserRoleAssignment = require("../model/rbac/UserRoleAssignment.model");
const AuditLog = require("../model/rbac/AuditLog.model");
const HumanResource = require("../model/humanResource.model");
const School = require("../model/role/school.model");
const Student = require("../model/role/student.model");
const Parent = require("../model/role/parent.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const SuperAdmin = require("../model/role/superAdmin.model");
const Teacher = require("../model/role/teacher.model");
const Accountant = require("../model/role/accountant.model");
const Receptionist = require("../model/role/receptionist.model");
const Librarian = require("../model/role/librarian.model");
const ViceAdmin = require("../model/role/viceAdmin.model");
const {
  DEFAULT_28_ROLES,
  seedSchoolRbac,
  resetRolePermissionsToDefault,
} = require("../services/rbacSeed.service");
const {
  resolveUserRbac,
  recordAuditLog,
} = require("../middleware/rbac.middleware");
const {
  normalizeRbacRoleKey,
  canonicalRbacRoleName,
  isDuplicateTeacherRole,
} = require("../utils/rbacRoleNames");

const getSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id || null;
const getUserId = (req) => String(req.user?.id || req.user?._id || "");

const sanitizeRoleKey = (name = "") =>
  String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

module.exports = {
  getMyPermissions: async (req, res) => {
    try {
      const rbac = await resolveUserRbac(req);
      if (!rbac) {
        return res.status(401).json({ success: false, message: "Unauthorized" });
      }
      return res.json({ success: true, data: { ...rbac, catalog: RBAC_CATALOG } });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to load user permissions",
        error: error.message,
      });
    }
  },

  getBootstrap: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const rbac = await resolveUserRbac(req);

      let roles = (await Role.find({ school, active: true }).sort({ isSystem: -1, name: 1 }).lean())
        .filter((role) => !isDuplicateTeacherRole(role))
        .map((role) => ({ ...role, name: canonicalRbacRoleName(role.name) }));
      if (roles.length === 0) {
        await seedSchoolRbac(school, getUserId(req));
        roles = (await Role.find({ school, active: true }).sort({ isSystem: -1, name: 1 }).lean())
          .filter((role) => !isDuplicateTeacherRole(role))
          .map((role) => ({ ...role, name: canonicalRbacRoleName(role.name) }));
      }

      const [
        rolePermDocs,
        assignments,
        staffDocs,
        teachers,
        accountants,
        receptionists,
        librarians,
        viceAdmins,
        auditLogs,
      ] = await Promise.all([
        RolePermission.find({ school }).lean(),
        UserRoleAssignment.find({ school }).lean(),
        HumanResource.find({ school, resource: { $in: ["add-staff", "manage-staff"] } }).lean(),
        Teacher.find({ school }).select("_id name email").lean(),
        Accountant.find({ school }).select("_id name email").lean(),
        Receptionist.find({ school }).select("_id name email").lean(),
        Librarian.find({ school }).select("_id name email").lean(),
        ViceAdmin.find({ school }).select("_id name email").lean(),
        AuditLog.find({ school }).sort({ createdAt: -1 }).limit(100).lean(),
      ]);

      const rolePermissions = {};
      for (const rp of rolePermDocs) {
        if (normalizeRbacRoleKey(rp.roleKey) === "teacher" && rp.roleKey !== "teacher") continue;
        if (!rolePermissions[rp.roleKey]) rolePermissions[rp.roleKey] = {};
        rolePermissions[rp.roleKey][rp.submoduleKey] = rp.actions;
      }

      const assignmentByUser = new Map(assignments.map((a) => [String(a.userId), a]));
      const usersMap = new Map();

      const addUser = (id, name, email, defaultRoleLabel, userType) => {
        const uid = String(id);
        if (!uid || !name) return;
        const existing = usersMap.get(uid);
        const assign = assignmentByUser.get(uid);
        if (!existing) {
          usersMap.set(uid, {
            _id: uid,
            name,
            email: email || "",
            userType,
            defaultRoleLabel: canonicalRbacRoleName(defaultRoleLabel),
            roleKeys: (assign?.roleKeys || []).map((key) => normalizeRbacRoleKey(key)),
            assignedClassIds: assign?.assignedClassIds || [],
            assignedSections: assign?.assignedSections || [],
            assignedSubjects: assign?.assignedSubjects || [],
          });
        }
      };

      for (const t of teachers) addUser(t._id, t.name, t.email, "Teacher", "Teacher");
      for (const a of accountants) addUser(a._id, a.name, a.email, "Accountant", "Accountant");
      for (const r of receptionists) addUser(r._id, r.name, r.email, "Receptionist", "Receptionist");
      for (const l of librarians) addUser(l._id, l.name, l.email, "Librarian", "Librarian");
      for (const v of viceAdmins) addUser(v._id, v.name, v.email, "Vice Principal", "ViceAdmin");
      for (const s of staffDocs) {
        const d = s.data || {};
        const name = String(d.name || `${d.firstName || ""} ${d.lastName || ""}`.trim()).trim();
        addUser(s._id, name, d.email || "", d.staffRole || d.designation || "Staff", "Staff");
      }

      return res.json({
        success: true,
        data: {
          catalog: RBAC_CATALOG,
          actions: PERMISSION_ACTIONS,
          roles,
          rolePermissions,
          users: Array.from(usersMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
          auditLogs,
          currentUserIsSuperAdmin: Boolean(rbac?.isSuperAdmin),
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to load RBAC configuration",
        error: error.message,
      });
    }
  },

  seedDefaults: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const resetExisting = Boolean(req.body?.resetExisting);
      const roles = await seedSchoolRbac(school, getUserId(req), { resetExisting });

      await recordAuditLog({
        school,
        req,
        action: "seed",
        module: "access_control",
        summary: `Seeded ${roles.length} default RBAC roles`,
      });

      return res.json({
        success: true,
        message: `Seeded ${roles.length} roles successfully`,
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to seed RBAC defaults",
        error: error.message,
      });
    }
  },

  createRole: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const rbac = await resolveUserRbac(req);
      const { name, description = "", category = "Custom", copyFromRoleId = "" } = req.body || {};

      if (!String(name || "").trim()) {
        return res.status(400).json({ success: false, message: "Role name is required" });
      }

      const canonicalName = canonicalRbacRoleName(name);
      const key = sanitizeRoleKey(canonicalName);
      if (!key || key === "super_admin") {
        return res.status(403).json({
          success: false,
          message: "Reserved role key cannot be created",
        });
      }

      const existing = await Role.findOne({ school, key }).lean();
      if (existing) {
        return res.status(400).json({ success: false, message: "Role already exists" });
      }

      const roleDoc = await Role.create({
        school,
        key,
        name: canonicalName,
        description: String(description).trim(),
        category,
        isSystem: false,
        isSuperAdmin: false,
        createdBy: getUserId(req) || null,
      });

      if (copyFromRoleId) {
        const sourceRole = await Role.findOne({ _id: copyFromRoleId, school }).lean();
        if (sourceRole) {
          if (sourceRole.isSuperAdmin && !rbac?.isSuperAdmin) {
            return res.status(403).json({
              success: false,
              message: "Only Super Admin can copy Super Admin permissions",
            });
          }
          const sourcePerms = await RolePermission.find({ school, role: sourceRole._id }).lean();
          if (sourcePerms.length > 0) {
            await RolePermission.insertMany(
              sourcePerms.map((p) => ({
                school,
                role: roleDoc._id,
                roleKey: roleDoc.key,
                moduleKey: p.moduleKey,
                submoduleKey: p.submoduleKey,
                actions: p.actions,
              }))
            );
          }
        }
      }

      await recordAuditLog({
        school,
        req,
        action: "create",
        module: "access_control",
        targetType: "Role",
        targetId: roleDoc._id,
        summary: `Created role '${roleDoc.name}'`,
      });

      return res.status(201).json({ success: true, data: roleDoc, message: "Role created" });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to create role",
        error: error.message,
      });
    }
  },

  updateRole: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const rbac = await resolveUserRbac(req);
      const { id } = req.params;
      const { name, description, category } = req.body || {};

      const roleDoc = await Role.findOne({ _id: id, school });
      if (!roleDoc) {
        return res.status(404).json({ success: false, message: "Role not found" });
      }
      if (roleDoc.isSuperAdmin && !rbac?.isSuperAdmin) {
        return res.status(403).json({
          success: false,
          message: "Only Super Admin can modify Super Admin role",
        });
      }

      if (name) {
        const canonicalName = canonicalRbacRoleName(name);
        if (normalizeRbacRoleKey(canonicalName) === "teacher" && roleDoc.key !== "teacher") {
          return res.status(400).json({ success: false, message: "The Teacher role already exists" });
        }
        roleDoc.name = canonicalName;
      }
      if (description !== undefined) roleDoc.description = String(description).trim();
      if (category) roleDoc.category = category;
      await roleDoc.save();

      await recordAuditLog({
        school,
        req,
        action: "update",
        module: "access_control",
        targetType: "Role",
        targetId: roleDoc._id,
        summary: `Updated role '${roleDoc.name}'`,
      });

      return res.json({ success: true, data: roleDoc, message: "Role updated" });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to update role",
        error: error.message,
      });
    }
  },

  deleteRole: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { id } = req.params;

      const roleDoc = await Role.findOne({ _id: id, school });
      if (!roleDoc) {
        return res.status(404).json({ success: false, message: "Role not found" });
      }
      if (roleDoc.isSystem || roleDoc.isSuperAdmin) {
        return res.status(403).json({
          success: false,
          message: "System roles cannot be deleted",
        });
      }

      await Promise.all([
        Role.deleteOne({ _id: roleDoc._id, school }),
        RolePermission.deleteMany({ school, role: roleDoc._id }),
        UserRoleAssignment.updateMany(
          { school },
          { $pull: { roles: roleDoc._id, roleKeys: roleDoc.key } }
        ),
      ]);

      await recordAuditLog({
        school,
        req,
        action: "delete",
        module: "access_control",
        targetType: "Role",
        targetId: roleDoc._id,
        summary: `Deleted role '${roleDoc.name}'`,
      });

      return res.json({ success: true, message: "Role deleted" });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to delete role",
        error: error.message,
      });
    }
  },

  copyRolePermissions: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const rbac = await resolveUserRbac(req);
      const { id } = req.params;
      const { sourceRoleId } = req.body || {};

      const [targetRole, sourceRole] = await Promise.all([
        Role.findOne({ _id: id, school }).lean(),
        Role.findOne({ _id: sourceRoleId, school }).lean(),
      ]);

      if (!targetRole || !sourceRole) {
        return res.status(404).json({ success: false, message: "Source or target role not found" });
      }
      if ((targetRole.isSuperAdmin || sourceRole.isSuperAdmin) && !rbac?.isSuperAdmin) {
        return res.status(403).json({
          success: false,
          message: "Only Super Admin can copy to/from Super Admin",
        });
      }

      const sourcePerms = await RolePermission.find({ school, role: sourceRole._id }).lean();
      await RolePermission.deleteMany({ school, role: targetRole._id });
      if (sourcePerms.length > 0) {
        await RolePermission.insertMany(
          sourcePerms.map((p) => ({
            school,
            role: targetRole._id,
            roleKey: targetRole.key,
            moduleKey: p.moduleKey,
            submoduleKey: p.submoduleKey,
            actions: p.actions,
          }))
        );
      }

      await recordAuditLog({
        school,
        req,
        action: "copy",
        module: "access_control",
        targetType: "RolePermission",
        targetId: targetRole._id,
        summary: `Copied permissions from '${sourceRole.name}' to '${targetRole.name}'`,
      });

      return res.json({ success: true, message: `Copied permissions from ${sourceRole.name}` });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to copy role permissions",
        error: error.message,
      });
    }
  },

  resetRolePermissions: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const rbac = await resolveUserRbac(req);
      const { id } = req.params;

      const roleDoc = await Role.findOne({ _id: id, school }).lean();
      if (!roleDoc) {
        return res.status(404).json({ success: false, message: "Role not found" });
      }
      if (roleDoc.isSuperAdmin && !rbac?.isSuperAdmin) {
        return res.status(403).json({
          success: false,
          message: "Only Super Admin can reset Super Admin permissions",
        });
      }

      await resetRolePermissionsToDefault(school, roleDoc);

      await recordAuditLog({
        school,
        req,
        action: "reset",
        module: "access_control",
        targetType: "RolePermission",
        targetId: roleDoc._id,
        summary: `Reset permissions for '${roleDoc.name}' to defaults`,
      });

      return res.json({ success: true, message: `Reset '${roleDoc.name}' to recommended defaults` });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to reset role permissions",
        error: error.message,
      });
    }
  },

  saveRolePermissions: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const rbac = await resolveUserRbac(req);
      const { roleId } = req.params;
      const { permissions = {} } = req.body || {};

      const roleDoc = await Role.findOne({ _id: roleId, school }).lean();
      if (!roleDoc) {
        return res.status(404).json({ success: false, message: "Role not found" });
      }
      if (roleDoc.isSuperAdmin && !rbac?.isSuperAdmin) {
        return res.status(403).json({
          success: false,
          message: "Only Super Admin can modify Super Admin permissions",
        });
      }

      const ops = [];
      for (const mod of RBAC_CATALOG) {
        for (const sub of mod.submodules) {
          const incoming = permissions[sub.key] || {};
          const actions = {};
          for (const a of PERMISSION_ACTIONS) {
            actions[a] = Boolean(incoming[a]);
          }
          ops.push({
            updateOne: {
              filter: { school, role: roleDoc._id, submoduleKey: sub.key },
              update: {
                $set: {
                  school,
                  role: roleDoc._id,
                  roleKey: roleDoc.key,
                  moduleKey: mod.moduleKey,
                  submoduleKey: sub.key,
                  actions,
                },
              },
              upsert: true,
            },
          });
        }
      }

      if (ops.length > 0) {
        await RolePermission.bulkWrite(ops, { ordered: false });
      }

      await recordAuditLog({
        school,
        req,
        action: "update",
        module: "access_control",
        targetType: "RolePermission",
        targetId: roleDoc._id,
        summary: `Updated permission matrix for '${roleDoc.name}'`,
      });

      return res.json({ success: true, message: `Saved permissions for ${roleDoc.name}` });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to save role permissions",
        error: error.message,
      });
    }
  },

  assignUserRoles: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const rbac = await resolveUserRbac(req);
      const {
        userId,
        userName = "",
        userEmail = "",
        userType = "Staff",
        roleKeys = [],
        assignedClassIds = [],
        assignedSections = [],
        assignedSubjects = [],
      } = req.body || {};

      if (!userId) {
        return res.status(400).json({ success: false, message: "User ID is required" });
      }

      const requestedKeys = Array.isArray(roleKeys)
        ? roleKeys.map((k) => String(k).trim().toLowerCase()).filter(Boolean)
        : [];
      if (requestedKeys.some((key) => isDuplicateTeacherRole({ key }))) {
        return res.status(400).json({ success: false, message: "Duplicate Teacher role is no longer available" });
      }

      if (requestedKeys.includes("super_admin") && !rbac?.isSuperAdmin) {
        return res.status(403).json({
          success: false,
          message: "Privilege escalation blocked: only Super Admin can assign Super Admin role",
        });
      }

      const roleDocs = await Role.find({
        school,
        key: { $in: requestedKeys },
        active: true,
      }).lean();

      const assignment = await UserRoleAssignment.findOneAndUpdate(
        { school, userId: String(userId) },
        {
          $set: {
            school,
            userId: String(userId),
            userName: String(userName).trim(),
            userEmail: String(userEmail).trim().toLowerCase(),
            userType,
            roles: roleDocs.map((r) => r._id),
            roleKeys: roleDocs.map((r) => r.key),
            assignedClassIds: Array.isArray(assignedClassIds) ? assignedClassIds : [],
            assignedSections: Array.isArray(assignedSections) ? assignedSections : [],
            assignedSubjects: Array.isArray(assignedSubjects) ? assignedSubjects : [],
            active: true,
            assignedBy: getUserId(req) || null,
          },
        },
        { new: true, upsert: true }
      );

      await recordAuditLog({
        school,
        req,
        action: "assign",
        module: "access_control",
        targetType: "UserRoleAssignment",
        targetId: userId,
        summary: `Assigned roles [${roleDocs.map((r) => r.name).join(", ")}] to ${userName || userId}`,
      });

      return res.json({
        success: true,
        data: assignment,
        message: "User role assignment saved",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to assign user roles",
        error: error.message,
      });
    }
  },

  getPublicRoles: async (req, res) => {
    try {
      const dbRoles = await Role.find({ active: { $ne: false } })
        .select("key name category isSystem isSuperAdmin description")
        .lean();

      const roleMap = new Map();
      for (const r of DEFAULT_28_ROLES) {
        roleMap.set(r.key, {
          key: r.key,
          name: r.name,
          category: r.category,
          isSystem: true,
          isSuperAdmin: Boolean(r.isSuperAdmin),
          description: r.description || "",
        });
      }
      for (const r of dbRoles) {
        if (r?.key && !isDuplicateTeacherRole(r) && !roleMap.has(r.key)) {
          roleMap.set(r.key, {
            key: r.key,
            name: r.name,
            category: r.category || "Custom",
            isSystem: Boolean(r.isSystem),
            isSuperAdmin: Boolean(r.isSuperAdmin),
            description: r.description || "",
          });
        }
      }

      return res.json({
        success: true,
        data: Array.from(roleMap.values()),
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to load roles",
        error: error.message,
      });
    }
  },

  staffRbacLogin: async (req, res) => {
    try {
      const loginId = String(req.body?.identifier || req.body?.email || req.body?.username || "").trim();
      const password = String(req.body?.password || "");
      const requestedRoleKey = sanitizeRoleKey(req.body?.roleKey || req.body?.role || "");

      if (!loginId || !password) {
        return res.status(400).json({
          success: false,
          message: "Username/Email and Password are required",
        });
      }

      const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const idRegex = new RegExp(`^${escapeRegex(loginId)}$`, "i");
      const portalEmail = loginId.includes("@") ? loginId : `${loginId}@school.com`;
      const portalEmailRegex = new RegExp(`^${escapeRegex(portalEmail)}$`, "i");

      const candidates = await HumanResource.find({
        resource: { $in: ["add-staff", "manage-staff"] },
        status: { $ne: "Inactive" },
        $or: [{ "data.username": idRegex }, { "data.email": idRegex }],
      }).lean();

      let matchedStaff = null;
      for (const cand of candidates) {
        const hash = cand.data?.passwordHash;
        const legacyPlain = cand.data?.password;
        if (hash) {
          const ok = await bcryptjs.compare(password, hash);
          if (ok) {
            matchedStaff = cand;
            break;
          }
        } else if (legacyPlain && String(legacyPlain) === password) {
          matchedStaff = cand;
          break;
        }
      }

      if (!matchedStaff) {
        // Fallback: check standalone portal/role accounts (School, SuperAdmin, Teacher, Student, Parent, Accountant, Librarian, Receptionist, ViceAdmin)
        const portalSources = [
          {
            model: School,
            role: "SCHOOL",
            nav: "/school",
            query: { $or: [{ email: idRegex }, { username: idRegex }] },
            buildUser: (doc) => ({
              id: doc._id,
              schoolId: doc._id,
              owner_name: doc.owner_name,
              school_name: doc.school_name,
              username: doc.username || "",
              image_url: doc.school_image,
              email: doc.email,
              role: "SCHOOL",
              rbacRoleKeys: ["super_admin"],
            }),
          },
          {
            model: SuperAdmin,
            role: "SUPERADMIN",
            nav: "/super-admin",
            query: { $or: [{ email: idRegex }, { username: idRegex }] },
            buildUser: (doc) => ({
              id: doc._id,
              name: doc.name,
              email: doc.email,
              role: "SUPERADMIN",
            }),
          },
          {
            model: Teacher,
            role: "TEACHER",
            nav: "/teacher",
            query: { $or: [{ email: idRegex }, { username: idRegex }] },
            buildUser: (doc) => ({
              id: doc._id,
              schoolId: doc.school,
              name: doc.name,
              email: doc.email,
              role: "TEACHER",
            }),
          },
          {
            model: Student,
            role: "STUDENT",
            nav: "/school",
            query: { $or: [{ email: idRegex }, { email: portalEmailRegex }, { username: idRegex }, { admission_no: idRegex }] },
            buildUser: (doc) => ({
              id: doc._id,
              schoolId: doc.school,
              name: doc.name,
              email: doc.email,
              role: "STUDENT",
            }),
          },
          {
            model: Parent,
            role: "PARENT",
            nav: "/school",
            query: { $or: [{ email: idRegex }, { email: portalEmailRegex }, { username: idRegex }] },
            buildUser: (doc) => ({
              id: doc._id,
              schoolId: doc.school,
              name: doc.name,
              email: doc.email,
              role: "PARENT",
            }),
          },
          {
            model: Accountant,
            role: "ACCOUNTANT",
            nav: "/accountant",
            query: { $or: [{ email: idRegex }, { username: idRegex }] },
            buildUser: (doc) => ({
              id: doc._id,
              schoolId: doc.school,
              name: doc.name,
              email: doc.email,
              role: "ACCOUNTANT",
            }),
          },
          {
            model: Librarian,
            role: "LIBRARIAN",
            nav: "/librarian",
            query: { $or: [{ email: idRegex }, { username: idRegex }] },
            buildUser: (doc) => ({
              id: doc._id,
              schoolId: doc.school,
              name: doc.name,
              email: doc.email,
              role: "LIBRARIAN",
            }),
          },
          {
            model: Receptionist,
            role: "RECEPTIONIST",
            nav: "/receptionist",
            query: { $or: [{ email: idRegex }, { username: idRegex }] },
            buildUser: (doc) => ({
              id: doc._id,
              schoolId: doc.school,
              name: doc.name,
              email: doc.email,
              role: "RECEPTIONIST",
            }),
          },
          {
            model: ViceAdmin,
            role: "VICEADMIN",
            nav: "/vice-admin",
            query: { $or: [{ email: idRegex }, { username: idRegex }] },
            buildUser: (doc) => ({
              id: doc._id,
              schoolId: doc.school,
              name: doc.name,
              email: doc.email,
              role: "VICEADMIN",
            }),
          },
        ];

        for (const src of portalSources) {
          const docs = await src.model.find(src.query).lean();
          const matchingDocs = [];
          for (const doc of docs) {
            if (doc && doc.password) {
              const ok = await bcryptjs.compare(password, doc.password);
              if (ok) matchingDocs.push(doc);
            }
          }

          if (["STUDENT", "PARENT"].includes(src.role) && matchingDocs.length > 1) {
            return res.status(409).json({
              success: false,
              message: "These credentials match multiple portal accounts. Generate new credentials from the correct school's student record.",
            });
          }

          for (const doc of matchingDocs) {
            if (["STUDENT", "PARENT"].includes(src.role)) {
              if (!doc.school) {
                return res.status(403).json({
                  success: false,
                  message: "This portal account is not linked to a school. Generate new credentials from the student's school record.",
                });
              }
              const admissionLink = src.role === "STUDENT" ? "studentUser" : "parentUser";
              const linkedToAnotherSchool = await StudentAdmission.exists({
                [admissionLink]: doc._id,
                school: { $ne: doc.school },
              });
              if (linkedToAnotherSchool) {
                return res.status(409).json({
                  success: false,
                  message: "This portal account is linked to another school. Generate new credentials from the correct school's student record.",
                });
              }
            }

            const normalizedStatus = String(doc.status || "").trim().toLowerCase();
            if (src.role === "SCHOOL" && normalizedStatus !== "active") {
              return res.status(403).json({
                success: false,
                message:
                  normalizedStatus === "rejected"
                    ? `Your school registration was rejected. ${doc.rejectionReason || ""}`.trim()
                    : "Your school account is inactive. Please activate it from the database before logging in.",
              });
            }
            const userObj = src.buildUser(doc);
            if (src.role === "STUDENT" || src.role === "PARENT") {
              userObj.rbacRoleKeys = [src.role === "STUDENT" ? "student" : "parent"];
              userObj.portalRole = src.role;
            }
            const token = jwt.sign(userObj, process.env.JWTSECRET, { expiresIn: "1d" });
            res.header("Authorization", token);
            return res.json({
              success: true,
              token,
              user: userObj,
              nav: src.nav,
              message: "Login successful",
            });
          }
        }

        return res.status(401).json({
          success: false,
          message: "Invalid username/email or password",
        });
      }

      await seedSchoolRbac(matchedStaff.school);

      const assignment = await UserRoleAssignment.findOne({
        school: matchedStaff.school,
        userId: String(matchedStaff._id),
        active: true,
      }).lean();

      let assignedRoleKeys = Array.isArray(assignment?.roleKeys) ? [...assignment.roleKeys] : [];
      if (assignedRoleKeys.length === 0) {
        const fallbackRoleInput = matchedStaff.data?.rbacRoleKey || matchedStaff.data?.staffRole || "";
        const normKey = sanitizeRoleKey(fallbackRoleInput);
        const roleDoc = await Role.findOne({
          school: matchedStaff.school,
          active: { $ne: false },
          $or: [{ key: normKey }, { name: new RegExp(`^${escapeRegex(String(fallbackRoleInput).trim())}$`, "i") }],
        }).lean();
        if (roleDoc) {
          assignedRoleKeys = [roleDoc.key];
          await UserRoleAssignment.findOneAndUpdate(
            { school: matchedStaff.school, userId: String(matchedStaff._id) },
            {
              school: matchedStaff.school,
              userId: String(matchedStaff._id),
              userName: String(matchedStaff.data?.name || matchedStaff.data?.username || "").trim(),
              userEmail: String(matchedStaff.data?.email || matchedStaff.data?.username || "").trim().toLowerCase(),
              userType: "Staff",
              roleKeys: [roleDoc.key],
              roles: [roleDoc._id],
              active: true,
            },
            { upsert: true }
          );
        }
      }

      if (assignedRoleKeys.length === 0) {
        return res.status(403).json({
          success: false,
          message: "No active role is assigned to this staff account",
        });
      }

      if (requestedRoleKey && !assignedRoleKeys.includes(requestedRoleKey)) {
        return res.status(403).json({
          success: false,
          message: "Your staff account is not assigned to the selected login role",
        });
      }

      const schoolDoc = await School.findById(matchedStaff.school)
        .select("school_name shortName address email phone school_image")
        .lean();

      const jwtSecret = process.env.JWTSECRET;
      const userPayload = {
        id: String(matchedStaff._id),
        schoolId: String(matchedStaff.school),
        role: "SCHOOL",
        rbacRoleKeys: assignedRoleKeys,
        staffRole: matchedStaff.data?.staffRole || "",
        username: matchedStaff.data?.username || "",
        email: matchedStaff.data?.email || "",
        name: matchedStaff.data?.name || matchedStaff.data?.username || "Staff",
        school_name: schoolDoc?.school_name || "",
        address: schoolDoc?.address || "",
      };

      const token = jwt.sign(userPayload, jwtSecret, { expiresIn: "1d" });
      res.header("Authorization", token);

      return res.json({
        success: true,
        token,
        user: userPayload,
        nav: "/school",
        message: "Login successful",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Staff login failed",
        error: error.message,
      });
    }
  },

  getAuditLogs: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { action = "", module = "" } = req.query || {};
      const query = { school };
      if (action) query.action = action;
      if (module) query.module = module;

      const logs = await AuditLog.find(query).sort({ createdAt: -1 }).limit(150).lean();
      return res.json({ success: true, data: logs });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to load audit logs",
        error: error.message,
      });
    }
  },
};
