const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const { sortByRollAsc } = require("../utils/studentRollSort");
const Attendance = require("../model/attendance.model");
const {
  ExamTerm,
  BulkAttendanceUpdate,
  ExamWorkingDays,
} = require("../model/exam/exam.models");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const parseListParam = (val) => {
  if (!val) return [];
  if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
  return String(val)
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
};

const getAttendanceWorkingDaysFilters = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const [
      schoolDoc,
      classes,
      sectionDocs,
      admSections,
      examTerms,
      workingDayTerms,
      bulkTerms,
    ] = await Promise.all([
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
      ExamTerm.distinct("name", { school, name: { $nin: ["", null] } }),
      ExamWorkingDays.distinct("term", { school, term: { $nin: ["", null] } }),
      BulkAttendanceUpdate.distinct("term", { school, term: { $nin: ["", null] } }),
    ]);

    const sections = [
      ...new Set([
        ...sectionDocs.map((s) => String(s.name || "").trim()).filter(Boolean),
        ...admSections.map((s) => String(s || "").trim()).filter(Boolean),
      ]),
    ].sort((a, b) => a.localeCompare(b));

    const terms = [
      ...new Set([
        ...examTerms.map((t) => String(t || "").trim()).filter(Boolean),
        ...workingDayTerms.map((t) => String(t || "").trim()).filter(Boolean),
        ...bulkTerms.map((t) => String(t || "").trim()).filter(Boolean),
      ]),
    ].sort((a, b) => a.localeCompare(b));

    return res.json({
      success: true,
      data: {
        schoolInfo: schoolDoc || {},
        classes: classes.map((c) => ({ _id: String(c._id), label: c.class_text })),
        sections,
        terms,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load attendance working days filters",
      error: error.message,
    });
  }
};

