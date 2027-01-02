const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const { sortByRollAsc } = require("../utils/studentRollSort");
const Attendance = require("../model/attendance.model");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const statusToCode = (status) => {
  const s = String(status || "").trim().toLowerCase();
  if (s === "present") return "P";
  if (s === "absent") return "A";
  if (s === "half day" || s === "halfday") return "HD";
  if (s === "late") return "L";
  if (s === "holiday") return "H";
  return "-";
};

const getStudentAttendanceFilters = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const [schoolDoc, classes, sectionDocs, admSections, attDates, admDates] =
      await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        ClassModel.find({ school })
          .select("_id class_text class_num")
          .sort({ class_num: 1, class_text: 1 })
          .lean(),
        Section.find({ school, active: { $ne: false } })
          .select("name")
          .sort({ position: 1, name: 1 })
          .lean(),
        StudentAdmission.distinct("section", { school, section: { $nin: ["", null] } }),
        Attendance.find({ school }).select("date").lean(),
        StudentAdmission.find({ school }).select("admissionDate createdAt").lean(),
      ]);

    const sections = [
      ...new Set([
        ...sectionDocs.map((s) => String(s.name || "").trim()).filter(Boolean),
        ...admSections.map((s) => String(s || "").trim()).filter(Boolean),
      ]),
    ].sort((a, b) => a.localeCompare(b));

    const yearSet = new Set([new Date().getFullYear()]);
    for (const a of attDates) {
      if (a.date) {
        const y = new Date(a.date).getFullYear();
        if (Number.isFinite(y)) yearSet.add(y);
      }
    }
    for (const s of admDates) {
      const dt = s.admissionDate || s.createdAt;
      if (dt) {
        const y = new Date(dt).getFullYear();
        if (Number.isFinite(y)) yearSet.add(y);
      }
    }

    const years = Array.from(yearSet).sort((a, b) => b - a);

    return res.json({
      success: true,
      data: {
        schoolInfo: schoolDoc || {},
        classes: classes.map((c) => ({ _id: String(c._id), label: c.class_text })),
        sections,
        years,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load student attendance filters",
      error: error.message,
    });
  }
};

const getStudentAttendanceReport = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const classId = String(req.query?.classId || "").trim();
    const section = String(req.query?.section || "").trim();
    if (!classId || !section) {
      return res.status(400).json({
        success: false,
        message: "Class and Section are required",
      });
    }

    const now = new Date();
    const month = Math.min(12, Math.max(1, Number(req.query?.month) || now.getMonth() + 1));
    const year = Number(req.query?.year) || now.getFullYear();
    const daysInMonth = new Date(year, month, 0).getDate();

    const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
    const monthEnd = new Date(Date.UTC(year, month - 1, daysInMonth, 23, 59, 59, 999));
    // Expand by 1 day on each side for timezone safety, then check exact calendar month/year
    const queryStart = new Date(monthStart.getTime() - 24 * 60 * 60 * 1000);
    const queryEnd = new Date(monthEnd.getTime() + 24 * 60 * 60 * 1000);

    const [schoolDoc, classDoc, students, attendanceDocs] = await Promise.all([
      School.findById(school).select("school_name address phone email school_image").lean(),
      ClassModel.findOne({ _id: classId, school }).select("class_text").lean(),
      StudentAdmission.find({ school, class: classId, section })
        .lean(),
      Attendance.find({
        school,
        class: classId,
        date: { $gte: queryStart, $lte: queryEnd },
      })
        .select("studentAdmission student date status section")
        .lean(),
    ]);

    const activeStudents = students.filter((st) => {
      const statusNorm = String(st.studentStatus || "").trim().toUpperCase();
      return !statusNorm.includes("DROP") && !statusNorm.includes("GRAD") && !statusNorm.includes("PASS");
    });

    const attByStudentDay = new Map();
    for (const att of attendanceDocs) {
      const sid = String(att.studentAdmission || att.student || "");
      if (!sid) continue;
      const dt = new Date(att.date);
      if (Number.isNaN(dt.getTime())) continue;
      // Match month/year in local or UTC
      const attMonth = dt.getMonth() + 1;
      const attYear = dt.getFullYear();
      const attDay = dt.getDate();
      if (attMonth !== month || attYear !== year) continue;

      if (!attByStudentDay.has(sid)) {
        attByStudentDay.set(sid, new Map());
      }
      attByStudentDay.get(sid).set(attDay, statusToCode(att.status));
    }

    const days = Array.from({ length: daysInMonth }, (_, i) => {
      const day = i + 1;
      const d = new Date(year, month - 1, day);
      const weekday = d.toLocaleDateString("en-US", { weekday: "short" });
      return { day, weekday };
    });

    const rows = activeStudents.map((st) => {
      const sid = String(st._id);
      const dayMap = attByStudentDay.get(sid) || new Map();
      const daily = {};
      let pCount = 0;
      let aCount = 0;
      let hdCount = 0;
      let lCount = 0;

      for (let d = 1; d <= daysInMonth; d += 1) {
        const code = dayMap.get(d) || "-";
        daily[d] = code;
        if (code === "P") pCount += 1;
        else if (code === "A") aCount += 1;
        else if (code === "HD") hdCount += 1;
        else if (code === "L") lCount += 1;
      }

      return {
        _id: sid,
        studentId: sid,
        admissionNo: st.admissionNo || "-",
        rollNo: st.rollNumber || "-",
        studentName: [st.firstName, st.lastName].filter(Boolean).join(" ").trim() || "-",
        pCount,
        aCount,
        hdCount,
        lCount,
        daily,
      };
    });

    const monthName = new Date(year, month - 1, 1).toLocaleDateString("en-US", {
      month: "long",
    });

    return res.json({
      success: true,
      data: sortByRollAsc(rows),
      days,
      month,
      monthName,
      year,
      className: classDoc?.class_text || "",
      section,
      schoolInfo: schoolDoc || {},
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load student attendance report",
      error: error.message,
    });
  }
};

module.exports = {
  getStudentAttendanceFilters,
  getStudentAttendanceReport,
};
