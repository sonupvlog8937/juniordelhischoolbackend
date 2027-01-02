const mongoose = require("mongoose");
const Leave = require("../model/leave.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const { sortByRollAsc } = require("../utils/studentRollSort");

const schoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

function escapeCsv(val) {
  if (val === null || val === undefined) return "";
  const str = String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatDate(d) {
  if (!d) return "";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toISOString().split("T")[0];
}

async function computeStudentLeaveData(school, filters = {}) {
  const { classId = "", section = "", status = "", startDate = "", endDate = "" } = filters;

  const query = {
    school,
    applicant_type: "Student",
  };

  if (status) {
    query.status = new RegExp(`^${String(status).trim()}$`, "i");
  }

  if (startDate || endDate) {
    const dateRange = {};
    if (startDate) {
      const from = new Date(`${startDate}T00:00:00.000Z`);
      if (!Number.isNaN(from.getTime())) dateRange.$gte = from;
    }
    if (endDate) {
      const to = new Date(`${endDate}T23:59:59.999Z`);
      if (!Number.isNaN(to.getTime())) dateRange.$lte = to;
    }
    if (Object.keys(dateRange).length) {
      query.from_date = dateRange;
    }
  }

  const leaves = await Leave.find(query)
    .populate({
      path: "applicant",
      select: "name email roll_number student_class",
      populate: { path: "student_class", select: "class_text" },
    })
    .populate("approved_by", "name")
    .sort({ createdAt: -1, from_date: -1 })
    .lean();

  const applicantIds = [
    ...new Set(
      leaves
        .map((l) => (l.applicant?._id || l.applicant))
        .filter((id) => id && mongoose.Types.ObjectId.isValid(id))
        .map(String)
    ),
  ];

  const admDocs = applicantIds.length
    ? await StudentAdmission.find({
        school,
        $or: [{ studentUser: { $in: applicantIds } }, { _id: { $in: applicantIds } }],
      })
        .populate("class", "class_text")
        .select("_id studentUser username admissionNo rollNumber firstName lastName class section")
        .lean()
    : [];

  const admByUserId = new Map();
  for (const adm of admDocs) {
    if (adm.studentUser) admByUserId.set(String(adm.studentUser), adm);
    admByUserId.set(String(adm._id), adm);
  }

  let targetClassName = "";
  if (classId && mongoose.Types.ObjectId.isValid(classId)) {
    const cls = await ClassModel.findOne({ _id: classId, school }).select("class_text").lean();
    targetClassName = String(cls?.class_text || "").trim().toLowerCase();
  }
  const targetSection = String(section || "").trim().toLowerCase();

  const enriched = [];
  for (const l of leaves) {
    const appId = String(l.applicant?._id || l.applicant || "");
    const adm = admByUserId.get(appId);

    const studentName =
      l.applicant?.name ||
      [adm?.firstName, adm?.lastName].filter(Boolean).join(" ") ||
      "Student";
    const username = adm?.username || adm?.admissionNo || l.applicant?.roll_number || l.applicant?.email || "";
    const className =
      adm?.class?.class_text ||
      l.applicant?.student_class?.class_text ||
      "";
    const secName = adm?.section || "";

    if (targetClassName && className.trim().toLowerCase() !== targetClassName) {
      continue;
    }
    if (targetSection && secName.trim().toLowerCase() !== targetSection) {
      continue;
    }

    const normalizedStatus = String(l.status || "Pending").trim();
    const days = Number(l.days || 0);

    enriched.push({
      _id: String(l._id),
      studentId: appId,
      studentName,
      username,
      rollNo: adm?.rollNumber || l.applicant?.roll_number || "",
      className,
      section: secName,
      leaveType: l.leave_type || "",
      fromDate: formatDate(l.from_date),
      toDate: formatDate(l.to_date),
      days,
      status: normalizedStatus,
      appliedDate: formatDate(l.createdAt),
      approvedBy: l.approved_by?.name || "",
      reason: l.reason || "",
    });
  }

  // Summary KPIs
  let approved = 0;
  let rejected = 0;
  let pending = 0;
  let approvedDays = 0;
  const uniqueStudents = new Set();
  const byClassMap = new Map();
  const byLeaveTypeMap = new Map();

  for (const item of enriched) {
    if (item.studentId) uniqueStudents.add(item.studentId);
    const stLower = item.status.toLowerCase();
    if (stLower === "approved") {
      approved += 1;
      approvedDays += item.days;
    } else if (stLower === "rejected") {
      rejected += 1;
    } else {
      pending += 1;
    }

    // By Class
    const clsKey = item.className || "Unassigned";
    if (!byClassMap.has(clsKey)) {
      byClassMap.set(clsKey, { className: clsKey, leaves: 0, approvedDays: 0 });
    }
    const clsEntry = byClassMap.get(clsKey);
    clsEntry.leaves += 1;
    if (stLower === "approved") {
      clsEntry.approvedDays += item.days;
    }

    // By Leave Type
    const typeKey = item.leaveType ? item.leaveType : "Untyped";
    if (!byLeaveTypeMap.has(typeKey)) {
      byLeaveTypeMap.set(typeKey, { leaveType: typeKey, leaves: 0, days: 0 });
    }
    const typeEntry = byLeaveTypeMap.get(typeKey);
    typeEntry.leaves += 1;
    typeEntry.days += item.days;
  }

  const sortedEnriched = sortByRollAsc(enriched);

  return {
    summary: {
      totalLeaves: sortedEnriched.length,
      approved,
      rejected,
      pending,
      approvedDays,
      students: uniqueStudents.size,
    },
    records: sortedEnriched,
    byClass: Array.from(byClassMap.values()).sort((a, b) => b.leaves - a.leaves),
    byLeaveType: Array.from(byLeaveTypeMap.values()).sort((a, b) => b.leaves - a.leaves),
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

      const sectionNames = [
        ...new Set([
          ...sectionDocs.map((s) => String(s.name || "").trim()).filter(Boolean),
          ...admSections.map((s) => String(s || "").trim()).filter(Boolean),
        ]),
      ].sort((a, b) => a.localeCompare(b));

      const enumStatuses = Leave.schema.path("status")?.enumValues || [];
      const orderedStatuses = ["Approved", "Rejected", "Pending"].filter((s) =>
        enumStatuses.includes(s)
      );

      return res.json({
        success: true,
        data: {
          classes: classes.map((c) => ({ _id: String(c._id), label: c.class_text })),
          sections: sectionNames,
          statuses: orderedStatuses.length ? orderedStatuses : enumStatuses,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load student leave report options",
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
        status = "",
        startDate = "",
        endDate = "",
        page = 1,
        limit = 10,
      } = req.query || {};

      const data = await computeStudentLeaveData(school, {
        classId,
        section,
        status,
        startDate,
        endDate,
      });

      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));
      const total = data.records.length;
      const totalPages = Math.max(1, Math.ceil(total / limitNum));
      const startIdx = (pageNum - 1) * limitNum;
      const pagedRecords = data.records.slice(startIdx, startIdx + limitNum);

      return res.json({
        success: true,
        data: {
          summary: data.summary,
          records: pagedRecords,
          byClass: data.byClass,
          byLeaveType: data.byLeaveType,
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
        message: "Unable to load student leave report",
        error: error.message,
      });
    }
  },

  exportCsv: async (req, res) => {
    try {
      const school = schoolId(req);
      const { classId = "", section = "", status = "", startDate = "", endDate = "" } = req.query || {};
      const data = await computeStudentLeaveData(school, {
        classId,
        section,
        status,
        startDate,
        endDate,
      });

      const headers = [
        "Student",
        "Roll No",
        "Username",
        "Class",
        "Section",
        "Leave Type",
        "From",
        "To",
        "Days",
        "Status",
        "Applied",
        "Approved By",
      ];

      const lines = [headers.map(escapeCsv).join(",")];
      for (const r of data.records) {
        lines.push(
          [
            r.studentName,
            r.rollNo || "",
            r.username,
            r.className,
            r.section,
            r.leaveType || "Untyped",
            r.fromDate,
            r.toDate,
            r.days,
            r.status.toUpperCase(),
            r.appliedDate,
            r.approvedBy,
          ]
            .map(escapeCsv)
            .join(",")
        );
      }

      const fileName = `student-leave-report-${new Date().toISOString().split("T")[0]}.csv`;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      return res.send(`\uFEFF${lines.join("\r\n")}`);
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to export student leave report",
        error: error.message,
      });
    }
  },
};
