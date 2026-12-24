const School = require("../model/role/school.model");
const Leave = require("../model/leave.model");
const LeaveResource = require("../model/leaveResource.model");
const HumanResource = require("../model/humanResource.model");
const Teacher = require("../model/role/teacher.model");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const formatDateDMY = (d) => {
  if (!d) return "-";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d);
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const yyyy = dt.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
};

const getStaffLeaveReport = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const [schoolDoc, leaveDocs, leaveResourceDocs, staffDocs, teacherDocs] =
      await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        Leave.find({ school, applicant_type: "Teacher" }).sort({ createdAt: -1 }).lean(),
        LeaveResource.find({
          school,
          resource: { $in: ["apply-staff", "staff-requests"] },
        })
          .sort({ createdAt: -1 })
          .lean(),
        HumanResource.find({ school, resource: { $in: ["add-staff", "manage-staff"] } })
          .select("_id data.username data.name")
          .lean(),
        Teacher.find({ school }).select("_id name email").lean(),
      ]);

    const staffMap = new Map(
      staffDocs.map((s) => [
        String(s._id),
        s.data?.username || s.data?.name || String(s._id),
      ])
    );
    const teacherMap = new Map(
      teacherDocs.map((t) => [String(t._id), t.name || t.email || String(t._id)])
    );

    const rows = [];

    for (const lr of leaveResourceDocs) {
      const d = lr.data || {};
      const sid = String(d.staffId || d.employeeId || d.username || "");
      const staffLabel =
        d.staffUsername ||
        d.username ||
        staffMap.get(sid) ||
        d.staffName ||
        d.name ||
        sid ||
        "-";
      const fromDt = d.fromDate || d.from_date || d.startDate;
      const toDt = d.toDate || d.to_date || d.endDate;
      let days = Number(d.days ?? d.noOfDays ?? d.totalDays ?? 0);
      if (!days && fromDt && toDt) {
        const diff = Math.round(
          (new Date(toDt).getTime() - new Date(fromDt).getTime()) / (1000 * 60 * 60 * 24)
        );
        if (Number.isFinite(diff) && diff >= 0) days = diff + 1;
      }

      rows.push({
        _id: String(lr._id),
        staffId: staffLabel,
        leaveType: d.leaveType || d.leave_type || d.type || "-",
        fromDate: formatDateDMY(fromDt),
        toDate: formatDateDMY(toDt),
        noOfDays: days || 0,
        approveLeave: d.approvalStatus || d.approveStatus || lr.status || "Pending",
      });
    }

    for (const l of leaveDocs) {
      const appId = String(l.applicant || "");
      const staffLabel = staffMap.get(appId) || teacherMap.get(appId) || appId || "-";
      rows.push({
        _id: String(l._id),
        staffId: staffLabel,
        leaveType: l.leave_type || "-",
        fromDate: formatDateDMY(l.from_date),
        toDate: formatDateDMY(l.to_date),
        noOfDays: Number(l.days || 0),
        approveLeave: l.status || "Pending",
      });
    }

    return res.json({
      success: true,
      data: rows,
      schoolInfo: schoolDoc || {},
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load staff leave report",
      error: error.message,
    });
  }
};

module.exports = {
  getStaffLeaveReport,
};
