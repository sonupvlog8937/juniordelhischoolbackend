const bcryptjs = require("bcryptjs");
const HumanResource = require("../model/humanResource.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const AccessControlResource = require("../model/accessControlResource.model");
const School = require("../model/role/school.model");
const Class = require("../model/class.model");
const Subject = require("../model/subject.model");
const RbacRole = require("../model/rbac/Role.model");
const RbacUserRoleAssignment = require("../model/rbac/UserRoleAssignment.model");
const { seedSchoolRbac } = require("../services/rbacSeed.service");
const {
  normalizeRbacRoleKey,
  canonicalRbacRoleName,
  isDuplicateTeacherRole,
} = require("../utils/rbacRoleNames");

const sanitizeStaffRecord = (record) => {
  if (!record) return record;
  const obj = typeof record.toObject === "function" ? record.toObject() : { ...record };
  if (obj.data && typeof obj.data === "object") {
    const cleanData = { ...obj.data };
    delete cleanData.password;
    delete cleanData.passwordHash;
    if (cleanData.staffRole) cleanData.staffRole = canonicalRbacRoleName(cleanData.staffRole);
    obj.data = cleanData;
  }
  return obj;
};

const isActorSuperAdmin = (req) => {
  const legacyRole = String(req.user?.role || "").toUpperCase();
  const rbacKeys = Array.isArray(req.rbac?.roleKeys) ? req.rbac.roleKeys : [];
  return legacyRole === "SUPERADMIN" || legacyRole === "SUPER_ADMIN" || rbacKeys.includes("super_admin");
};

const resolveRbacRoleByInput = async (school, staffRoleInput) => {
  const raw = canonicalRbacRoleName(staffRoleInput);
  if (!raw) return null;
  await seedSchoolRbac(school);
  const roles = (await RbacRole.find({ school, active: { $ne: false } }).lean())
    .filter((role) => !isDuplicateTeacherRole(role));
  const lower = normalizeRbacRoleKey(raw);
  const role = (
    roles.find((r) => normalizeRbacRoleKey(r.key) === lower) ||
    roles.find((r) => normalizeRbacRoleKey(r.name) === lower) ||
    null
  );
  return role ? { ...role, name: canonicalRbacRoleName(role.name) } : null;
};

const resources = new Set([
  "add-staff",
  "manage-staff",
  "payroll",
  "staff-attendance",
]);

const schoolId = (req) => req.user?.schoolId || req.user?.school;

module.exports = {
  list: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid human resource resource" });
      }

      const query = {
        school: schoolId(req),
        resource: resource === "manage-staff" ? { $in: ["add-staff", "manage-staff"] } : resource,
      };
      if (resource === "manage-staff" && (req.query?.status === "Active" || req.query?.status === "Inactive")) {
        query.status = req.query.status;
      }
      if (resource === "payroll" && (req.query?.status === "Active" || req.query?.status === "Inactive")) {
        query.status = req.query.status;
      }

      let records = await HumanResource.find(query).sort({ createdAt: -1 }).lean();

      if (resource === "payroll") {
        const { month = "", year = "" } = req.query || {};
        if (String(month).trim()) {
          const mQ = String(month).trim().toLowerCase();
          records = records.filter((item) => String(item.data?.month || "").toLowerCase() === mQ);
        }
        if (String(year).trim()) {
          const yQ = String(year).trim();
          records = records.filter((item) => String(item.data?.year || "") === yQ);
        }
      }

      if (resource === "manage-staff") {
        const { role = "", username = "", search = "" } = req.query || {};
        if (String(role).trim()) {
          const rQ = String(role).trim().toLowerCase();
          records = records.filter((item) => String(item.data?.staffRole || "").toLowerCase() === rQ);
        }
        if (String(username).trim()) {
          const uQ = String(username).trim().toLowerCase();
          records = records.filter((item) => String(item.data?.username || "").toLowerCase().includes(uQ));
        }
        if (String(search).trim()) {
          const sQ = String(search).trim().toLowerCase();
          records = records.filter((item) => {
            const d = item.data || {};
            return (
              String(d.name || "").toLowerCase().includes(sQ) ||
              String(d.contactNumber || "").toLowerCase().includes(sQ) ||
              String(d.whatsappNumber || "").toLowerCase().includes(sQ) ||
              String(d.designation || "").toLowerCase().includes(sQ) ||
              String(d.username || "").toLowerCase().includes(sQ)
            );
          });
        }
      }

      const summary = {
        totalRecords: records.length,
        active: records.filter((item) => item.status === "Active").length,
        pending: records.filter((item) => item.status === "Pending").length,
        totalStaff: records.length,
      };

      const safeRecords =
        resource === "add-staff" || resource === "manage-staff"
          ? records.map(sanitizeStaffRecord)
          : records;

      return res.json({ success: true, data: safeRecords, summary });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load human resource records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid human resource resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Human resource data is required" });
      }

      const school = schoolId(req);

      let payloadData = { ...req.body };

      if (resource === "add-staff") {
        const username = String(req.body.username || "").trim();
        const password = String(req.body.password || "");
        const name = String(req.body.name || "").trim();
        const contactNumber = String(req.body.contactNumber || "").trim();
        const gender = String(req.body.gender || "").trim();
        const staffRole = String(req.body.staffRole || "").trim();
        const designation = String(req.body.designation || "").trim();
        const aadhaarNo = String(req.body.aadhaarNo || "").trim();

        if (!username) return res.status(400).json({ success: false, message: "Username is required" });
        if (!password.trim()) return res.status(400).json({ success: false, message: "Password is required" });
        if (password.trim().length < 4) {
          return res.status(400).json({ success: false, message: "Password must be at least 4 characters" });
        }
        if (!name) return res.status(400).json({ success: false, message: "Name is required" });
        if (!contactNumber) return res.status(400).json({ success: false, message: "Contact Number is required" });
        if (!gender) return res.status(400).json({ success: false, message: "Gender is required" });
        if (!staffRole) return res.status(400).json({ success: false, message: "Staff Role is required" });
        if (!designation) return res.status(400).json({ success: false, message: "Designation is required" });
        if (aadhaarNo && !/^\d{12}$/.test(aadhaarNo)) {
          return res.status(400).json({ success: false, message: "Aadhaar No. must be 12 digits" });
        }

        const duplicate = await HumanResource.findOne({
          school,
          resource: { $in: ["add-staff", "manage-staff"] },
          "data.username": username,
        }).lean();
        if (duplicate) {
          return res.status(400).json({ success: false, message: `Username "${username}" already exists` });
        }

        const matchedRole = await resolveRbacRoleByInput(school, staffRole);
        if (matchedRole?.key === "super_admin" && !isActorSuperAdmin(req)) {
          return res.status(403).json({
            success: false,
            message: "Only Super Admin can create a Super Admin staff user",
          });
        }

        const passwordHash = await bcryptjs.hash(password.trim(), 10);
        delete payloadData.password;
        payloadData.passwordHash = passwordHash;
        if (matchedRole) {
          payloadData.staffRole = matchedRole.name;
          payloadData.rbacRoleKey = matchedRole.key;
        }
      }

      const record = await HumanResource.create({
        school,
        resource,
        data: payloadData,
        status: req.body.status || "Active",
        createdBy: req.user?.id,
      });

      if (resource === "add-staff") {
        const matchedRole = await resolveRbacRoleByInput(school, payloadData.staffRole);
        if (matchedRole) {
          await RbacUserRoleAssignment.findOneAndUpdate(
            { school, userId: String(record._id) },
            {
              school,
              userId: String(record._id),
              userName: String(payloadData.name || payloadData.username || "").trim(),
              userEmail: String(payloadData.email || payloadData.username || "").trim().toLowerCase(),
              userType: "Staff",
              roleKeys: [matchedRole.key],
              roles: [matchedRole._id],
              active: true,
              assignedBy: req.user?.id ? String(req.user.id) : "",
            },
            { upsert: true, new: true }
          );
        }
      }

      return res.status(201).json({
        success: true,
        data: resource === "add-staff" ? sanitizeStaffRecord(record) : record,
        message: resource === "add-staff" ? "Staff added successfully" : "Human resource record created",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to create human resource record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid human resource resource" });
      }

      const targetFilter =
        resource === "manage-staff" || resource === "add-staff"
          ? { _id: id, school: schoolId(req), resource: { $in: ["add-staff", "manage-staff"] } }
          : { _id: id, school: schoolId(req), resource };

      const existing = await HumanResource.findOne(targetFilter);
      if (!existing) {
        return res.status(404).json({ success: false, message: "Human resource record not found" });
      }

      const nextData =
        resource === "manage-staff" || resource === "add-staff"
          ? { ...(existing.data || {}), ...(req.body || {}) }
          : req.body;

      let matchedRole = null;
      if (resource === "manage-staff" || resource === "add-staff") {
        if (typeof nextData.password === "string" && nextData.password.trim()) {
          if (nextData.password.trim().length < 4) {
            return res.status(400).json({
              success: false,
              message: "Password must be at least 4 characters",
            });
          }
          nextData.passwordHash = await bcryptjs.hash(nextData.password.trim(), 10);
        }
        delete nextData.password;

        if (nextData.staffRole) {
          matchedRole = await resolveRbacRoleByInput(schoolId(req), nextData.staffRole);
          if (matchedRole?.key === "super_admin" && !isActorSuperAdmin(req)) {
            return res.status(403).json({
              success: false,
              message: "Only Super Admin can assign the Super Admin role",
            });
          }
          if (matchedRole) {
            nextData.staffRole = matchedRole.name;
            nextData.rbacRoleKey = matchedRole.key;
          }
        }
      }

      const updateDoc = { data: nextData };
      if (req.body?.status) updateDoc.status = req.body.status;

      const record = await HumanResource.findOneAndUpdate(targetFilter, updateDoc, { new: true });

      if ((resource === "manage-staff" || resource === "add-staff") && matchedRole) {
        await RbacUserRoleAssignment.findOneAndUpdate(
          { school: schoolId(req), userId: String(record._id) },
          {
            school: schoolId(req),
            userId: String(record._id),
            userName: String(nextData.name || nextData.username || "").trim(),
            userEmail: String(nextData.email || nextData.username || "").trim().toLowerCase(),
            userType: "Staff",
            roleKeys: [matchedRole.key],
            roles: [matchedRole._id],
            active: record.status !== "Inactive",
            assignedBy: req.user?.id ? String(req.user.id) : "",
          },
          { upsert: true, new: true }
        );
      }

      return res.json({
        success: true,
        data: resource === "manage-staff" || resource === "add-staff" ? sanitizeStaffRecord(record) : record,
        message: "Updated successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update human resource record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid human resource resource" });
      }

      const record = await HumanResource.findOneAndDelete({ _id: id, school: schoolId(req), resource });
      if (!record) {
        return res.status(404).json({ success: false, message: "Human resource record not found" });
      }

      return res.json({ success: true, data: record._id });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to remove human resource record", error: error.message });
    }
  },

  getAddStaffOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      await seedSchoolRbac(school, req.user?.id);
      const [schoolDoc, staffDocs, masterDocs, roleDocs, rbacRoleDocs, classDocs, subjectDocs] = await Promise.all([
        School.findById(school).select("shortName school_name").lean(),
        HumanResource.find({ school, resource: { $in: ["add-staff", "manage-staff"] } })
          .sort({ createdAt: -1 })
          .lean(),
        MasterConfiguration.find({
          school,
          active: { $ne: false },
          module: {
            $in: [
              "school-shifts",
              "biometric-device",
              "department",
              "designation",
              "staff-role",
              "payroll-type",
              "blood-group",
              "gender",
              "marital-status",
            ],
          },
        })
          .sort({ createdAt: 1 })
          .lean(),
        AccessControlResource.find({
          school,
          resource: { $in: ["roles", "role", "user-roles"] },
        }).lean(),
        RbacRole.find({ school, active: { $ne: false } })
          .sort({ priority: 1, name: 1 })
          .lean(),
        Class.find({ school }).select("class_text className name").lean(),
        Subject.find({ school }).select("subject_name subjectName name").lean(),
      ]);

      const extractNames = (mod) =>
        masterDocs
          .filter((m) => m.module === mod)
          .map((m) => String(
            mod === "school-shifts"
              ? (m.data?.shiftName || m.name || m.data?.name || "")
              : (m.name || m.data?.name || m.data?.title || "")
          ).trim())
          .filter(Boolean);

      const unique = (arr) => Array.from(new Set(arr.filter(Boolean)));

      const schoolInitials = String(schoolDoc?.shortName || schoolDoc?.school_name || "EMP")
        .replace(/[^A-Za-z]/g, "")
        .toUpperCase()
        .slice(0, 2) || "AP";

      let lastUsername = "";
      let nextUsername = `${schoolInitials}E1`;

      const existingUsernames = staffDocs
        .map((s) => String(s.data?.username || "").trim())
        .filter(Boolean);

      if (existingUsernames.length > 0) {
        lastUsername = existingUsernames[0];
        const match = lastUsername.match(/^(.*?)(\d+)$/);
        if (match) {
          const prefix = match[1];
          const num = parseInt(match[2], 10) + 1;
          nextUsername = `${prefix}${num}`;
        } else {
          nextUsername = `${schoolInitials}E${existingUsernames.length + 1}`;
        }
      }

      const accessRoles = roleDocs
        .map((r) => String(r.data?.roleName || r.data?.name || r.data?.role || "").trim())
        .filter(Boolean);

      const biometricShifts = unique([
        ...extractNames("school-shifts"),
        ...staffDocs.map((s) => String(s.data?.biometricShift || "").trim()),
      ]);

      const departments = unique([
        ...extractNames("department"),
        ...staffDocs.map((s) => String(s.data?.department || "").trim()),
      ]);

      const designations = unique([
        ...extractNames("designation"),
        ...staffDocs.map((s) => String(s.data?.designation || "").trim()),
      ]);

      const visibleRbacRoles = rbacRoleDocs.filter(
        (r) => (r.key !== "super_admin" || isActorSuperAdmin(req)) && !isDuplicateTeacherRole(r)
      );

      const roleNames = [
        ...visibleRbacRoles.map((r) => String(r.name || "").trim()),
        ...extractNames("staff-role"),
        ...accessRoles,
        ...staffDocs.map((s) => String(s.data?.staffRole || "").trim()),
      ].filter(Boolean);
      const staffRolesByKey = new Map();
      for (const roleName of roleNames) {
        const canonicalName = canonicalRbacRoleName(roleName);
        const roleKey = normalizeRbacRoleKey(canonicalName);
        if (!staffRolesByKey.has(roleKey)) staffRolesByKey.set(roleKey, canonicalName);
      }
      const staffRoles = [...staffRolesByKey.values()];

      const payrollTypes = unique([
        "Permanent",
        "Contract",
        ...extractNames("payroll-type"),
        ...staffDocs.map((s) => String(s.data?.payrollType || "").trim()),
      ]);

      const bloodGroups = unique([
        ...extractNames("blood-group"),
        ...staffDocs.map((s) => String(s.data?.bloodGroup || "").trim()),
      ]);

      const genders = unique([
        ...extractNames("gender"),
        ...staffDocs.map((s) => String(s.data?.gender || "").trim()),
      ]);

      const maritalStatuses = unique([
        ...extractNames("marital-status"),
        ...staffDocs.map((s) => String(s.data?.maritalStatus || "").trim()),
      ]);

      const classes = unique(
        classDocs.map((c) => String(c.class_text || c.className || c.name || "").trim())
      );
      const subjects = unique(
        subjectDocs.map((s) => String(s.subject_name || s.subjectName || s.name || "").trim())
      );

      return res.json({
        success: true,
        data: {
          lastUsername,
          nextUsername,
          biometricShifts,
          departments,
          designations,
          staffRoles,
          payrollTypes,
          bloodGroups,
          genders,
          maritalStatuses,
          classes,
          subjects,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load add staff options",
        error: error.message,
      });
    }
  },

  updateStaffStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }
      const record = await HumanResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: { $in: ["add-staff", "manage-staff"] } },
        { $set: { status } },
        { new: true }
      ).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: "Staff record not found" });
      }
      return res.json({ success: true, data: record, message: `Staff marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update staff status", error: error.message });
    }
  },

  updateStaffPassword: async (req, res) => {
    try {
      const { id } = req.params;
      const password = String(req.body?.password || "").trim();
      if (password.length < 4) {
        return res.status(400).json({ success: false, message: "Password must be at least 4 characters" });
      }
      const existing = await HumanResource.findOne({
        _id: id,
        school: schoolId(req),
        resource: { $in: ["add-staff", "manage-staff"] },
      });
      if (!existing) {
        return res.status(404).json({ success: false, message: "Staff record not found" });
      }
      existing.data = { ...(existing.data || {}), password };
      existing.markModified("data");
      await existing.save();
      return res.json({ success: true, data: existing, message: "Password updated successfully" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update password", error: error.message });
    }
  },

  updateStaffPhoto: async (req, res) => {
    try {
      const { id } = req.params;
      const photo = String(req.body?.photo || "").trim();
      if (!photo) {
        return res.status(400).json({ success: false, message: "Photo is required" });
      }
      const existing = await HumanResource.findOne({
        _id: id,
        school: schoolId(req),
        resource: { $in: ["add-staff", "manage-staff"] },
      });
      if (!existing) {
        return res.status(404).json({ success: false, message: "Staff record not found" });
      }
      existing.data = { ...(existing.data || {}), photo };
      existing.markModified("data");
      await existing.save();
      return res.json({ success: true, data: existing, message: "Photo updated successfully" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update photo", error: error.message });
    }
  },

  getPayrollOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      const staffDocs = await HumanResource.find({
        school,
        resource: { $in: ["add-staff", "manage-staff"] },
        status: { $ne: "Inactive" },
      })
        .sort({ createdAt: 1 })
        .lean();

      const users = staffDocs.map((s) => ({
        _id: String(s._id),
        username: s.data?.username || "",
        name: s.data?.name || "",
        designation: s.data?.designation || "",
        basicSalary: Number(s.data?.basicSalary || 0),
      }));

      const currentYear = new Date().getFullYear();
      const years = Array.from({ length: 10 }, (_, i) => String(currentYear - i));
      const months = [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December",
      ];

      return res.json({ success: true, data: { users, months, years } });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load payroll options", error: error.message });
    }
  },

  generatePayroll: async (req, res) => {
    try {
      const school = schoolId(req);
      const { staffId, month, year, allowances = 0, deductions = 0, note = "" } = req.body || {};
      if (!staffId || !month || !year) {
        return res.status(400).json({ success: false, message: "User, Month, and Year are required" });
      }

      const duplicate = await HumanResource.findOne({
        school,
        resource: "payroll",
        "data.staffId": String(staffId),
        "data.month": String(month),
        "data.year": String(year),
      }).lean();

      if (duplicate) {
        return res.status(400).json({
          success: false,
          message: `Payroll already generated for ${month} ${year}`,
        });
      }

      const staffDoc = await HumanResource.findOne({
        _id: staffId,
        school,
        resource: { $in: ["add-staff", "manage-staff"] },
      }).lean();

      if (!staffDoc) {
        return res.status(404).json({ success: false, message: "Staff member not found" });
      }

      const basicSalary = Number(staffDoc.data?.basicSalary || 0);
      const allowAmt = Number(allowances || 0);
      const deductAmt = Number(deductions || 0);
      const totalSalary = Math.max(0, basicSalary + allowAmt - deductAmt);
      const generatedBy = req.user?.name || req.user?.username || req.user?.email || "Admin";

      const record = await HumanResource.create({
        school,
        resource: "payroll",
        data: {
          staffId: String(staffDoc._id),
          generatedBy,
          username: staffDoc.data?.username || "",
          name: staffDoc.data?.name || "",
          designation: staffDoc.data?.designation || "",
          month: String(month),
          year: String(year),
          basicSalary,
          allowances: allowAmt,
          deductions: deductAmt,
          totalSalary,
          paidBy: "",
          note: String(note || ""),
          paymentMethod: "",
          paymentStatus: "Pending",
        },
        status: "Active",
        createdBy: req.user?.id,
      });

      return res.status(201).json({ success: true, data: record, message: "Payroll generated successfully" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to generate payroll", error: error.message });
    }
  },

  payPayroll: async (req, res) => {
    try {
      const { id } = req.params;
      const { paymentMethod = "Cash", note = "", totalSalary } = req.body || {};
      const existing = await HumanResource.findOne({
        _id: id,
        school: schoolId(req),
        resource: "payroll",
      });
      if (!existing) {
        return res.status(404).json({ success: false, message: "Payroll record not found" });
      }

      const paidBy = req.user?.name || req.user?.username || req.user?.email || "Admin";
      existing.data = {
        ...(existing.data || {}),
        paymentMethod,
        note: note || existing.data?.note || "",
        totalSalary: totalSalary !== undefined ? Number(totalSalary) : existing.data?.totalSalary,
        paidBy,
        paymentStatus: "Paid",
        paidAt: new Date().toISOString(),
      };
      existing.markModified("data");
      await existing.save();

      return res.json({ success: true, data: existing, message: "Payroll payment recorded" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to record payroll payment", error: error.message });
    }
  },

  updatePayrollStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }
      const record = await HumanResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: "payroll" },
        { $set: { status } },
        { new: true }
      ).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: "Payroll record not found" });
      }
      return res.json({ success: true, data: record, message: `Payroll marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update payroll status", error: error.message });
    }
  },

  getStaffAttendance: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        date = new Date().toISOString().slice(0, 10),
        role = "",
        designation = "",
        attendanceStatus = "",
      } = req.query || {};

      const [staffDocs, attendanceDocs] = await Promise.all([
        HumanResource.find({
          school,
          resource: { $in: ["add-staff", "manage-staff"] },
          status: { $ne: "Inactive" },
        })
          .sort({ createdAt: 1 })
          .lean(),
        HumanResource.find({
          school,
          resource: "staff-attendance",
          "data.date": String(date),
        }).lean(),
      ]);

      const attMap = new Map();
      for (const att of attendanceDocs) {
        const sid = String(att.data?.staffId || "");
        if (sid) attMap.set(sid, att.data || {});
      }

      let rows = staffDocs.map((s) => {
        const d = s.data || {};
        const att = attMap.get(String(s._id)) || {};
        return {
          _id: String(s._id),
          username: d.username || "",
          name: d.name || "",
          staffRole: d.staffRole || "",
          designation: d.designation || "",
          contactNumber: d.contactNumber || "",
          date: String(date),
          attendanceStatus: att.status || "",
          checkIn: att.checkIn || "",
          checkOut: att.checkOut || "",
        };
      });

      if (String(role).trim()) {
        const rQ = String(role).trim().toLowerCase();
        rows = rows.filter((r) => String(r.staffRole || "").toLowerCase() === rQ);
      }
      if (String(designation).trim()) {
        const dQ = String(designation).trim().toLowerCase();
        rows = rows.filter((r) => String(r.designation || "").toLowerCase() === dQ);
      }
      if (String(attendanceStatus).trim()) {
        const aQ = String(attendanceStatus).trim().toLowerCase();
        rows = rows.filter((r) => String(r.attendanceStatus || "").toLowerCase() === aQ);
      }

      return res.json({ success: true, data: rows });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load staff attendance", error: error.message });
    }
  },

  markStaffAttendance: async (req, res) => {
    try {
      const school = schoolId(req);
      const { staffId, date, status, checkIn = "", checkOut = "" } = req.body || {};
      if (!staffId || !date || !status) {
        return res.status(400).json({ success: false, message: "Staff, Date, and Status are required" });
      }

      const markedBy = req.user?.name || req.user?.username || req.user?.email || "Admin";
      const existing = await HumanResource.findOne({
        school,
        resource: "staff-attendance",
        "data.staffId": String(staffId),
        "data.date": String(date),
      });

      const payloadData = {
        staffId: String(staffId),
        date: String(date),
        status: String(status),
        checkIn: String(checkIn || ""),
        checkOut: String(checkOut || ""),
        markedBy,
      };

      if (existing) {
        existing.data = payloadData;
        existing.markModified("data");
        await existing.save();
      } else {
        await HumanResource.create({
          school,
          resource: "staff-attendance",
          data: payloadData,
          status: "Active",
          createdBy: req.user?.id,
        });
      }

      return res.json({
        success: true,
        data: { staffId: String(staffId), date: String(date), attendanceStatus: String(status), checkIn, checkOut },
        message: `Marked ${status}`,
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to mark staff attendance", error: error.message });
    }
  },
};
