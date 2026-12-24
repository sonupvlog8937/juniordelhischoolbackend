const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Attendance = require("../model/attendance.model");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const formatYMD = (d) => {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
};

const getClasswiseAttendanceReport = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const rawDate = String(req.query?.date || "").trim();
    const targetDate = rawDate ? new Date(`${rawDate}T00:00:00`) : new Date();
    const validDate = Number.isNaN(targetDate.getTime()) ? new Date() : targetDate;
    const dateStr = rawDate && !Number.isNaN(targetDate.getTime()) ? rawDate : formatYMD(validDate);

    const startOfDay = new Date(`${dateStr}T00:00:00.000Z`);
    const endOfDay = new Date(`${dateStr}T23:59:59.999Z`);
    // Also cover local-timezone midnight records saved around the same calendar day
    const localStart = new Date(validDate.getFullYear(), validDate.getMonth(), validDate.getDate(), 0, 0, 0, 0);
    const localEnd = new Date(validDate.getFullYear(), validDate.getMonth(), validDate.getDate(), 23, 59, 59, 999);
    const queryStart = localStart < startOfDay ? localStart : startOfDay;
    const queryEnd = localEnd > endOfDay ? localEnd : endOfDay;

    const [schoolDoc, classes, admissions, attendanceDocs] = await Promise.all([
      School.findById(school).select("school_name address phone email school_image").lean(),
      ClassModel.find({ school }).select("_id class_text class_num").sort({ class_num: 1, class_text: 1 }).lean(),
      StudentAdmission.find({ school }).select("class studentStatus").lean(),
      Attendance.find({
        school,
        date: { $gte: queryStart, $lte: queryEnd },
      })
        .select("class status date")
        .lean(),
    ]);

    const totalByClass = new Map();
    for (const st of admissions) {
      const statusNorm = String(st.studentStatus || "").trim().toUpperCase();
      if (statusNorm.includes("DROP") || statusNorm.includes("GRAD") || statusNorm.includes("PASS")) {
        continue;
      }
      const cid = String(st.class || "");
      if (!cid) continue;
      totalByClass.set(cid, (totalByClass.get(cid) || 0) + 1);
    }

    const countsByClass = new Map();
    for (const att of attendanceDocs) {
      const attDate = new Date(att.date);
      if (Number.isNaN(attDate.getTime())) continue;
      // Match calendar date in either UTC or local time
      const utcYmd = attDate.toISOString().slice(0, 10);
      const localYmd = formatYMD(attDate);
      if (utcYmd !== dateStr && localYmd !== dateStr) continue;

      const cid = String(att.class || "");
      if (!cid) continue;
      if (!countsByClass.has(cid)) {
        countsByClass.set(cid, { present: 0, absent: 0, halfDay: 0, late: 0 });
      }
      const entry = countsByClass.get(cid);
      const st = String(att.status || "").trim().toLowerCase();
      if (st === "present") entry.present += 1;
      else if (st === "absent") entry.absent += 1;
      else if (st === "half day" || st === "halfday") entry.halfDay += 1;
      else if (st === "late") entry.late += 1;
    }

    const rows = classes.map((cls) => {
      const cid = String(cls._id);
      const c = countsByClass.get(cid) || { present: 0, absent: 0, halfDay: 0, late: 0 };
      const total = totalByClass.get(cid) || 0;
      return {
        _id: cid,
        classId: cid,
        className: cls.class_text || "",
        total,
        present: c.present,
        absent: c.absent,
        halfDay: c.halfDay,
        late: c.late,
      };
    });

    const totals = rows.reduce(
      (acc, r) => {
        acc.total += r.total;
        acc.present += r.present;
        acc.absent += r.absent;
        acc.halfDay += r.halfDay;
        acc.late += r.late;
        return acc;
      },
      { total: 0, present: 0, absent: 0, halfDay: 0, late: 0 }
    );

    return res.json({
      success: true,
      date: dateStr,
      data: rows,
      totals,
      schoolInfo: schoolDoc || {},
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load classwise attendance report",
      error: error.message,
    });
  }
};

module.exports = {
  getClasswiseAttendanceReport,
};
