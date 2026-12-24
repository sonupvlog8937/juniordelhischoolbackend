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

const getSectionwiseAttendanceReport = async (req, res) => {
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
    const localStart = new Date(validDate.getFullYear(), validDate.getMonth(), validDate.getDate(), 0, 0, 0, 0);
    const localEnd = new Date(validDate.getFullYear(), validDate.getMonth(), validDate.getDate(), 23, 59, 59, 999);
    const queryStart = localStart < startOfDay ? localStart : startOfDay;
    const queryEnd = localEnd > endOfDay ? localEnd : endOfDay;

    const [schoolDoc, classes, admissions, attendanceDocs] = await Promise.all([
      School.findById(school).select("school_name address phone email school_image").lean(),
      ClassModel.find({ school }).select("_id class_text class_num").sort({ class_num: 1, class_text: 1 }).lean(),
      StudentAdmission.find({ school }).select("class section studentStatus").lean(),
      Attendance.find({
        school,
        date: { $gte: queryStart, $lte: queryEnd },
      })
        .select("class section status date")
        .lean(),
    ]);

    const classMetaMap = new Map(
      classes.map((c, idx) => [
        String(c._id),
        { className: c.class_text || "", order: c.class_num ?? idx },
      ])
    );

    const totalByClassSec = new Map();
    const pairSet = new Map();

    const ensurePair = (cid, sec) => {
      const key = `${cid}__${sec}`;
      if (!pairSet.has(key)) {
        pairSet.set(key, { key, classId: cid, section: sec });
      }
      return key;
    };

    for (const st of admissions) {
      const statusNorm = String(st.studentStatus || "").trim().toUpperCase();
      if (statusNorm.includes("DROP") || statusNorm.includes("GRAD") || statusNorm.includes("PASS")) {
        continue;
      }
      const cid = String(st.class || "");
      if (!cid || !classMetaMap.has(cid)) continue;
      const sec = String(st.section || "").trim() || "A";
      const key = ensurePair(cid, sec);
      totalByClassSec.set(key, (totalByClassSec.get(key) || 0) + 1);
    }

    const countsByClassSec = new Map();
    for (const att of attendanceDocs) {
      const attDate = new Date(att.date);
      if (Number.isNaN(attDate.getTime())) continue;
      const utcYmd = attDate.toISOString().slice(0, 10);
      const localYmd = formatYMD(attDate);
      if (utcYmd !== dateStr && localYmd !== dateStr) continue;

      const cid = String(att.class || "");
      if (!cid || !classMetaMap.has(cid)) continue;
      const sec = String(att.section || "").trim() || "A";
      const key = ensurePair(cid, sec);

      if (!countsByClassSec.has(key)) {
        countsByClassSec.set(key, { present: 0, absent: 0, halfDay: 0, late: 0 });
      }
      const entry = countsByClassSec.get(key);
      const st = String(att.status || "").trim().toLowerCase();
      if (st === "present") entry.present += 1;
      else if (st === "absent") entry.absent += 1;
      else if (st === "half day" || st === "halfday") entry.halfDay += 1;
      else if (st === "late") entry.late += 1;
    }

    const rows = Array.from(pairSet.values())
      .map((pair) => {
        const meta = classMetaMap.get(pair.classId) || { className: "", order: 9999 };
        const c = countsByClassSec.get(pair.key) || {
          present: 0,
          absent: 0,
          halfDay: 0,
          late: 0,
        };
        return {
          _id: pair.key,
          classId: pair.classId,
          className: meta.className,
          section: pair.section,
          classOrder: meta.order,
          total: totalByClassSec.get(pair.key) || 0,
          present: c.present,
          absent: c.absent,
          halfDay: c.halfDay,
          late: c.late,
        };
      })
      .sort((a, b) => {
        if (a.className !== b.className) return a.className.localeCompare(b.className);
        return a.section.localeCompare(b.section);
      })
      .map(({ classOrder, ...rest }) => rest);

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
      message: "Failed to load sectionwise attendance report",
      error: error.message,
    });
  }
};

module.exports = {
  getSectionwiseAttendanceReport,
};