const getAttendanceWorkingDaysReport = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const classIds = parseListParam(req.query?.classIds);
    const sections = parseListParam(req.query?.sections);
    const terms = parseListParam(req.query?.terms);

    if (classIds.length === 0 || sections.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Class and Section are required",
      });
    }

    const [schoolDoc, classDocs, students, bulkSheets, workingDayDocs, attendanceDocs] =
      await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        ClassModel.find({ _id: { $in: classIds }, school })
          .select("_id class_text")
          .lean(),
        StudentAdmission.find({
          school,
          class: { $in: classIds },
          section: { $in: sections },
        })
          .populate("class", "class_text")
          .lean(),
        BulkAttendanceUpdate.find({
          school,
          section: { $in: sections },
          ...(terms.length > 0 ? { term: { $in: terms } } : {}),
        }).lean(),
        ExamWorkingDays.find({
          school,
          ...(terms.length > 0 ? { term: { $in: terms } } : {}),
        }).lean(),
        Attendance.find({
          school,
          class: { $in: classIds },
          section: { $in: sections },
        })
          .select("studentAdmission student class section date status")
          .lean(),
      ]);

    const classNameSet = new Set(classDocs.map((c) => String(c.class_text || "").trim().toUpperCase()));
    const classIdSet = new Set(classDocs.map((c) => String(c._id)));

    const activeStudents = students.filter((st) => {
      const statusNorm = String(st.studentStatus || "").trim().toUpperCase();
      return !statusNorm.includes("DROP") && !statusNorm.includes("GRAD") && !statusNorm.includes("PASS");
    });

    // 1. Aggregate BulkAttendanceUpdate per student
    const bulkByStudent = new Map();
    for (const sheet of bulkSheets) {
      const sheetCid = sheet.classId ? String(sheet.classId) : "";
      const sheetCname = String(sheet.className || "").trim().toUpperCase();
      if (sheetCid && !classIdSet.has(sheetCid)) continue;
      if (!sheetCid && sheetCname && !classNameSet.has(sheetCname)) continue;

      const sheetWorking = Number(sheet.totalWorkingDays || 0);
      for (const row of sheet.students || []) {
        const sid = String(row.studentId || row.admissionNo || "").trim();
        if (!sid) continue;
        if (!bulkByStudent.has(sid)) {
          bulkByStudent.set(sid, { attended: 0, working: 0 });
        }
        const entry = bulkByStudent.get(sid);
        const attVal = Number(row.presentDays ?? row.attendedDays ?? row.present ?? 0) || 0;
        const wrkVal = Number(row.workingDays ?? sheetWorking) || 0;
        entry.attended += attVal;
        entry.working += wrkVal;
      }
    }

    // 2. Aggregate daily Attendance per student & distinct working dates per class+section
    const attByStudent = new Map();
    const datesByClassSection = new Map();
    for (const att of attendanceDocs) {
      const st = String(att.status || "").trim().toLowerCase();
      if (st === "holiday") continue;

      const dt = new Date(att.date);
      if (Number.isNaN(dt.getTime())) continue;
      const ymd = dt.toISOString().slice(0, 10);
      const csKey = `${String(att.class || "")}__${String(att.section || "").trim()}`;
      if (!datesByClassSection.has(csKey)) {
        datesByClassSection.set(csKey, new Set());
      }
      datesByClassSection.get(csKey).add(ymd);

      const sid = String(att.studentAdmission || att.student || "");
      if (!sid) continue;
      if (!attByStudent.has(sid)) {
        attByStudent.set(sid, 0);
      }
      if (st === "present" || st === "late") {
        attByStudent.set(sid, attByStudent.get(sid) + 1);
      } else if (st === "half day" || st === "halfday") {
        attByStudent.set(sid, attByStudent.get(sid) + 0.5);
      }
    }

    const templateWorkingByClass = new Map();
    for (const wd of workingDayDocs) {
      const days = Number(wd.workingDays || 0);
      if (Array.isArray(wd.classNames) && wd.classNames.length > 0) {
        for (const cn of wd.classNames) {
          const key = String(cn || "").trim().toUpperCase();
          templateWorkingByClass.set(key, (templateWorkingByClass.get(key) || 0) + days);
        }
      } else {
        templateWorkingByClass.set("__ALL__", (templateWorkingByClass.get("__ALL__") || 0) + days);
      }
    }

    const rows = activeStudents.map((st) => {
      const sid = String(st._id);
      const admNo = String(st.admissionNo || "").trim();
      const clsName = st.class?.class_text || "";
      const secName = st.section || "";
      const csKey = `${String(st.class?._id || st.class || "")}__${String(secName).trim()}`;

      const bulk = bulkByStudent.get(sid) || bulkByStudent.get(admNo);
      let attendedDays = 0;
      let workingDays = 0;

      if (bulk && bulk.working > 0) {
        attendedDays = bulk.attended;
        workingDays = bulk.working;
      } else {
        attendedDays = attByStudent.get(sid) || 0;
        const attDatesCount = datesByClassSection.get(csKey)?.size || 0;
        const tplDays =
          templateWorkingByClass.get(clsName.toUpperCase()) ??
          templateWorkingByClass.get("__ALL__") ??
          0;
        workingDays = attDatesCount > 0 ? attDatesCount : tplDays;
      }

      const overall = `${attendedDays}/${workingDays}`;
      const pctNum = workingDays > 0 ? (attendedDays / workingDays) * 100 : 0;
      const percentage = `${Number.isInteger(pctNum) ? pctNum : pctNum.toFixed(2)}%`;

      return {
        _id: sid,
        studentId: sid,
        username: st.username || "-",
        name: [st.firstName, st.lastName].filter(Boolean).join(" ").trim() || "-",
        className: clsName || "-",
        section: secName || "-",
        rollNo: st.rollNumber || "-",
        admNo: admNo || "-",
        contact: st.mobileNumber || st.smsNumber || st.whatsappNumber || "-",
        fatherName: st.fatherName || st.guardianName || "-",
        attendedDays,
        workingDays,
        overall,
        percentage,
      };
    });

    return res.json({
      success: true,
      data: sortByRollAsc(rows),
      selectedClassNames: classDocs.map((c) => c.class_text).join(", "),
      selectedSections: sections.join(", "),
      schoolInfo: schoolDoc || {},
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load attendance working days report",
      error: error.message,
    });
  }
};

module.exports = {
  getAttendanceWorkingDaysFilters,
  getAttendanceWorkingDaysReport,
};
