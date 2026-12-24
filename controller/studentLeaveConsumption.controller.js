const mongoose = require("mongoose");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const Leave = require("../model/leave.model");
const StudentInfoActivity = require("../model/studentInfoActivity.model");

const schoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

function escapeCsv(val) {
  if (val === null || val === undefined) return "";
  const str = String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

async function computeConsumptionData(school, filters = {}) {
  const { classId = "", section = "", search = "", sortBy = "", sortDir = "asc" } = filters;

  const studentQuery = {
    school,
    isDisabled: { $ne: true },
    status: { $ne: "Inactive" },
  };
  if (classId && mongoose.Types.ObjectId.isValid(classId)) {
    studentQuery.class = classId;
  }
  if (section) {
    studentQuery.section = new RegExp(`^${String(section).trim()}$`, "i");
  }

  const students = await StudentAdmission.find(studentQuery)
    .populate("class", "class_text class_num")
    .select("_id admissionNo rollNumber firstName lastName class section studentUser")
    .lean();

  const admIds = students.map((s) => s._id);
  const userIds = students.map((s) => s.studentUser).filter(Boolean);
  const allApplicantIds = [...admIds, ...userIds];

  const [approvedLeaves, quotaDocs] = await Promise.all([
    allApplicantIds.length
      ? Leave.find({
          school,
          applicant_type: "Student",
          status: "Approved",
          applicant: { $in: allApplicantIds },
        })
          .select("applicant days")
          .lean()
      : [],
    admIds.length
      ? StudentInfoActivity.find({
          school,
          resource: "leave-quota",
          status: { $ne: "Inactive" },
          student: { $in: admIds },
        })
          .select("student data")
          .lean()
      : [],
  ]);

  const consumedByApplicant = new Map();
  for (const lv of approvedLeaves) {
    const key = String(lv.applicant);
    consumedByApplicant.set(key, (consumedByApplicant.get(key) || 0) + Number(lv.days || 0));
  }

  const allowanceByStudent = new Map();
  for (const q of quotaDocs) {
    const key = String(q.student);
    const d = q.data || {};
    const days = Number(d.totalDays ?? d.days ?? d.quota ?? d.allowance ?? d.limit ?? 0) || 0;
    allowanceByStudent.set(key, (allowanceByStudent.get(key) || 0) + days);
  }

  const searchLower = String(search || "").trim().toLowerCase();

  let rows = students.map((s) => {
    const admKey = String(s._id);
    const userKey = s.studentUser ? String(s.studentUser) : "";
    const name = [s.firstName, s.lastName].filter(Boolean).join(" ").trim();
    const consumed =
      (consumedByApplicant.get(admKey) || 0) +
      (userKey && userKey !== admKey ? consumedByApplicant.get(userKey) || 0 : 0);
    const allowance = allowanceByStudent.get(admKey) || 0;
    const remaining = Math.max(0, allowance - consumed);

    return {
      _id: admKey,
      admNo: s.admissionNo || "",
      rollNo: s.rollNumber || "",
      name,
      className: s.class?.class_text || "",
      classNum: s.class?.class_num ?? 999,
      section: s.section || "",
      consumed,
      remaining,
      allowance,
    };
  });

  if (searchLower) {
    rows = rows.filter(
      (r) =>
        r.name.toLowerCase().includes(searchLower) ||
        r.admNo.toLowerCase().includes(searchLower) ||
        r.rollNo.toLowerCase().includes(searchLower)
    );
  }

  if (sortBy === "consumed" || sortBy === "remaining") {
    const mult = sortDir === "desc" ? -1 : 1;
    rows.sort((a, b) => (a[sortBy] - b[sortBy]) * mult);
  } else {
    rows.sort((a, b) => {
      const clsCmp = a.className.localeCompare(b.className);
      if (clsCmp !== 0) return clsCmp;
      return a.name.localeCompare(b.name);
    });
  }

  let totalConsumed = 0;
  let totalRemaining = 0;
  let totalAllowance = 0;
  for (const r of rows) {
    totalConsumed += r.consumed;
    totalRemaining += r.remaining;
    totalAllowance += r.allowance;
  }

  return {
    summary: {
      students: rows.length,
      leaveConsumed: totalConsumed,
      leaveRemaining: totalRemaining,
      allowancePerStudent: rows.length > 0 ? Number((totalAllowance / rows.length).toFixed(1)) : 0,
    },
    records: rows,
  };
}

module.exports = {
  getOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      const [classes, sectionDocs, admSections] = await Promise.all([
        ClassModel.find({ school }).select("_id class_text class_num").sort({ class_num: 1, class_text: 1 }).lean(),
        Section.find({ school, active: { $ne: false } }).select("name").sort({ position: 1, name: 1 }).lean(),
        StudentAdmission.distinct("section", { school, section: { $nin: ["", null] } }),
      ]);

      const sections = [
        ...new Set([
          ...sectionDocs.map((s) => String(s.name || "").trim()).filter(Boolean),
          ...admSections.map((s) => String(s || "").trim()).filter(Boolean),
        ]),
      ].sort((a, b) => a.localeCompare(b));

      return res.json({
        success: true,
        data: {
          classes: classes.map((c) => ({ _id: String(c._id), label: c.class_text })),
          sections,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load student leave consumption options",
        error: error.message,
      });
    }
  },

  getReport: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        classId = "",
        section = "",
        search = "",
        sortBy = "",
        sortDir = "asc",
        page = 1,
        limit = 25,
      } = req.query || {};

      const data = await computeConsumptionData(school, {
        classId,
        section,
        search,
        sortBy,
        sortDir,
      });

      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.min(200, Math.max(1, parseInt(limit, 10) || 25));
      const total = data.records.length;
      const totalPages = Math.max(1, Math.ceil(total / limitNum));
      const startIdx = (pageNum - 1) * limitNum;
      const pagedRecords = data.records.slice(startIdx, startIdx + limitNum);

      return res.json({
        success: true,
        data: {
          summary: data.summary,
          records: pagedRecords,
          pagination: {
            page: pageNum,
            limit: limitNum,
            total,
            totalPages,
          },
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load student leave consumption report",
        error: error.message,
      });
    }
  },

  exportCsv: async (req, res) => {
    try {
      const school = schoolId(req);
      const { classId = "", section = "", search = "", sortBy = "", sortDir = "asc" } = req.query || {};
      const data = await computeConsumptionData(school, {
        classId,
        section,
        search,
        sortBy,
        sortDir,
      });

      const headers = ["Adm No", "Roll No", "Name", "Class", "Section", "Consumed", "Remaining", "Of Total"];
      const lines = [headers.map(escapeCsv).join(",")];
      for (const r of data.records) {
        lines.push(
          [r.admNo, r.rollNo, r.name, r.className, r.section, r.consumed, r.remaining, `${r.consumed}/${r.allowance}`]
            .map(escapeCsv)
            .join(",")
        );
      }

      const fileName = `student-leave-consumption-${new Date().toISOString().split("T")[0]}.csv`;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      return res.send(`\uFEFF${lines.join("\r\n")}`);
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to export student leave consumption report",
        error: error.message,
      });
    }
  },
};
