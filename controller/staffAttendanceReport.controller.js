const School = require("../model/role/school.model");
const HumanResource = require("../model/humanResource.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const AccessControlResource = require("../model/accessControlResource.model");
const RbacRole = require("../model/rbac/Role.model");
const { seedSchoolRbac } = require("../services/rbacSeed.service");
const { canonicalRbacRoleName } = require("../utils/rbacRoleNames");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const statusToCode = (status) => {
  const s = String(status || "").trim().toLowerCase();
  if (s === "present") return "P";
  if (s === "absent") return "A";
  if (s === "half day" || s === "halfday") return "HD";
  if (s === "late") return "L";
  if (s === "holiday") return "H";
  if (s === "leave" || s === "lv" || s === "on leave") return "LV";
  return "-";
};

const getStaffAttendanceFilters = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    await seedSchoolRbac(school);
    const [schoolDoc, staffDocs, masterRoles, accessRoles, rbacRoles, attDocs] = await Promise.all([
      School.findById(school).select("school_name address phone email school_image").lean(),
      HumanResource.find({ school, resource: { $in: ["add-staff", "manage-staff"] } })
        .select("data.staffRole createdAt")
        .lean(),
      MasterConfiguration.find({ school, active: { $ne: false }, module: "staff-role" })
        .select("name data")
        .lean(),
      AccessControlResource.find({
        school,
        resource: { $in: ["roles", "role", "user-roles"] },
      })
        .select("data")
        .lean(),
      RbacRole.find({ school, active: { $ne: false } })
        .select("name key")
        .lean(),
      HumanResource.find({ school, resource: "staff-attendance" })
        .select("data.date createdAt")
        .lean(),
    ]);

    const roleSet = new Set();
    const addRole = (value) => {
      const role = canonicalRbacRoleName(value).toUpperCase();
      if (role) roleSet.add(role);
    };
    for (const rDoc of rbacRoles) {
      addRole(rDoc.name);
    }
    for (const s of staffDocs) {
      addRole(s.data?.staffRole);
    }
    for (const m of masterRoles) {
      addRole(m.name || m.data?.name || m.data?.title);
    }
    for (const a of accessRoles) {
      addRole(a.data?.name || a.data?.roleName || a.data?.title);
    }

    const roles = ["All", ...Array.from(roleSet).sort((a, b) => a.localeCompare(b))];

    const yearSet = new Set([new Date().getFullYear()]);
    for (const att of attDocs) {
      const rawDate = String(att.data?.date || "").trim();
      const y = rawDate ? Number(rawDate.slice(0, 4)) : new Date(att.createdAt).getFullYear();
      if (Number.isFinite(y) && y > 1900) yearSet.add(y);
    }
    for (const s of staffDocs) {
      if (s.createdAt) {
        const y = new Date(s.createdAt).getFullYear();
        if (Number.isFinite(y)) yearSet.add(y);
      }
    }
    const years = Array.from(yearSet).sort((a, b) => b - a);

    return res.json({
      success: true,
      data: {
        schoolInfo: schoolDoc || {},
        roles,
        years,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load staff attendance filters",
      error: error.message,
    });
  }
};

const getStaffAttendanceReport = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const role = String(req.query?.role || "").trim();
    const month = Number(req.query?.month);
    const year = Number(req.query?.year);

    if (!role || !month || !year) {
      return res.status(400).json({
        success: false,
        message: "Role, Month, and Year are required",
      });
    }

    const daysInMonth = new Date(year, month, 0).getDate();
    const monthPrefix = `${year}-${String(month).padStart(2, "0")}-`;

    const [schoolDoc, staffDocs, attendanceDocs] = await Promise.all([
      School.findById(school).select("school_name address phone email school_image").lean(),
      HumanResource.find({ school, resource: { $in: ["add-staff", "manage-staff"] } })
        .sort({ createdAt: 1 })
        .lean(),
      HumanResource.find({
        school,
        resource: "staff-attendance",
        "data.date": { $regex: `^${monthPrefix}` },
      }).lean(),
    ]);

    const roleLower = role.toLowerCase();
    const filteredStaff = staffDocs.filter((s) => {
      if ((s.status || "Active") === "Inactive") return false;
      if (roleLower === "all") return true;
      return String(s.data?.staffRole || "").trim().toLowerCase() === roleLower;
    });

    const attByStaffDay = new Map();
    for (const att of attendanceDocs) {
      const sid = String(att.data?.staffId || "").trim();
      const dateStr = String(att.data?.date || "").trim();
      if (!sid || !dateStr.startsWith(monthPrefix)) continue;
      const dayNum = Number(dateStr.slice(8, 10));
      if (!Number.isFinite(dayNum) || dayNum < 1 || dayNum > daysInMonth) continue;

      if (!attByStaffDay.has(sid)) {
        attByStaffDay.set(sid, new Map());
      }
      attByStaffDay.get(sid).set(dayNum, {
        code: statusToCode(att.data?.status),
        checkIn: String(att.data?.checkIn || "").trim(),
        checkOut: String(att.data?.checkOut || "").trim(),
      });
    }

    const days = Array.from({ length: daysInMonth }, (_, i) => {
      const day = i + 1;
      const d = new Date(year, month - 1, day);
      const weekday = d.toLocaleDateString("en-US", { weekday: "short" });
      return { day, weekday };
    });

    const rows = filteredStaff.map((s) => {
      const sid = String(s._id);
      const d = s.data || {};
      const dayMap = attByStaffDay.get(sid) || new Map();
      const daily = {};
      let pCount = 0;
      let aCount = 0;
      let hdCount = 0;
      let lCount = 0;
      let lvCount = 0;

      for (let day = 1; day <= daysInMonth; day += 1) {
        const entry = dayMap.get(day) || { code: "-", checkIn: "", checkOut: "" };
        daily[day] = entry;
        if (entry.code === "P") pCount += 1;
        else if (entry.code === "A") aCount += 1;
        else if (entry.code === "HD") hdCount += 1;
        else if (entry.code === "L") lCount += 1;
        else if (entry.code === "LV") lvCount += 1;
      }

      return {
        _id: sid,
        staffId: sid,
        username: d.username || "-",
        staffName: d.name || "-",
        role: d.staffRole || "-",
        contact: d.contactNumber || "-",
        pCount,
        aCount,
        hdCount,
        lCount,
        lvCount,
        daily,
      };
    });

    const monthName = new Date(year, month - 1, 1).toLocaleDateString("en-US", {
      month: "long",
    });

    return res.json({
      success: true,
      data: rows,
      days,
      month,
      monthName,
      year,
      role,
      schoolInfo: schoolDoc || {},
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load staff attendance report",
      error: error.message,
    });
  }
};

module.exports = {
  getStaffAttendanceFilters,
  getStaffAttendanceReport,
};
