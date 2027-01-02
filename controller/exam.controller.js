const {
  ExamTerm, ExamCommonType, ExamType, ExamGradingSystem, ExamSystem,
  CoScholasticGrade, CoScholasticArea, ExamSchedule, OnlineExam, HallTicket,
  MarksMultiSubject, SubjectRemarksAll, SubjectRemarks, ExamMarks,
  CoScholasticMarks, ApproachesToLearning, MarksReport, ReportCard, PromoteStructure,
  TestAssignment, BulkAttendanceUpdate, SystemConfig, ExamQuestion,
  ReportCardConfig, ReportCardGeneration, ExamWorkingDays,
} = require("../model/exam/exam.models");
const mongoose = require("mongoose");
const Class = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const School = require("../model/role/school.model");
const Student = require("../model/role/student.model");
const FeeAssignment = require("../model/feeCollections/feeAssignment.model");
const FeeType = require("../model/feeCollections/feeType.model");
const Subject = require("../model/subject.model");
const Event = require("../model/event.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const XLSX = require("xlsx");
const fs = require("fs");
const formidable = require("formidable");
const { uploadToCloudinary } = require("../utils/cloudinaryUpload");
const { getAcademicSession } = require("../utils/academicSession");
const { sortByRollAsc } = require("../utils/studentRollSort");

const MODELS = {
  terms: ExamTerm,
  "common-type": ExamCommonType,
  type: ExamType,
  "grading-system": ExamGradingSystem,
  system: ExamSystem,
  "co-scholastic-grade": CoScholasticGrade,
  "co-scholastic-area": CoScholasticArea,
  schedule: ExamSchedule,
  "online-exam": OnlineExam,
  "hall-ticket": HallTicket,
  "marks-multi-subject": MarksMultiSubject,
  "subject-remarks-all": SubjectRemarksAll,
  "subject-remarks": SubjectRemarks,
  marks: ExamMarks,
  "co-scholastic-marks": CoScholasticMarks,
  "approaches-to-learning": ApproachesToLearning,
  "marks-report": MarksReport,
  "report-card": ReportCard,
  "promote-structure": PromoteStructure,
  "test-assignment": TestAssignment,
  "bulk-attendance-update": BulkAttendanceUpdate,
  "system-config": SystemConfig,
  questions: ExamQuestion,
  "report-card-config": ReportCardConfig,
  "report-card-generation": ReportCardGeneration,
  "working-days": ExamWorkingDays,
};

const resources = new Set(Object.keys(MODELS));
const schoolId = (req) => req.user?.schoolId || req.user?.school;

const sanitize = (body = {}) => {
  const data = { ...body };
  ["_id", "__v", "school", "createdBy", "createdAt", "updatedAt", "id"].forEach((k) => delete data[k]);
  return data;
};

const handleError = (res, error, fallback) => {
  if (error.code === 11000) return res.status(400).json({ success: false, message: "A record with these details already exists" });
  return res.status(500).json({ success: false, message: fallback, error: error.message });
};

const exportedFunctions = {
  uploadSignatureImage: async (req, res) => {
    let filePath = "";
    try {
      if (!(req.headers["content-type"] || "").includes("multipart/form-data")) {
        return res.status(400).json({ success: false, message: "Choose a signature image to upload" });
      }
      const { files } = await new Promise((resolve, reject) => {
        const form = new formidable.IncomingForm({
          multiples: false,
          keepExtensions: true,
          maxFileSize: 5 * 1024 * 1024,
          maxTotalFileSize: 5 * 1024 * 1024,
        });
        form.parse(req, (error, fields, parsedFiles) => error ? reject(error) : resolve({ fields, files: parsedFiles }));
      });
      const image = Array.isArray(files.image) ? files.image[0] : files.image;
      if (!image) return res.status(400).json({ success: false, message: "Choose a signature image to upload" });
      filePath = image.filepath || image.path || "";
      if (!String(image.mimetype || "").startsWith("image/")) {
        return res.status(400).json({ success: false, message: "Signature must be an image file" });
      }
      if (image.size > 5 * 1024 * 1024) {
        return res.status(413).json({ success: false, message: "Signature image must be 5 MB or smaller" });
      }
      const url = await uploadToCloudinary(filePath, "exam-signatures");
      filePath = "";
      return res.status(201).json({ success: true, data: { url }, message: "Signature image uploaded" });
    } catch (error) {
      if (error.httpCode === 413 || error.code === 1009) {
        return res.status(413).json({ success: false, message: "Signature image must be 5 MB or smaller" });
      }
      return handleError(res, error, "Unable to upload signature image");
    } finally {
      if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
  },

  // Question image/file upload (grs upload-questions — image or document)
  uploadQuestionFile: async (req, res) => {
    let filePath = "";
    try {
      if (!(req.headers["content-type"] || "").includes("multipart/form-data")) {
        return res.status(400).json({ success: false, message: "Choose a file to upload" });
      }
      const { files } = await new Promise((resolve, reject) => {
        const form = new formidable.IncomingForm({
          multiples: false,
          keepExtensions: true,
          maxFileSize: 10 * 1024 * 1024,
          maxTotalFileSize: 10 * 1024 * 1024,
        });
        form.parse(req, (error, fields, parsedFiles) => error ? reject(error) : resolve({ fields, files: parsedFiles }));
      });
      const file = Array.isArray(files.file) ? files.file[0] : (files.file || files.image && (Array.isArray(files.image) ? files.image[0] : files.image));
      if (!file) return res.status(400).json({ success: false, message: "Choose a file to upload" });
      filePath = file.filepath || file.path || "";
      if (file.size > 10 * 1024 * 1024) {
        return res.status(413).json({ success: false, message: "File must be 10 MB or smaller" });
      }
      const url = await uploadToCloudinary(filePath, "exam-questions");
      filePath = "";
      const isImage = String(file.mimetype || "").startsWith("image/");
      return res.status(201).json({ success: true, data: { url, isImage }, message: "File uploaded" });
    } catch (error) {
      if (error.httpCode === 413 || error.code === 1009) {
        return res.status(413).json({ success: false, message: "File must be 10 MB or smaller" });
      }
      return handleError(res, error, "Unable to upload file");
    } finally {
      if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
  },

  summary: async (req, res) => {
    try {
      const school = schoolId(req);
      const entries = await Promise.all(Object.entries(MODELS).map(async ([resource, Model]) => {
        const [total, active] = await Promise.all([
          Model.countDocuments({ school }),
          Model.countDocuments({ school, status: "Active" }),
        ]);
        return [resource, { total, active }];
      }));
      res.json({ success: true, data: Object.fromEntries(entries) });
    } catch (error) { handleError(res, error, "Unable to load exam summary"); }
  },

  options: async (req, res) => {
    try {
      const school = schoolId(req);
      const [classes, sections, students, subjects, terms, examTypes, areas, coScholasticGrades, commonTypes, gradingSystems, examSystems] = await Promise.all([
        Class.find({ school }).sort({ class_num: 1 }).select("_id class_text class_num asignSubTeach")
          .populate({ path: "asignSubTeach.subject", select: "_id subject_name" }).lean(),
        Section.find({ school, active: { $ne: false } }).sort({ position: 1, name: 1 }).select("_id name").lean(),
        StudentAdmission.find({ school }).sort({ firstName: 1 }).limit(1000)
          .select("firstName lastName admissionNo rollNumber class section")
          .populate("class", "class_text class_num").lean(),
        Subject.find({ school }).sort({ subject_name: 1 }).limit(500).lean(),
        ExamTerm.find({ school, status: "Active" }).sort({ order: 1, name: 1 }).select("name description session startDate endDate").lean(),
        ExamType.find({ school, status: "Active" }).sort({ name: 1 }).select("name commonType").lean(),
        CoScholasticArea.find({ school }).sort({ name: 1 }).select("name").lean(),
        CoScholasticGrade.find({ school, status: "Active" }).sort({ name: 1 }).select("name gradePoint description").lean(),
        ExamCommonType.find({ school, status: "Active" }).sort({ name: 1 }).select("name weightage").lean(),
        ExamGradingSystem.find({ school, status: "Active" }).sort({ name: 1 }).select("name session").lean(),
        ExamSystem.find({ school, status: "Active" }).sort({ name: 1, className: 1 }).select("name classAssignments className section session examType term subjects subjectAssignments gradingSystem").lean(),
      ]);
      const current = getAcademicSession();
      const prev = `${parseInt(current.slice(0, 4), 10) - 1}-${parseInt(current.slice(0, 4), 10)}`;
      // sessions from Master Configuration → Session module (same source as Session Management page)
      const [sessionDocs, seatingDocs, usedSeatings, designDocs, usedDesigns, feeTypeDocs] = await Promise.all([
        MasterConfiguration.find({ school, module: "session", active: { $ne: false } }).sort({ createdAt: -1 }).select("name data").lean(),
        MasterConfiguration.find({ school, module: { $in: ["exam_seating", "seating"] }, active: { $ne: false } }).sort({ createdAt: 1 }).select("name data").lean(),
        ExamSchedule.distinct("seating", { school, seating: { $nin: [null, ""] } }),
        MasterConfiguration.find({ school, module: { $in: ["report_card_design", "reportCardDesign"] }, active: { $ne: false } }).sort({ createdAt: 1 }).select("name data").lean(),
        ExamSystem.distinct("reportCardDesign", { school, reportCardDesign: { $nin: [null, ""] } }),
        FeeType.find({ school }).sort({ name: 1 }).select("_id name feeType").lean(),
      ]);
      const sessionNames = sessionDocs.map((s) => s.name || s.data?.sessionName || s.data?.name).filter(Boolean);
      const sessionList = sessionNames.length ? sessionNames : [current, prev];
      const masterSeatings = seatingDocs.map((s) => s.name || s.data?.name || s.data?.seating).filter(Boolean);
      const seatingList = Array.from(new Set([...masterSeatings, ...usedSeatings].map((v) => String(v || "").trim()).filter(Boolean)));
      const finalSeatings = seatingList.length ? seatingList : ["1st", "2nd", "3rd", "4th"];
      const masterDesigns = designDocs.map((d) => d.name || d.data?.name).filter(Boolean);
      const defaultDesigns = [
        "Standard (Results page summary)",
        "Report Card with CBSE Pattern",
        "Progress Report Card",
        "Modern Report Card Design",
        "Modern Report Card (Converted Marks)",
        "Modern Report Card (Weightage Total)",
        "Kids Progress Report Card",
        "IB Report Card",
      ];
      const finalDesigns = Array.from(new Set([...masterDesigns, ...usedDesigns, ...defaultDesigns].map((v) => String(v || "").trim()).filter(Boolean)));
      res.json({
        success: true,
        data: {
          classes: classes.map((c) => ({
            value: String(c._id),
            label: c.class_text || `Class ${c.class_num}`,
            subjectIds: (c.asignSubTeach || []).map((assignment) => assignment.subject?._id).filter(Boolean).map(String),
          })),
          sections: sections.map((s) => ({ value: s.name, label: s.name, id: String(s._id) })),
          students: sortByRollAsc(students).map((s) => ({
            value: String(s._id),
            label: `${s.firstName} ${s.lastName || ""}`.trim(),
            admissionNo: s.admissionNo,
            rollNumber: s.rollNumber || "",
            className: s.class?.class_text || "",
            section: s.section || "",
          })),
          subjects: subjects.map((s) => ({
            value: s.subject_name || s.name || s.subjectName || s.title || String(s._id),
            label: s.subject_name || s.name || s.subjectName || s.title || "Subject",
            id: String(s._id),
            classIds: classes.filter((c) => (c.asignSubTeach || []).some((assignment) => String(assignment.subject?._id || assignment.subject) === String(s._id))).map((c) => String(c._id)),
          })),
          terms: terms.map((t) => ({ value: t.name, label: `${t.name} (${t.session})`, id: String(t._id), session: t.session || "", startDate: t.startDate || null, endDate: t.endDate || null })),
          examTypes: examTypes.map((t) => ({ value: t.name, label: t.name, id: String(t._id), commonType: t.commonType || "" })),
          commonTypes: commonTypes.map((t) => ({ value: t.name, label: `${t.name}${t.weightage ? ` (${t.weightage}%)` : ""}`, id: String(t._id), weightage: t.weightage ?? 0 })),
          gradingSystems: gradingSystems.map((g) => ({ value: String(g._id), label: `${g.name}${g.session ? ` (${g.session})` : ""}` })),
          examSystems: examSystems.map((s) => {
            const allClassAssignments = s.classAssignments || [];
            const assignedClasses = allClassAssignments.filter((item) => item.enabled !== false);
            const firstClass = assignedClasses[0];
            const className = allClassAssignments.length ? (firstClass?.className || "") : (s.className || "");
            const section = s.section || firstClass?.section || "";
            const subjects = s.subjects?.length ? s.subjects : (s.subjectAssignments || []).filter((subject) => subject.enabled !== false).map((subject) => ({
              subjectName: subject.subjectName,
              examType: subject.examType || "",
              maxMarks: subject.maxMarks,
              passMarks: subject.passMarks,
            }));
            const classLabel = assignedClasses.length ? assignedClasses.map((item) => `${item.className}${item.section ? `-${item.section}` : ""}`).join(", ") : `${className}${section ? `-${section}` : ""}`;
            return {
              value: String(s._id),
              label: `${s.name || classLabel || "Exam System"}${s.term ? ` [${s.term}]` : ""}${s.session ? ` (${s.session})` : ""} — ${subjects.length} subjects`,
              name: s.name || "", className, section, session: s.session || "", term: s.term || "", examType: s.examType || "", subjects,
              classes: assignedClasses.map((item) => ({ className: item.className || "", section: item.section || "" })).filter((c) => c.className),
            };
          }),
          sessions: sessionList.map((s) => ({ value: s, label: s })),
          seatings: finalSeatings.map((s) => ({ value: s, label: s })),
          reportCardDesigns: finalDesigns.map((d) => ({ value: d, label: d })),
          feeTypes: feeTypeDocs.map((f) => ({ value: f.name || f.feeType || String(f._id), label: f.name || f.feeType || "Fee Type", id: String(f._id) })),
          areas: areas.map((a) => ({ value: a.name, label: a.name, id: String(a._id) })),
          coScholasticGrades: coScholasticGrades.map((g) => ({ id: String(g._id), value: String(g._id), label: g.name, name: g.name, gradePoint: g.gradePoint ?? 0, description: g.description || "" })),
        },
      });
    } catch (error) { handleError(res, error, "Unable to load exam options"); }
  },

  // Auto grade calculation from grading-system bands (grs gradepattern jaisa)
  calculateGrade: async (req, res) => {
    try {
      const { obtainedMarks, maxMarks = 100, gradingSystemId } = req.body || {};
      const obtained = Number(obtainedMarks);
      const max = Number(maxMarks) || 100;
      if (Number.isNaN(obtained)) return res.status(400).json({ success: false, message: "obtainedMarks is required" });
      const percentage = max > 0 ? (obtained / max) * 100 : 0;

      let grading = null;
      if (gradingSystemId) {
        grading = await ExamGradingSystem.findOne({ _id: gradingSystemId, school: schoolId(req) }).lean();
      }
      if (!grading) {
        grading = await ExamGradingSystem.findOne({ school: schoolId(req) }).sort({ createdAt: -1 }).lean();
      }

      const bands = (grading?.grades || []).slice().sort((a, b) => (b.minPercentage ?? b.minMarks ?? 0) - (a.minPercentage ?? a.minMarks ?? 0));
      const match = bands.find((g) => {
        const min = g.minPercentage ?? g.minMarks ?? 0;
        const max = g.maxPercentage ?? g.maxMarks ?? 100;
        return percentage >= min && percentage <= max;
      });
      res.json({
        success: true,
        data: {
          obtainedMarks: obtained,
          maxMarks: max,
          percentage: Math.round(percentage * 100) / 100,
          grade: match?.grade || "",
          gradePoint: match?.gradePoint ?? 0,
          remark: match?.remark || match?.description || "",
          gradingSystem: grading ? grading.name : null,
        },
      });
    } catch (error) { handleError(res, error, "Unable to calculate grade"); }
  },

  // Generate report card by aggregating a student's ExamMarks (grs reportcard jaisa)
  generateReportCard: async (req, res) => {
    try {
      const { studentId, admissionNo, examName, session, term } = req.body || {};
      const school = schoolId(req);
      if (!examName) return res.status(400).json({ success: false, message: "examName is required" });

      const markFilter = { school, examName };
      if (studentId) markFilter.studentId = studentId;
      if (admissionNo) markFilter.admissionNo = admissionNo;
      if (session) markFilter.session = session;

      const marks = await ExamMarks.find(markFilter).lean();
      if (!marks.length) return res.status(404).json({ success: false, message: "No marks found for this exam" });

      const grading = await ExamGradingSystem.findOne({ school }).sort({ createdAt: -1 }).lean();
      const bands = (grading?.grades || []).slice().sort((a, b) => (b.minPercentage ?? b.minMarks ?? 0) - (a.minPercentage ?? a.minMarks ?? 0));
      const gradeFor = (pct) => {
        const m = bands.find((g) => pct >= (g.minPercentage ?? g.minMarks ?? 0) && pct <= (g.maxPercentage ?? g.maxMarks ?? 100));
        return { grade: m?.grade || "", gradePoint: m?.gradePoint ?? 0, remark: m?.remark || m?.description || "" };
      };

      // Group by student
      const byStudent = {};
      marks.forEach((m) => {
        const key = String(m.studentId || m.admissionNo || m.studentName);
        byStudent[key] = byStudent[key] || { studentId: m.studentId, studentName: m.studentName, admissionNo: m.admissionNo, className: m.className, session: m.session || session || "", subjects: [], totalObtained: 0, totalMax: 0 };
        const max = m.maxMarks || 100;
        const g = gradeFor(((m.obtainedMarks || 0) / max) * 100);
        byStudent[key].subjects.push({ subject: m.subject, obtainedMarks: m.obtainedMarks, maxMarks: max, percentage: Math.round(((m.obtainedMarks || 0) / max) * 10000) / 100, grade: m.grade || g.grade, gradePoint: g.gradePoint, remark: g.remark });
        byStudent[key].totalObtained += m.obtainedMarks || 0;
        byStudent[key].totalMax += max;
      });

      const cards = Object.values(byStudent).map((s) => {
        const percentage = s.totalMax ? Math.round((s.totalObtained / s.totalMax) * 10000) / 100 : 0;
        const g = gradeFor(percentage);
        return {
          ...s,
          totalMarks: s.totalObtained,
          maxMarks: s.totalMax,
          percentage,
          grade: g.grade,
          gradePoint: g.gradePoint,
          result: percentage >= 33 ? "Pass" : "Fail",
          subjectCount: s.subjects.length,
        };
      });

      // Persist one ReportCard per student
      const saved = [];
      for (const card of cards) {
        const doc = await ReportCard.findOneAndUpdate(
          { school, studentId: card.studentId || null, admissionNo: card.admissionNo || "", examName, term: term || "" },
          { $set: { studentName: card.studentName, className: card.className, session: card.session, term: term || "", examName, totalMarks: card.totalMarks, maxMarks: card.maxMarks, percentage: card.percentage, grade: card.grade, gradePoint: card.gradePoint, result: card.result, subjects: card.subjects, status: "Generated" } },
          { new: true, upsert: true }
        );
        saved.push(doc.toObject ? doc.toObject() : doc);
      }

      res.status(201).json({ success: true, data: { reportCards: saved, summary: { students: cards.length, pass: cards.filter((c) => c.result === "Pass").length, fail: cards.filter((c) => c.result === "Fail").length } }, message: `Generated ${cards.length} report card(s)` });
    } catch (error) { handleError(res, error, "Unable to generate report card"); }
  },

  // Exam attendance report (grs /report/examtermwiseattendance jaisa)
  attendanceReport: async (req, res) => {
    try {
      const { examName, session, className, section, term } = req.query;
      const filter = { school: schoolId(req) };
      if (examName) filter.examName = examName;
      if (session) filter.session = session;
      if (className) filter.className = className;
      if (section) filter.section = section;
      if (term) filter.term = term;

      const records = await BulkAttendanceUpdate.find(filter).lean();
      const rows = records.flatMap((r) => r.students || []);
      const workingDays = rows.reduce((s, r) => s + (Number(r.workingDays) || 0), 0);
      const presentDays = rows.reduce((s, r) => s + (Number(r.presentDays) || 0), 0);
      const round1 = (n) => Math.round(n * 10) / 10;

      res.json({
        success: true,
        data: {
          records: records.length,
          students: rows.length,
          workingDays,
          presentDays,
          absentDays: round1(workingDays - presentDays),
          attendancePercent: workingDays ? round1((presentDays / workingDays) * 100) : 0,
          shortage: rows.filter((r) => (r.percentage ?? 0) < 75).length,
          byClass: Object.values(records.reduce((acc, r) => {
            const key = `${r.className || "Unknown"}${r.section ? `-${r.section}` : ""}`;
            acc[key] = acc[key] || { className: r.className || "Unknown", section: r.section || "", records: 0, students: 0, workingDays: 0, presentDays: 0 };
            acc[key].records += 1;
            (r.students || []).forEach((s) => {
              acc[key].students += 1;
              acc[key].workingDays += Number(s.workingDays) || 0;
              acc[key].presentDays += Number(s.presentDays) || 0;
            });
            return acc;
          }, {})).map((c) => ({ ...c, attendancePercent: c.workingDays ? round1((c.presentDays / c.workingDays) * 100) : 0 })),
        },
      });
    } catch (error) { handleError(res, error, "Unable to load attendance report"); }
  },

  // Exam routine/report (grs /report/examroutine jaisa) — schedule + hall tickets combined
  routineReport: async (req, res) => {
    try {
      const { examName, session, className } = req.query;
      const filter = { school: schoolId(req) };
      if (examName) filter.examName = examName;
      if (session) filter.session = session;
      if (className) filter.className = className;

      const [schedule, hallTickets] = await Promise.all([
        ExamSchedule.find(filter).sort({ date: 1, "time.start": 1 }).lean(),
        HallTicket.find(filter).sort({ date: 1 }).lean(),
      ]);

      res.json({
        success: true,
        data: {
          schedule: schedule.map((s) => ({ examName: s.examName, className: s.className, section: s.section, date: s.date, time: s.time, subject: s.subject, room: s.room })),
          hallTickets: hallTickets.length,
          students: new Set(hallTickets.map((h) => String(h.studentId || h.admissionNo))).size,
        },
      });
    } catch (error) { handleError(res, error, "Unable to load routine report"); }
  },

  // Students of a class/section for exam workflows (marks grid, hall tickets, remarks)
  examStudents: async (req, res) => {
    try {
      const school = schoolId(req);
      const { classId, className, section } = req.query;
      const filter = { school };
      if (classId) filter.class = classId;
      if (section) filter.section = section;
      const students = await StudentAdmission.find(filter)
        .populate("class", "class_text class_num")
        .populate("studentUser", "email username")
        .limit(2000)
        .lean();
      let list = students;
      if (!classId && className) {
        const cls = await Class.findOne({ school, class_text: className }).select("_id").lean();
        if (cls) list = students.filter((s) => String(s.class?._id || s.class) === String(cls._id));
      }
      list = sortByRollAsc(list);
      res.json({
        success: true,
        data: list.map((s) => ({
          value: String(s._id),
          label: `${s.firstName} ${s.lastName || ""}`.trim(),
          studentName: `${s.firstName} ${s.lastName || ""}`.trim(),
          admissionNo: s.admissionNo || "",
          rollNumber: s.rollNumber || "",
          username: s.studentUser?.username || s.studentUser?.email?.split("@")[0] || s.admissionNo || "",
          className: s.class?.class_text || className || "",
          section: s.section || section || "",
          fatherName: s.fatherName || "",
          motherName: s.motherName || "",
          mobile: s.mobile || s.phone || "",
          gender: s.gender || "",
          dateOfBirth: s.dateOfBirth || "",
        })),
      });
    } catch (error) { handleError(res, error, "Unable to load students"); }
  },

  // Auto exam schedule (grs /exam/autoexamform) — generate subject dates from an ExamSystem
  autoSchedule: async (req, res) => {
    try {
      const school = schoolId(req);
      const { examSystemId, className, classNames, section, session, examName, examType, startDate, firstSeatingGap = 0, examsGap = 1, skipHolidays = true, skipSundays = false, seating, tag, additionalInfo, time = {}, maxMarks: defMaxMarks, passingMarks: defPassingMarks, duration: defDuration } = req.body || {};
      if (!examName || !startDate) return res.status(400).json({ success: false, message: "examName and startDate are required" });

      let system = null;
      if (examSystemId) system = await ExamSystem.findOne({ _id: examSystemId, school }).lean();
      if (!system) system = await ExamSystem.findOne({
        school,
        session: session || getAcademicSession(),
        $or: [{ className }, { "classAssignments.className": className }],
      }).sort({ createdAt: -1 }).lean();
      const subjects = (system?.subjects || []).filter((s) => s.subjectName);
      if (!subjects.length) return res.status(400).json({ success: false, message: "No subjects found in exam system for this class" });

      // target classes — explicit classNames list, else the single className
      const nameList = Array.isArray(classNames) ? classNames.map(String).filter(Boolean) : [];
      const targets = nameList.length
        ? nameList.map((name) => {
            const assignment = (system?.classAssignments || []).find((a) => a.className === name && a.enabled !== false);
            return { className: name, section: section || assignment?.section || "" };
          })
        : [{ className, section: section || "" }];
      if (!targets.length || targets.some((t) => !t.className)) {
        return res.status(400).json({ success: false, message: "className(s) are required" });
      }

      // holiday dates from events
      const holidayDates = new Set();
      if (skipHolidays) {
        const holidays = await Event.find({ school, category: "holiday" }).select("date endDate").lean();
        holidays.forEach((h) => {
          const d = new Date(h.date); d.setHours(0, 0, 0, 0);
          const end = h.endDate ? new Date(h.endDate) : d;
          for (let cur = new Date(d); cur <= end; cur.setDate(cur.getDate() + 1)) holidayDates.add(cur.toISOString().slice(0, 10));
        });
      }

      const isHoliday = (d) => holidayDates.has(d.toISOString().slice(0, 10)) || (skipSundays && d.getDay() === 0);
      const nextDay = (d) => { const n = new Date(d); n.setDate(n.getDate() + 1); n.setHours(0, 0, 0, 0); return n; };
      let cursor = new Date(startDate); cursor.setHours(0, 0, 0, 0);
      for (let i = 0; i < Number(firstSeatingGap || 0); i += 1) cursor = nextDay(cursor);

      const rows = [];
      for (const sub of subjects) {
        while (isHoliday(cursor)) cursor = nextDay(cursor);
        rows.push({
          subjectName: sub.subjectName,
          examType: sub.examType || examType || "",
          date: new Date(cursor),
          startTime: time.startTime || "",
          endTime: time.endTime || "",
          duration: sub.duration || time.duration || defDuration || 0,
          maxMarks: sub.maxMarks || defMaxMarks || 0,
          passingMarks: sub.passMarks || sub.passingMarks || defPassingMarks || 0,
          seating: seating || "",
          tag: tag || "",
          additionalInfo: additionalInfo || "",
        });
        // advance cursor by gap (examsGap days between exams, min 1 day step)
        const step = Math.max(1, Number(examsGap || 1));
        for (let i = 0; i < step; i += 1) cursor = nextDay(cursor);
      }

      const created = [];
      for (const target of targets) {
        const targetExamName = !examName.includes(target.className) ? `${examName} - ${target.className}` : examName;
        const doc = await ExamSchedule.create({
          school, examSystemId: system?._id || null, examName: targetExamName, examType: examType || "", className: target.className, section: target.section,
          session: session || getAcademicSession(), startDate: rows[0]?.date, endDate: rows[rows.length - 1]?.date,
          seating: seating || "", tag: tag || "", additionalInfo: additionalInfo || "",
          subjects: rows, status: "Scheduled", createdBy: req.user?.id,
        });
        created.push(doc.toObject());
      }
      res.status(201).json({ success: true, data: created, message: `Scheduled ${rows.length} subject(s) for ${created.length} class(es)` });
    } catch (error) { handleError(res, error, "Unable to auto-schedule exam"); }
  },

  // Excel template for marks / remarks bulk upload (grs Download Template)
  marksTemplate: async (req, res) => {
    try {
      const school = schoolId(req);
      const { kind = "marks", className, section, examName = "", examType = "", term = "" } = req.query;
      if (!className) return res.status(400).json({ success: false, message: "className is required" });

      const cls = await Class.findOne({ school, class_text: className }).select("_id class_text").lean();
      const filter = { school };
      if (cls) filter.class = cls._id;
      if (section) filter.section = section;
      const students = sortByRollAsc(await StudentAdmission.find(filter).limit(2000).lean());

      let subjectCols = [];
      if (kind === "marks") {
        const matchedSchedules = await ExamSchedule.find({
          school,
          className,
          status: { $ne: "Inactive" },
          ...(section ? { $or: [{ section }, { section: "" }, { section: { $exists: false } }] } : {}),
          ...(examType ? { $or: [{ examType }, { examName: examType }] } : {}),
        }).lean();
        const colSet = new Set();
        matchedSchedules.forEach((sch) => {
          (sch.subjects || []).forEach((s) => {
            if (s.subjectName) colSet.add(String(s.subjectName).trim());
          });
        });
        if (!colSet.size) {
          const system = await ExamSystem.findOne({
            school,
            $or: [{ className }, { "classAssignments.className": className }],
          }).sort({ createdAt: -1 }).lean();
          const sysSubs = system?.subjects?.length
            ? system.subjects
            : (system?.subjectAssignments || []).filter((s) => s.enabled !== false);
          sysSubs.forEach((s) => {
            if (s.subjectName) colSet.add(String(s.subjectName).trim());
          });
        }
        subjectCols = colSet.size ? [...colSet] : ["SUBJECT-1", "SUBJECT-2"];
      } else {
        subjectCols = ["REMARKS"];
      }

      const header = ["S.No", "Admission NO", "Roll No", "Name", ...subjectCols];
      const aoa = [header];
      students.forEach((s, i) => {
        aoa.push([i + 1, s.admissionNo || "", s.rollNumber || "", `${s.firstName} ${s.lastName || ""}`.trim(), ...subjectCols.map(() => "")]);
      });
      // instruction row
      aoa.push([]);
      aoa.push([`Exam: ${examName} | Type: ${examType} | Term: ${term} | Class: ${className}${section ? `-${section}` : ""}`]);

      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws["!cols"] = header.map(() => ({ wch: 18 }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, kind === "marks" ? "Marks" : "Remarks");
      const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${kind}-template.xlsx"`);
      res.send(buf);
    } catch (error) { handleError(res, error, "Unable to generate template"); }
  },

  // Import marks from parsed Excel rows -> ExamMarks upsert with auto grade
  purgeMarks: async (req, res) => {
    try {
      const school = schoolId(req);
      const { className, section, examType, subjectName } = req.body || {};
      if (!className || !subjectName) {
        return res.status(400).json({ success: false, message: "className and subjectName are required" });
      }
      const query = { school, className: String(className).trim(), subject: String(subjectName).trim() };
      if (section) query.section = String(section).trim();
      if (examType) query.examType = String(examType).trim();
      const result = await ExamMarks.deleteMany(query);
      return res.json({
        success: true,
        deletedCount: result.deletedCount || 0,
        message: `Purged ${result.deletedCount || 0} mark entries for ${subjectName}`,
      });
    } catch (error) {
      handleError(res, error, "Unable to purge marks");
    }
  },

  importMarks: async (req, res) => {
    try {
      const school = schoolId(req);
      let { examName, examType = "", term = "", className = "", section = "", session = "", rows = [] } = req.body || {};
      if (!examName || !Array.isArray(rows) || !rows.length) return res.status(400).json({ success: false, message: "examName and rows are required" });
      // marks entry sometimes sends the class _id; report cards look up marks by class name
      if (className && mongoose.Types.ObjectId.isValid(String(className))) {
        const cls = await Class.findOne({ _id: className, school }).select("class_text").lean();
        if (cls?.class_text) className = cls.class_text;
      }

      if (!session) {
        const sessionDocs = await MasterConfiguration.find({ school, module: "session", active: { $ne: false } }).sort({ createdAt: -1 }).select("name data").lean();
        const cur = sessionDocs.find((d) => d.data?.isCurrentSession) || sessionDocs[0];
        session = cur?.name || cur?.data?.sessionName || cur?.data?.name || getAcademicSession();
      }

      const grading = await ExamGradingSystem.findOne({ school }).sort({ createdAt: -1 }).lean();
      const bands = (grading?.grades || []).slice().sort((a, b) => (b.minPercentage ?? b.minMarks ?? 0) - (a.minPercentage ?? a.minMarks ?? 0));
      const gradeFor = (pct) => {
        const m = bands.find((g) => pct >= (g.minPercentage ?? g.minMarks ?? 0) && pct <= (g.maxPercentage ?? g.maxMarks ?? 100));
        return { grade: m?.grade || "", gradePoint: m?.gradePoint ?? 0 };
      };

      // Resolve missing studentIds (e.g. from Excel uploads) in one query
      const missingAdmNos = [...new Set(
        rows
          .filter((r) => !(r.studentId && mongoose.Types.ObjectId.isValid(String(r.studentId))))
          .map((r) => String(r.admissionNo || r["Admission NO"] || "").trim())
          .filter(Boolean)
      )];
      const admToStudentId = new Map();
      if (missingAdmNos.length) {
        const matchedStudents = await StudentAdmission.find({ school, admissionNo: { $in: missingAdmNos } })
          .select("_id admissionNo")
          .lean();
        matchedStudents.forEach((st) => {
          if (st.admissionNo) admToStudentId.set(String(st.admissionNo).trim(), st._id);
        });
      }

      const effectiveSession = session || getAcademicSession();
      const ops = [];
      let skipped = 0;
      for (const row of rows) {
        const subject = String(row.subject || row.Subject || "").trim();
        const rawObtained = row.obtainedMarks ?? row.Marks ?? row.obtained ?? "";
        const isAbsent = Boolean(row.isAbsent) || String(rawObtained).trim().toUpperCase() === "AB";
        const parsedObtained = Number(rawObtained);
        const obtained = isAbsent ? 0 : (Number.isFinite(parsedObtained) ? parsedObtained : 0);
        if (!subject) { skipped += 1; continue; }
        const parsedMax = Number(row.maxMarks ?? row["Max Marks"] ?? 100);
        const max = Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 100;
        const pct = !isAbsent && max > 0 ? Math.round((obtained / max) * 10000) / 100 : 0;
        const g = isAbsent ? { grade: "AB", gradePoint: 0 } : gradeFor(pct);
        const rowExamName = String(row.examName || examName || "").trim();
        const rowExamType = String(row.examType ?? examType ?? "").trim();
        const rowTerm = String(row.term ?? term ?? "").trim();
        if (!rowExamName) { skipped += 1; continue; }

        const admNo = String(row.admissionNo || row["Admission NO"] || "").trim();
        const studentName = String(row.studentName || row.Name || "").trim();
        const rollNumber = String(row.rollNumber || row["Roll No"] || "").trim();
        const rawSid = row.studentId && mongoose.Types.ObjectId.isValid(String(row.studentId))
          ? new mongoose.Types.ObjectId(String(row.studentId))
          : (admToStudentId.get(admNo) || null);

        const filter = { school, examName: rowExamName, subject, term: rowTerm };
        if (admNo) filter.admissionNo = admNo;
        else if (rawSid) filter.studentId = rawSid;
        else {
          filter.studentName = studentName;
          filter.rollNumber = rollNumber;
        }

        ops.push({
          updateOne: {
            filter,
            update: {
              $set: {
                studentName,
                studentId: rawSid,
                admissionNo: admNo,
                rollNumber,
                className,
                section,
                session: effectiveSession,
                examType: rowExamType,
                term: rowTerm,
                maxMarks: max,
                obtainedMarks: obtained,
                percentage: pct,
                grade: isAbsent ? "AB" : (row.grade || g.grade),
                gradePoint: g.gradePoint,
                isAbsent,
                status: "Active",
              },
              $setOnInsert: {
                createdBy: req.user?.id || null,
              },
            },
            upsert: true,
          },
        });
      }

      if (ops.length) {
        await ExamMarks.bulkWrite(ops, { ordered: false });
      }
      const saved = ops.length;
      res.json({ success: true, data: { saved, skipped }, message: `Imported ${saved} mark(s)` });
    } catch (error) { handleError(res, error, "Unable to import marks"); }
  },

  // Bulk save subject remarks — one remark per student for a single subject
  bulkSubjectRemarks: async (req, res) => {
    try {
      const school = schoolId(req);
      let { className = "", section = "", term = "", examType = "", session = "", subject = "", rows = [] } = req.body || {};
      if (!subject || !Array.isArray(rows) || !rows.length) return res.status(400).json({ success: false, message: "subject and rows are required" });
      if (className && mongoose.Types.ObjectId.isValid(String(className))) {
        const cls = await Class.findOne({ _id: className, school }).select("class_text").lean();
        if (cls?.class_text) className = cls.class_text;
      }
      if (!session) {
        const sessionDocs = await MasterConfiguration.find({ school, module: "session", active: { $ne: false } }).sort({ createdAt: -1 }).select("name data").lean();
        const cur = sessionDocs.find((d) => d.data?.isCurrentSession) || sessionDocs[0];
        session = cur?.name || cur?.data?.sessionName || cur?.data?.name || getAcademicSession();
      }
      let saved = 0;
      for (const row of rows) {
        const remark = String(row.remark || "").trim();
        if (!remark) continue;
        await SubjectRemarks.findOneAndUpdate(
          { school, studentId: row.studentId || null, subject, term, examType },
          { $set: {
            studentId: row.studentId || null,
            studentName: String(row.studentName || "").trim(),
            admissionNo: String(row.admissionNo || ""),
            rollNumber: String(row.rollNumber || ""),
            className, section,
            session,
            term, examType, subject, remark,
          } },
          { upsert: true }
        );
        saved += 1;
      }
      res.json({ success: true, data: { saved }, message: `Saved ${saved} remark(s)` });
    } catch (error) { handleError(res, error, "Unable to save remarks"); }
  },

  // Bulk save co-scholastic marks — one grade per student for a single area/term/exam
  bulkCoScholasticMarks: async (req, res) => {
    try {
      const school = schoolId(req);
      const { className = "", section = "", term = "", examType = "", session = "", area = "", rows = [] } = req.body || {};
      if (!area || !Array.isArray(rows) || !rows.length) {
        return res.status(400).json({ success: false, message: "area and rows are required" });
      }
      const rowSession = session || getAcademicSession();
      let saved = 0;
      for (const row of rows) {
        const grade = String(row.grade || "").trim();
        if (!grade) continue;
        await CoScholasticMarks.findOneAndUpdate(
          { school, studentId: row.studentId || null, term, examType, area, session: rowSession },
          { $set: {
            studentName: String(row.studentName || "").trim(),
            admissionNo: String(row.admissionNo || ""),
            rollNumber: String(row.rollNumber || ""),
            className, section,
            grade,
            gradePoint: Number(row.gradePoint) || 0,
            remark: String(row.remark || "").trim(),
          } },
          { upsert: true, new: true }
        );
        saved += 1;
      }
      res.json({ success: true, data: { saved }, message: `Saved ${saved} co-scholastic mark(s)` });
    } catch (error) { handleError(res, error, "Unable to save co-scholastic marks"); }
  },

  bulkApproachesToLearning: async (req, res) => {
    try {
      const school = schoolId(req);
      const { className = "", section = "", term = "", examType = "", session = "", skillCategory = "", rows = [] } = req.body || {};
      if (!skillCategory || !Array.isArray(rows) || !rows.length) {
        return res.status(400).json({ success: false, message: "skillCategory and rows are required" });
      }
      const rowSession = session || getAcademicSession();
      let saved = 0;
      for (const row of rows) {
        const level = String(row.level || "").trim();
        const remark = String(row.remark || "").trim();
        if (!level && !remark) continue;
        await ApproachesToLearning.findOneAndUpdate(
          { school, studentId: row.studentId || null, term, skillCategory, session: rowSession },
          {
            $set: {
              studentName: String(row.studentName || "").trim(),
              admissionNo: String(row.admissionNo || ""),
              rollNumber: String(row.rollNumber || ""),
              className,
              section,
              examType,
              skillCluster: String(row.skillCluster || "").trim(),
              level,
              remark,
            },
          },
          { upsert: true, new: true }
        );
        saved += 1;
      }
      res.json({ success: true, data: { saved }, message: `Saved ${saved} IB ATL assessment(s)` });
    } catch (error) {
      handleError(res, error, "Unable to save Approaches to Learning (IB) assessments");
    }
  },

  // Import remarks from parsed Excel rows or All-Subjects grid -> SubjectRemarksAll + sync into SubjectRemarks
  importRemarks: async (req, res) => {
    try {
      const school = schoolId(req);
      const { examName = "", examType = "", term = "", className = "", section = "", session = "", rows = [] } = req.body || {};
      if (!className || !Array.isArray(rows) || !rows.length) return res.status(400).json({ success: false, message: "className and rows are required" });

      const effectiveSession = session || getAcademicSession();
      const remarks = rows
        .map((row) => {
          // remarks template: one remark column per subject OR a single REMARKS column applied to all subjects
          const remark = String(row.remark ?? row.Remarks ?? row.REMARKS ?? "").trim();
          const subject = String(row.subject || row.Subject || "").trim();
          const rawSid = row.studentId && mongoose.Types.ObjectId.isValid(row.studentId) ? row.studentId : null;
          return remark ? {
            studentId: rawSid,
            studentName: String(row.studentName || row.Name || "").trim(),
            admissionNo: String(row.admissionNo || row["Admission NO"] || "").trim(),
            rollNumber: String(row.rollNumber || row["Roll No"] || "").trim(),
            subject: subject || "General",
            remark,
          } : null;
        })
        .filter(Boolean);
      if (!remarks.length) return res.status(400).json({ success: false, message: "No remarks found in uploaded data" });

      // Resolve missing studentIds (e.g. from Excel uploads) so SubjectRemarks links cleanly to student records
      const missingAdmNos = [...new Set(remarks.filter((r) => !r.studentId && r.admissionNo).map((r) => r.admissionNo))];
      const admToStudentId = new Map();
      if (missingAdmNos.length) {
        const matchedStudents = await StudentAdmission.find({ school, admissionNo: { $in: missingAdmNos } })
          .select("_id admissionNo")
          .lean();
        matchedStudents.forEach((st) => {
          if (st.admissionNo) admToStudentId.set(String(st.admissionNo).trim(), st._id);
        });
      }

      const doc = await SubjectRemarksAll.create({
        school, examName, examType, term, className, section,
        session: effectiveSession,
        source: rows.some((r) => r.studentId) ? "Manual" : "Excel",
        remarks: remarks.map(({ studentName, admissionNo, rollNumber, subject, remark }) => ({
          studentName, admissionNo, rollNumber, subject, remark,
        })),
        createdBy: req.user?.id,
      });

      // Sync every subject remark into SubjectRemarks so Subject Remarks & Report Card stay in sync
      for (const item of remarks) {
        const resolvedSid = item.studentId || admToStudentId.get(item.admissionNo) || null;
        const matchQuery = { school, subject: item.subject, term, examType };
        if (resolvedSid) matchQuery.studentId = resolvedSid;
        else if (item.admissionNo) matchQuery.admissionNo = item.admissionNo;
        else matchQuery.studentName = item.studentName;

        await SubjectRemarks.findOneAndUpdate(
          matchQuery,
          {
            $set: {
              studentId: resolvedSid,
              studentName: item.studentName,
              admissionNo: item.admissionNo,
              rollNumber: item.rollNumber,
              className,
              section,
              session: effectiveSession,
              term,
              examType,
              subject: item.subject,
              remark: item.remark,
            },
          },
          { upsert: true }
        );
      }

      res.status(201).json({ success: true, data: doc.toObject(), message: `Saved ${remarks.length} remark(s)` });
    } catch (error) { handleError(res, error, "Unable to import remarks"); }
  },

  // Marks register data — per-student subject columns + total + grade + rank (grs reportcard)
  registerData: async (req, res) => {
    try {
      const school = schoolId(req);
      const { examName, className, section, session, term } = req.query;
      if (!examName) return res.status(400).json({ success: false, message: "examName is required" });

      const filter = { school, examName };
      if (className) filter.className = className;
      if (section) filter.section = section;
      if (session) filter.session = session;
      if (term) filter.term = term;

      const marks = await ExamMarks.find(filter).lean();

      const grading = await ExamGradingSystem.findOne({ school }).sort({ createdAt: -1 }).lean();
      const bands = (grading?.grades || []).slice().sort((a, b) => (b.minPercentage ?? b.minMarks ?? 0) - (a.minPercentage ?? a.minMarks ?? 0));
      const gradeFor = (pct) => {
        const m = bands.find((g) => pct >= (g.minPercentage ?? g.minMarks ?? 0) && pct <= (g.maxPercentage ?? g.maxMarks ?? 100));
        return { grade: m?.grade || "", gradePoint: m?.gradePoint ?? 0 };
      };

      const byStudent = {};
      const subjectSet = new Set();
      marks.forEach((m) => {
        const key = String(m.studentId || m.admissionNo || m.studentName);
        subjectSet.add(m.subject);
        byStudent[key] = byStudent[key] || {
          studentId: m.studentId, studentName: m.studentName, admissionNo: m.admissionNo,
          rollNumber: m.rollNumber || "", className: m.className, section: m.section || "",
          fatherName: "", motherName: "", mobile: "", subjects: {}, totalObtained: 0, totalMax: 0,
        };
        const max = m.maxMarks || 100;
        const pct = max > 0 ? Math.round(((m.obtainedMarks || 0) / max) * 10000) / 100 : 0;
        const g = m.grade ? { grade: m.grade, gradePoint: m.gradePoint || 0 } : gradeFor(pct);
        byStudent[key].subjects[m.subject] = { obtainedMarks: m.obtainedMarks, maxMarks: max, percentage: pct, grade: g.grade, gradePoint: g.gradePoint, remark: m.remark || "" };
        byStudent[key].totalObtained += m.obtainedMarks || 0;
        byStudent[key].totalMax += max;
      });

      const rows = Object.values(byStudent).map((s) => {
        const percentage = s.totalMax ? Math.round((s.totalObtained / s.totalMax) * 10000) / 100 : 0;
        const g = gradeFor(percentage);
        return { ...s, percentage, grade: g.grade, gradePoint: g.gradePoint, result: percentage >= 33 ? "Pass" : "Fail" };
      }).sort((a, b) => b.percentage - a.percentage);
      rows.forEach((r, i) => { r.rank = i + 1; });

      // enrich with admission data (father/mother/mobile/photo)
      const admNos = rows.map((r) => r.admissionNo).filter(Boolean);
      const students = admNos.length ? await StudentAdmission.find({ school, admissionNo: { $in: admNos } }).lean() : [];
      const byAdm = Object.fromEntries(students.map((s) => [s.admissionNo, s]));
      rows.forEach((r) => {
        const s = byAdm[r.admissionNo];
        if (s) { r.fatherName = s.fatherName || ""; r.motherName = s.motherName || ""; r.mobile = s.mobile || s.phone || ""; r.dateOfBirth = s.dateOfBirth || ""; r.gender = s.gender || ""; r.photo = s.photo || s.image || ""; r.rollNumber = r.rollNumber || s.rollNumber || ""; }
      });
      const sortedRows = sortByRollAsc(rows);

      res.json({ success: true, data: { subjects: [...subjectSet], rows: sortedRows, summary: { students: sortedRows.length, pass: sortedRows.filter((r) => r.result === "Pass").length, fail: sortedRows.filter((r) => r.result === "Fail").length } } });
    } catch (error) { handleError(res, error, "Unable to load register data"); }
  },

  // Generate hall tickets for all students of a class/section (grs /exam/hallticket)
  hallTicketStudents: async (req, res) => {
    try {
      const school = schoolId(req);
      const { classId, section, search, username, balanceMin, balanceMax, session, examName, status, studentIds: requestedStudentIds } = req.query || {};
      if (classId && !mongoose.Types.ObjectId.isValid(classId)) return res.status(400).json({ success: false, message: "Invalid class selection" });

      const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
      const selectedStudentIds = [...new Set((Array.isArray(requestedStudentIds) ? requestedStudentIds : String(requestedStudentIds || "").split(",")).map(String).filter(Boolean))];
      if (selectedStudentIds.length > 2000 || selectedStudentIds.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
        return res.status(400).json({ success: false, message: "Invalid selected student IDs" });
      }
      const limit = selectedStudentIds.length || (req.query.all === "true" ? 2000 : Math.min(2000, Math.max(1, Number.parseInt(req.query.limit, 10) || 2000)));
      const studentFilter = { school };
      if (selectedStudentIds.length) studentFilter._id = { $in: selectedStudentIds };
      if (classId) studentFilter.class = classId;
      if (section) studentFilter.section = section;
      if (search || username) {
        const q = String(username || search).trim();
        const searchRegex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        studentFilter.$or = [
          { firstName: searchRegex }, { lastName: searchRegex },
          { admissionNo: searchRegex }, { rollNumber: searchRegex },
        ];
      }

      const ticketFilter = { school };
      if (session) ticketFilter.session = session;
      if (examName) ticketFilter.$or = [{ examName }, { examType: examName }];
      if (status && status !== "Not Generated") ticketFilter.status = status;

      if (!selectedStudentIds.length && status === "Not Generated") {
        const generatedStudentIds = await HallTicket.find(ticketFilter).distinct("studentId");
        if (generatedStudentIds.length) studentFilter._id = { $nin: generatedStudentIds };
      } else if (!selectedStudentIds.length && status) {
        const matchingStudentIds = await HallTicket.find(ticketFilter).distinct("studentId");
        if (!matchingStudentIds.length) {
          return res.json({ success: true, data: { records: [], total: 0, page, limit } });
        }
        studentFilter._id = { $in: matchingStudentIds };
      }

      const students = sortByRollAsc(
        await StudentAdmission.find(studentFilter)
          .select("firstName lastName admissionNo rollNumber class section fatherName motherName mobileNumber photo email")
          .populate("class", "class_text class_num")
          .populate("studentUser", "email username")
          .lean()
      );
      const studentIds = students.map((student) => student._id);
      const feeAssignments = studentIds.length
        ? await FeeAssignment.find({ school, student: { $in: studentIds }, session: getAcademicSession(), isActive: true })
          .select("student balanceAmount")
          .lean()
        : [];
      const balancesByStudentId = new Map();
      feeAssignments.forEach((assignment) => {
        const key = String(assignment.student);
        balancesByStudentId.set(key, (balancesByStudentId.get(key) || 0) + Number(assignment.balanceAmount || 0));
      });
      const tickets = studentIds.length
        ? await HallTicket.find({ ...ticketFilter, studentId: { $in: studentIds } }).sort({ createdAt: -1 }).lean()
        : [];
      const latestTicketByStudent = new Map();
      tickets.forEach((ticket) => {
        const key = String(ticket.studentId);
        const student = students.find((item) => String(item._id) === key);
        const actualClassId = String(student?.class?._id || student?.class || "");
        const storedClassName = String(ticket.className || "");
        if (/^[a-f\d]{24}$/i.test(storedClassName) && storedClassName !== actualClassId) return;
        if (!latestTicketByStudent.has(key)) latestTicketByStudent.set(key, ticket);
      });

      let records = students.map((student) => {
        const ticket = latestTicketByStudent.get(String(student._id));
        const bal = balancesByStudentId.get(String(student._id)) || 0;
        return {
          ...(ticket || {}),
          _id: String(student._id),
          ticketId: ticket?._id ? String(ticket._id) : "",
          studentId: String(student._id),
          studentName: `${student.firstName} ${student.lastName || ""}`.trim(),
          admissionNo: student.admissionNo || "",
          rollNumber: student.rollNumber || "",
          classId: String(student.class?._id || student.class || ""),
          className: student.class?.class_text || "",
          section: student.section || "",
          fatherName: student.fatherName || "",
          motherName: student.motherName || "",
          contactNo: student.mobileNumber || "",
          studentImage: student.photo || "",
          username: ticket?.username || student.studentUser?.username || student.studentUser?.email?.split("@")[0] || student.admissionNo || "",
          balance: bal,
          email: student.email || "",
          status: ticket?.status || "Not Generated",
          hasTicket: Boolean(ticket),
        };
      });
      if (balanceMin !== undefined && balanceMin !== "") {
        const minVal = Number(balanceMin);
        if (!Number.isNaN(minVal)) records = records.filter((r) => Number(r.balance || 0) >= minVal);
      }
      if (balanceMax !== undefined && balanceMax !== "") {
        const maxVal = Number(balanceMax);
        if (!Number.isNaN(maxVal)) records = records.filter((r) => Number(r.balance || 0) <= maxVal);
      }
      records = sortByRollAsc(records);
      const total = records.length;
      const paginatedRecords = records.slice((page - 1) * limit, page * limit);
      res.json({ success: true, data: { records: paginatedRecords, total, page, limit } });
    } catch (error) { handleError(res, error, "Unable to load hall ticket students"); }
  },

  generateHallTickets: async (req, res) => {
    try {
      const school = schoolId(req);
      const { examName: requestedExamName, examSystemId, examScheduleId, classId, className: requestedClassName, section, session, examSubject, studentIds = [], config = {} } = req.body || {};
      const selectedStudentIds = [...new Set((Array.isArray(studentIds) ? studentIds : []).map(String).filter(Boolean))];
      if (selectedStudentIds.length > 2000 || selectedStudentIds.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
        return res.status(400).json({ success: false, message: "Invalid selected student IDs" });
      }
      let selectedExamSystem = null;
      if (examSystemId) {
        if (!mongoose.Types.ObjectId.isValid(examSystemId)) return res.status(400).json({ success: false, message: "Invalid Exam System" });
        selectedExamSystem = await ExamSystem.findOne({ _id: examSystemId, school, status: "Active" }).lean();
        if (!selectedExamSystem) return res.status(404).json({ success: false, message: "Selected Exam System was not found" });
      }
      let forcedSchedule = null;
      if (examScheduleId) {
        if (!mongoose.Types.ObjectId.isValid(examScheduleId)) return res.status(400).json({ success: false, message: "Invalid Exam Schedule" });
        forcedSchedule = await ExamSchedule.findOne({ _id: examScheduleId, school }).lean();
        if (!forcedSchedule) return res.status(404).json({ success: false, message: "Selected Exam Schedule was not found" });
      }
      const examName = forcedSchedule?.examName || selectedExamSystem?.name || requestedExamName || "";
      if (classId && !mongoose.Types.ObjectId.isValid(classId)) return res.status(400).json({ success: false, message: "Invalid class selection" });
      const classIdentifier = classId || (mongoose.Types.ObjectId.isValid(requestedClassName) ? requestedClassName : null);
      if (!examName || (!selectedStudentIds.length && !classIdentifier && !requestedClassName)) {
        return res.status(400).json({ success: false, message: "examName and class or selected students are required" });
      }

      let className = requestedClassName || "";
      let students;
      if (selectedStudentIds.length) {
        students = sortByRollAsc(
          await StudentAdmission.find({ school, _id: { $in: selectedStudentIds } })
            .populate("class", "class_text")
            .populate("studentUser", "email")
            .lean()
        );
      } else {
        const cls = classIdentifier
          ? await Class.findOne({ school, _id: classIdentifier }).select("_id class_text").lean()
          : await Class.findOne({ school, class_text: requestedClassName }).select("_id class_text").lean();
        if (!cls) return res.status(404).json({ success: false, message: "Selected class was not found" });
        className = cls.class_text || requestedClassName;
        const filter = { school, class: cls._id };
        if (section) filter.section = section;
        students = sortByRollAsc(await StudentAdmission.find(filter).populate("class", "class_text").populate("studentUser", "email").limit(2000).lean());
      }
      if (!students.length) return res.status(404).json({ success: false, message: "No students found for this class/section" });

      let selectedSubjects = Array.isArray(config.selectedSubjects) ? config.selectedSubjects.filter(Boolean) : [];
      const examSystemSubjects = (selectedExamSystem?.subjects?.length
        ? selectedExamSystem.subjects
        : (selectedExamSystem?.subjectAssignments || []).filter((subject) => subject.enabled !== false))
        .map((subject) => subject.subjectName)
        .filter(Boolean);
      if (selectedExamSystem && !examSystemSubjects.length) {
        return res.status(400).json({ success: false, message: "Selected Exam System has no subjects" });
      }
      if (selectedExamSystem) selectedSubjects = examSystemSubjects;
      const ticketSession = session || forcedSchedule?.session || selectedExamSystem?.session || getAcademicSession();
      const schedulesByClass = new Map();
      const forcedSubjects = (forcedSchedule?.subjects || []).filter((subject) => subject.subjectName);

      if (forcedSchedule) {
        for (const student of students) {
          const key = `${student.class?.class_text || requestedClassName || ""}|${student.section || section || ""}`;
          if (!schedulesByClass.has(key)) schedulesByClass.set(key, { schedule: forcedSchedule, subjects: forcedSubjects });
        }
      }

      if (selectedExamSystem && !forcedSchedule) {
        for (const student of students) {
          const ticketClassName = student.class?.class_text || requestedClassName || "";
          const ticketSection = student.section || section || "";
          const scheduleKey = `${ticketClassName}|${ticketSection}`;
          if (schedulesByClass.has(scheduleKey)) continue;
          const schedules = await ExamSchedule.find({
            school,
            className: ticketClassName,
            section: ticketSection,
            session: ticketSession,
            $or: [{ examSystemId: selectedExamSystem._id }, { examSystemId: null }],
          }).sort({ createdAt: -1 }).lean();
          let matchingSchedules = schedules.filter((schedule) => (schedule.subjects || []).some((subject) => examSystemSubjects.includes(subject.subjectName)));
          if (selectedExamSystem.examType) {
            const matchingExamType = matchingSchedules.filter((schedule) => schedule.examType === selectedExamSystem.examType);
            if (matchingExamType.length) matchingSchedules = matchingExamType;
          }
          if (!matchingSchedules.length) {
            // fallback: exam system spans multiple classes — reuse any schedule in this
            // session whose subjects overlap the exam system's subjects
            const allSessionSchedules = await ExamSchedule.find({
              school,
              session: ticketSession,
              $or: [{ examSystemId: selectedExamSystem._id }, { examSystemId: null }],
            }).sort({ createdAt: -1 }).lean();
            const overlapCount = (schedule) => (schedule.subjects || []).filter((subject) => examSystemSubjects.includes(subject.subjectName)).length;
            matchingSchedules = allSessionSchedules
              .map((schedule) => ({ schedule, count: overlapCount(schedule) }))
              .filter((item) => item.count > 0)
              .sort((a, b) => b.count - a.count)
              .map((item) => item.schedule);
          }
          if (!matchingSchedules.length) {
            return res.status(400).json({ success: false, message: `No scheduled subjects found for ${selectedExamSystem.name} in ${ticketClassName} (${ticketSession})` });
          }
          const subjectByName = new Map();
          matchingSchedules.forEach((schedule) => (schedule.subjects || []).forEach((subject) => {
            if (examSystemSubjects.includes(subject.subjectName) && !subjectByName.has(subject.subjectName)) subjectByName.set(subject.subjectName, subject);
          }));
          schedulesByClass.set(scheduleKey, { schedule: matchingSchedules[0], subjects: [...subjectByName.values()] });
        }
      }

      const ticketYear = new Date().getFullYear();

      let created = 0;
      for (const s of students) {
        const ticketClassName = s.class?.class_text || className;
        const ticketSection = s.section || section || "";
        const scheduleKey = (selectedExamSystem || forcedSchedule) ? `${ticketClassName}|${ticketSection}` : ticketClassName;
        if (!schedulesByClass.has(scheduleKey)) {
          if (forcedSchedule) {
            schedulesByClass.set(scheduleKey, { schedule: forcedSchedule, subjects: forcedSubjects });
          } else {
            const schedule = await ExamSchedule.findOne({ school, examName, className: ticketClassName }).sort({ createdAt: -1 }).lean();
            schedulesByClass.set(scheduleKey, { schedule, subjects: schedule?.subjects || [] });
          }
        }
        const scheduleInfo = schedulesByClass.get(scheduleKey);
        const sched = scheduleInfo?.schedule;
        const scheduleSubjects = scheduleInfo?.subjects || [];
        const ticketSubjects = selectedSubjects.length
          ? scheduleSubjects.filter((subject) => selectedSubjects.includes(subject.subjectName))
          : examSubject
            ? scheduleSubjects.filter((subject) => subject.subjectName === examSubject)
            : scheduleSubjects;
        const sub = ticketSubjects.find((subject) => subject.subjectName === examSubject) || ticketSubjects[0];
        await HallTicket.findOneAndUpdate(
          { school, examName, studentId: s._id },
          { $set: {
            studentId: s._id,
            studentName: `${s.firstName} ${s.lastName || ""}`.trim(),
            admissionNo: s.admissionNo || "",
            rollNumber: s.rollNumber || "",
            classId: s.class?._id || s.class || classIdentifier,
            className: ticketClassName,
            section: ticketSection,
            examSubject: examSubject || "",
            examType: sched?.examType || "",
            fatherName: s.fatherName || "",
            motherName: s.motherName || "",
            contactNo: s.mobileNumber || "",
            seating: config.seating || sched?.seating || scheduleSubjects.find((subject) => subject.seating)?.seating || "",
            examSubjects: ticketSubjects.map((subject) => ({
              subjectName: subject.subjectName,
              date: subject.date || null,
              startTime: subject.startTime || "",
              endTime: subject.endTime || "",
              duration: subject.duration || 0,
              seating: subject.seating || config.seating || sched?.seating || "",
            })),
            session: ticketSession,
            date: sub?.date || sched?.startDate || null,
            startTime: sub?.startTime || "",
            duration: sub?.duration || 0,
            hallTicketNo: `${ticketYear}-${ticketClassName}${ticketSection ? `-${ticketSection}` : ""}-${s.rollNumber || s.admissionNo || ""}`,
            studentImage: s.photo || s.image || "",
            username: s.studentUser?.username || s.studentUser?.email?.split("@")[0] || s.admissionNo || "",
            showClassTeacherSign: config.showClassTeacherSign !== false,
            showExamInchargeSign: config.showExamInchargeSign !== false,
            showPrincipalSign: config.showPrincipalSign !== false,
            showInvigilatorSign: config.showInvigilatorSign !== false,
            showHallTicketNoValue: config.showHallTicketNoValue !== false,
            showStudentImage: config.showStudentImage !== false,
            showStartTime: config.showStartTime !== false,
            showDuration: config.showDuration !== false,
            showFatherName: config.showFatherName !== false,
            showMotherName: config.showMotherName !== false,
            showAdmissionNo: config.showAdmissionNo !== false,
            showClass: config.showClass !== false,
            showSection: config.showSection !== false,
            showRollNumber: config.showRollNumber !== false,
            showSeating: config.showSeating !== false,
            showContactNo: Boolean(config.showContactNo),
            showUsername: config.showUsername !== false,
            showRegistrationDescription: Boolean(config.showRegistrationDescription),
            showNote: config.showNote !== false,
            ticketsPerPage: config.ticketsPerPage || 1,
            noteInHindi: Boolean(config.noteInHindi),
            note: config.note || "",
            status: "Issued",
          } },
          { upsert: true, new: true }
        );
        created += 1;
      }
      res.status(201).json({ success: true, data: { created }, message: `Generated ${created} hall ticket(s)` });
    } catch (error) { handleError(res, error, "Unable to generate hall tickets"); }
  },

  promoteStructureExecute: async (req, res) => {
    try {
      const school = schoolId(req);
      const { fromSession, toSession } = req.body || {};
      
      if (!fromSession || !toSession) {
        return res.status(400).json({ success: false, message: "Both fromSession and toSession are required" });
      }
      
      if (fromSession === toSession) {
        return res.status(400).json({ success: false, message: "From and To sessions must be different" });
      }

      // Find all exam structures from the source session
      const [systems, gradingSystems, terms, commonTypes, examTypes, areas, grades] = await Promise.all([
        ExamSystem.find({ school, session: fromSession }).lean(),
        ExamGradingSystem.find({ school, session: fromSession }).lean(),
        ExamTerm.find({ school, session: fromSession }).lean(),
        ExamCommonType.find({ school, status: "Active" }).lean(),
        ExamType.find({ school, status: "Active" }).lean(),
        CoScholasticArea.find({ school }).lean(),
        CoScholasticGrade.find({ school, status: "Active" }).lean(),
      ]);

      const counts = {
        examSystems: 0,
        gradingSystems: 0,
        terms: 0,
      };

      // Copy ExamSystems
      for (const sys of systems) {
        const existing = await ExamSystem.findOne({
          school,
          session: toSession,
          className: sys.className,
          term: sys.term,
        });
        
        if (!existing) {
          const newSys = { ...sys };
          delete newSys._id;
          delete newSys.__v;
          delete newSys.createdAt;
          delete newSys.updatedAt;
          newSys.school = school;
          newSys.session = toSession;
          newSys.createdBy = req.user?.id;
          
          await ExamSystem.create(newSys);
          counts.examSystems += 1;
        }
      }

      // Copy GradingSystems
      for (const gs of gradingSystems) {
        const existing = await ExamGradingSystem.findOne({
          school,
          session: toSession,
          name: gs.name,
        });
        
        if (!existing) {
          const newGs = { ...gs };
          delete newGs._id;
          delete newGs.__v;
          delete newGs.createdAt;
          delete newGs.updatedAt;
          newGs.school = school;
          newGs.session = toSession;
          newGs.createdBy = req.user?.id;
          
          await ExamGradingSystem.create(newGs);
          counts.gradingSystems += 1;
        }
      }

      // Copy Terms
      for (const term of terms) {
        const existing = await ExamTerm.findOne({
          school,
          session: toSession,
          name: term.name,
        });
        
        if (!existing) {
          const newTerm = { ...term };
          delete newTerm._id;
          delete newTerm.__v;
          delete newTerm.createdAt;
          delete newTerm.updatedAt;
          newTerm.school = school;
          newTerm.session = toSession;
          newTerm.createdBy = req.user?.id;
          
          await ExamTerm.create(newTerm);
          counts.terms += 1;
        }
      }

      // Create audit log
      await PromoteStructure.create({
        school,
        fromSession,
        toSession,
        className: "All Classes",
        status: "Active",
        createdBy: req.user?.id,
      });

      const totalPromoted = counts.examSystems + counts.gradingSystems + counts.terms;
      
      res.status(201).json({
        success: true,
        data: { counts, totalPromoted },
        message: `Successfully promoted ${totalPromoted} structure(s) from ${fromSession} to ${toSession}`,
      });
    } catch (error) {
      handleError(res, error, "Unable to promote exam structure");
    }
  },

  list: async (req, res) => {
    try {
      const Model = MODELS[req.params.resource];
      if (!Model) return res.status(400).json({ success: false, message: "Invalid exam resource" });
      const query = { school: schoolId(req) };
      if (req.query?.status) query.status = String(req.query.status).trim();
      let records = await Model.find(query).sort({ createdAt: 1, _id: 1 }).lean();
      if (req.params.resource === "hall-ticket" && records.length) {
        const studentIds = records.map((record) => record.studentId).filter(Boolean);
        const students = await StudentAdmission.find({ school: schoolId(req), _id: { $in: studentIds } })
          .select("_id class").populate("class", "class_text").lean();
        const studentsById = new Map(students.map((student) => [String(student._id), student]));
        records = records.flatMap((record) => {
          const student = studentsById.get(String(record.studentId));
          const studentClassId = String(student?.class?._id || student?.class || "");
          const storedClassName = String(record.className || "");
          if (/^[a-f\d]{24}$/i.test(storedClassName) && (!studentClassId || storedClassName !== studentClassId)) return [];
          const className = student?.class?.class_text || record.className || "";
          return [{
            ...record,
            classId: record.classId || studentClassId || null,
            className: /^[a-f\d]{24}$/i.test(className) ? "" : className,
          }];
        });
      }
      const searchQ = String(req.query?.search || "").trim().toLowerCase();
      if (searchQ) {
        records = records.filter((r) =>
          [r.name, r.description, r.weightage, r.code, r.status]
            .map((v) => String(v ?? "").toLowerCase())
            .some((text) => text.includes(searchQ))
        );
      }
      const hasPagination = req.query?.page !== undefined || req.query?.limit !== undefined;
      if (hasPagination) {
        const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 10));
        const total = records.length;
        const totalPages = Math.max(1, Math.ceil(total / limit));
        const page = Math.max(1, Math.min(totalPages, Number(req.query.page) || 1));
        const start = (page - 1) * limit;
        const paged = records.slice(start, start + limit);
        return res.json({
          success: true,
          data: paged,
          pagination: { total, page, limit, totalPages },
        });
      }
      res.json({ success: true, data: records });
    } catch (error) { handleError(res, error, "Unable to load exam records"); }
  },

  create: async (req, res) => {
    try {
      const Model = MODELS[req.params.resource];
      if (!Model) return res.status(400).json({ success: false, message: "Invalid exam resource" });
      if (!req.body || typeof req.body !== "object") return res.status(400).json({ success: false, message: "Exam data is required" });
      const data = sanitize(req.body);
      if (req.params.resource === "system") {
        data.name = String(data.name || "").trim();
        if (!data.name) return res.status(400).json({ success: false, message: "Exam System Name is required" });
        const duplicate = await ExamSystem.findOne({ school: schoolId(req), name: data.name }).select("_id").lean();
        if (duplicate) return res.status(409).json({ success: false, message: "An Exam System with this name already exists" });
      }
      const record = await Model.create({ school: schoolId(req), ...data, createdBy: req.user?.id });
      res.status(201).json({ success: true, data: record.toObject ? record.toObject() : record, message: "Exam record created" });
    } catch (error) { handleError(res, error, "Unable to create exam record"); }
  },

  update: async (req, res) => {
    try {
      const Model = MODELS[req.params.resource];
      if (!Model) return res.status(400).json({ success: false, message: "Invalid exam resource" });
      const data = sanitize(req.body);
      if (req.params.resource === "system" && String(data.name || "").trim()) {
        data.name = String(data.name).trim();
        const duplicate = await ExamSystem.findOne({ school: schoolId(req), name: data.name, _id: { $ne: req.params.id } }).select("_id").lean();
        if (duplicate) return res.status(409).json({ success: false, message: "An Exam System with this name already exists" });
      }
      const record = await Model.findOneAndUpdate({ _id: req.params.id, school: schoolId(req) }, { $set: data }, { new: true, runValidators: true });
      if (!record) return res.status(404).json({ success: false, message: "Exam record not found" });
      res.json({ success: true, data: record.toObject ? record.toObject() : record });
    } catch (error) { handleError(res, error, "Unable to update exam record"); }
  },

  remove: async (req, res) => {
    try {
      const Model = MODELS[req.params.resource];
      if (!Model) return res.status(400).json({ success: false, message: "Invalid exam resource" });
      const record = await Model.findOneAndDelete({ _id: req.params.id, school: schoolId(req) });
      if (!record) return res.status(404).json({ success: false, message: "Exam record not found" });
      res.json({ success: true, data: record._id });
    } catch (error) { handleError(res, error, "Unable to remove exam record"); }
  },

  myResults: async (req, res) => {
    try {
      const school = schoolId(req);
      if (!school) {
        return res.status(401).json({ success: false, message: "School context missing" });
      }
      const reqSession = String(req.query?.session || "").trim();
      const reqTerm = String(req.query?.term || "").trim();
      const currentSession = getAcademicSession();

      // Resolve logged-in student securely
      const candidateIds = new Set();
      [
        req.user?.studentId,
        req.user?.id,
        req.user?._id,
        ...(Array.isArray(req.rbac?.scope?.studentIds) ? req.rbac.scope.studentIds : []),
      ].forEach((val) => {
        if (val && mongoose.Types.ObjectId.isValid(String(val))) {
          candidateIds.add(String(val));
        }
      });

      const userAdmissionNo = String(req.user?.admissionNo || "").trim();
      const userEmail = String(req.user?.email || "").trim().toLowerCase();

      let admissionDoc = null;
      let studentDoc = null;

      if (candidateIds.size > 0) {
        const oidList = [...candidateIds].map((id) => new mongoose.Types.ObjectId(id));
        admissionDoc = await StudentAdmission.findOne({ school, _id: { $in: oidList } })
          .populate("class", "class_text class_num")
          .lean();
      }
      if (!admissionDoc && userAdmissionNo) {
        admissionDoc = await StudentAdmission.findOne({ school, admissionNo: userAdmissionNo })
          .populate("class", "class_text class_num")
          .lean();
      }
      if (!admissionDoc && userEmail) {
        admissionDoc = await StudentAdmission.findOne({
          school,
          email: new RegExp(`^${userEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
        })
          .populate("class", "class_text class_num")
          .lean();
      }

      if (candidateIds.size > 0) {
        const oidList = [...candidateIds].map((id) => new mongoose.Types.ObjectId(id));
        studentDoc = await Student.findOne({ school, _id: { $in: oidList } })
          .populate("student_class", "class_text class_num")
          .lean();
      }
      if (!studentDoc && userEmail) {
        studentDoc = await Student.findOne({
          school,
          email: new RegExp(`^${userEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
        })
          .populate("student_class", "class_text class_num")
          .lean();
      }

      if (!admissionDoc && studentDoc) {
        const fallbackOr = [];
        if (studentDoc.email) {
          fallbackOr.push({ email: new RegExp(`^${String(studentDoc.email).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") });
        }
        if (studentDoc.roll_number) {
          fallbackOr.push({ rollNumber: String(studentDoc.roll_number).trim() });
        }
        if (fallbackOr.length > 0) {
          admissionDoc = await StudentAdmission.findOne({ school, $or: fallbackOr })
            .populate("class", "class_text class_num")
            .lean();
        }
      }

      const idStrings = new Set();
      if (admissionDoc?._id) idStrings.add(String(admissionDoc._id));
      if (studentDoc?._id) idStrings.add(String(studentDoc._id));
      const objectIds = [...idStrings]
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
        .map((id) => new mongoose.Types.ObjectId(id));

      const admissionNos = Array.from(new Set([
        admissionDoc?.admissionNo,
        userAdmissionNo,
      ].map((v) => String(v || "").trim()).filter(Boolean)));

      const studentName = admissionDoc
        ? [admissionDoc.firstName, admissionDoc.lastName].filter(Boolean).join(" ").trim()
        : String(studentDoc?.name || req.user?.name || req.user?.owner_name || "").trim();
      const className = String(
        admissionDoc?.class?.class_text ||
        studentDoc?.student_class?.class_text ||
        ""
      ).trim();
      const section = String(admissionDoc?.section || "").trim();
      const rollNumber = String(admissionDoc?.rollNumber || studentDoc?.roll_number || "").trim();

      const studentOr = [];
      if (objectIds.length > 0) studentOr.push({ studentId: { $in: objectIds } });
      if (admissionNos.length > 0) studentOr.push({ admissionNo: { $in: admissionNos } });
      if (studentOr.length === 0 && studentName) {
        const nameMatch = {
          studentName: new RegExp(`^${studentName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
        };
        if (className) nameMatch.className = className;
        studentOr.push(nameMatch);
      }

      const [schoolDoc, gradingSystems, sessionDocs] = await Promise.all([
        School.findById(school)
          .select("school_name address phone email school_image websiteAddress affiliationNo city state pincode principalSignature boardLogo")
          .lean(),
        ExamGradingSystem.find({ school, status: { $ne: "Inactive" } }).sort({ createdAt: -1 }).lean(),
        MasterConfiguration.find({ school, module: "session", active: { $ne: false } })
          .sort({ createdAt: -1 })
          .select("name data")
          .lean(),
      ]);

      let rawMarks = [];
      let rawReportCards = [];
      let rawCoScholastic = [];
      let rawSubjectRemarks = [];
      let rawAtl = [];

      if (studentOr.length > 0) {
        [rawMarks, rawReportCards, rawCoScholastic, rawSubjectRemarks, rawAtl] = await Promise.all([
          ExamMarks.find({ school, $or: studentOr }).sort({ session: -1, createdAt: -1 }).lean(),
          ReportCard.find({ school, $or: studentOr }).sort({ session: -1, createdAt: -1 }).lean(),
          CoScholasticMarks.find({ school, $or: studentOr }).sort({ session: -1, createdAt: -1 }).lean(),
          SubjectRemarks.find({ school, $or: studentOr }).sort({ session: -1, createdAt: -1 }).lean(),
          ApproachesToLearning.find({ school, $or: studentOr }).sort({ session: -1, createdAt: -1 }).lean(),
        ]);
      }

      const activeGrading = gradingSystems[0] || null;
      const gradingBands = (activeGrading?.grades || [])
        .slice()
        .sort((a, b) => (b.minPercentage ?? b.minMarks ?? 0) - (a.minPercentage ?? a.minMarks ?? 0));

      const computeGrade = (pct) => {
        const val = Number(pct) || 0;
        if (gradingBands.length > 0) {
          const matched = gradingBands.find(
            (g) => val >= (g.minPercentage ?? g.minMarks ?? 0) && val <= (g.maxPercentage ?? g.maxMarks ?? 100)
          );
          if (matched) return { grade: matched.grade || "", gradePoint: Number(matched.gradePoint ?? 0) };
        }
        if (val >= 91) return { grade: "A1", gradePoint: 10 };
        if (val >= 81) return { grade: "A2", gradePoint: 9 };
        if (val >= 71) return { grade: "B1", gradePoint: 8 };
        if (val >= 61) return { grade: "B2", gradePoint: 7 };
        if (val >= 51) return { grade: "C1", gradePoint: 6 };
        if (val >= 41) return { grade: "C2", gradePoint: 5 };
        if (val >= 33) return { grade: "D", gradePoint: 4 };
        return { grade: "E", gradePoint: 0 };
      };

      const remarkMap = new Map();
      rawSubjectRemarks.forEach((rm) => {
        const s = String(rm.session || "").trim().toLowerCase();
        const t = String(rm.term || "").trim().toLowerCase();
        const et = String(rm.examType || "").trim().toLowerCase();
        const sub = String(rm.subject || "").trim().toLowerCase();
        if (!sub || !rm.remark) return;
        remarkMap.set(`${s}|${t}|${et}|${sub}`, rm.remark);
        if (!remarkMap.has(`${s}|${t}||${sub}`)) remarkMap.set(`${s}|${t}||${sub}`, rm.remark);
        if (!remarkMap.has(`${s}|||${sub}`)) remarkMap.set(`${s}|||${sub}`, rm.remark);
      });

      const lookupRemark = (sess, term, examType, subject) => {
        const s = String(sess || "").trim().toLowerCase();
        const t = String(term || "").trim().toLowerCase();
        const et = String(examType || "").trim().toLowerCase();
        const sub = String(subject || "").trim().toLowerCase();
        return (
          remarkMap.get(`${s}|${t}|${et}|${sub}`) ||
          remarkMap.get(`${s}|${t}||${sub}`) ||
          remarkMap.get(`${s}|||${sub}`) ||
          ""
        );
      };

      const groups = new Map();
      const ensureGroup = (sess, term, examName, examType, createdAt) => {
        const sVal = String(sess || currentSession).trim();
        const tVal = String(term || "").trim();
        const eVal = String(examName || examType || "Assessment").trim();
        const key = `${sVal.toLowerCase()}||${tVal.toLowerCase()}||${eVal.toLowerCase()}`;
        if (!groups.has(key)) {
          groups.set(key, {
            key,
            session: sVal,
            term: tVal,
            examName: eVal,
            examType: String(examType || "").trim(),
            subjectsMap: new Map(),
            coScholasticMap: new Map(),
            atlSkills: [],
            rank: 0,
            attendance: 0,
            classTeacherRemark: "",
            principalRemark: "",
            remarks: "",
            publishedAt: createdAt || null,
            reportCardId: null,
          });
        }
        const g = groups.get(key);
        if (!g.examType && examType) g.examType = String(examType).trim();
        if (createdAt && (!g.publishedAt || new Date(createdAt) > new Date(g.publishedAt))) {
          g.publishedAt = createdAt;
        }
        return g;
      };

      rawMarks.forEach((m) => {
        const g = ensureGroup(m.session, m.term, m.examName, m.examType, m.updatedAt || m.createdAt);
        const subKey = String(m.subject || "").trim().toLowerCase();
        if (!subKey) return;
        const maxMarks = Number(m.maxMarks) > 0 ? Number(m.maxMarks) : 100;
        const obtainedMarks = Number(m.obtainedMarks) || 0;
        const isAbsent = Boolean(m.isAbsent);
        const pct = isAbsent ? 0 : Math.round((obtainedMarks / maxMarks) * 10000) / 100;
        const autoGrade = computeGrade(pct);
        const grade = String(m.grade || autoGrade.grade).trim();
        const gradePoint = Number(m.gradePoint || autoGrade.gradePoint || 0);
        const passMarks = Math.round(maxMarks * 0.33);
        const remark = String(m.remark || lookupRemark(g.session, g.term, g.examType, m.subject) || "").trim();
        g.subjectsMap.set(subKey, {
          subject: String(m.subject || "").trim(),
          obtainedMarks,
          maxMarks,
          passMarks,
          percentage: pct,
          grade,
          gradePoint,
          isAbsent,
          status: isAbsent ? "Absent" : pct >= 33 ? "Pass" : "Fail",
          remark,
        });
      });

      rawReportCards.forEach((rc) => {
        const g = ensureGroup(rc.session, rc.term, rc.examName, rc.examType, rc.updatedAt || rc.createdAt);
        g.reportCardId = String(rc._id);
        if (rc.rank > 0) g.rank = Number(rc.rank);
        if (rc.attendance > 0) g.attendance = Number(rc.attendance);
        if (rc.classTeacherRemark) g.classTeacherRemark = String(rc.classTeacherRemark).trim();
        if (rc.principalRemark) g.principalRemark = String(rc.principalRemark).trim();
        if (rc.remarks) g.remarks = String(rc.remarks).trim();

        (rc.subjects || []).forEach((s) => {
          const subKey = String(s.subject || "").trim().toLowerCase();
          if (!subKey) return;
          const existing = g.subjectsMap.get(subKey);
          if (existing) {
            if (!existing.remark && s.remark) existing.remark = String(s.remark).trim();
            return;
          }
          const maxMarks = Number(s.maxMarks) > 0 ? Number(s.maxMarks) : 100;
          const obtainedMarks = Number(s.obtainedMarks) || 0;
          const pct = Number(s.percentage ?? (Math.round((obtainedMarks / maxMarks) * 10000) / 100));
          const autoGrade = computeGrade(pct);
          g.subjectsMap.set(subKey, {
            subject: String(s.subject || "").trim(),
            obtainedMarks,
            maxMarks,
            passMarks: Math.round(maxMarks * 0.33),
            percentage: pct,
            grade: String(s.grade || autoGrade.grade).trim(),
            gradePoint: Number(s.gradePoint || autoGrade.gradePoint || 0),
            isAbsent: false,
            status: pct >= 33 ? "Pass" : "Fail",
            remark: String(s.remark || lookupRemark(g.session, g.term, g.examType, s.subject) || "").trim(),
          });
        });

        (rc.coScholastic || []).forEach((cs) => {
          const aKey = String(cs.area || "").trim().toLowerCase();
          if (!aKey) return;
          g.coScholasticMap.set(aKey, {
            area: String(cs.area || "").trim(),
            grade: String(cs.grade || "").trim(),
            gradePoint: Number(cs.gradePoint || 0),
            remark: String(cs.remark || "").trim(),
          });
        });
      });

      const allExams = [...groups.values()].map((g) => {
        const subjects = [...g.subjectsMap.values()].sort((a, b) => a.subject.localeCompare(b.subject));
        const totalMax = subjects.reduce((sum, s) => sum + (Number(s.maxMarks) || 0), 0);
        const totalObtained = subjects.reduce((sum, s) => sum + (s.isAbsent ? 0 : Number(s.obtainedMarks) || 0), 0);
        const percentage = totalMax > 0 ? Math.round((totalObtained / totalMax) * 10000) / 100 : 0;
        const autoGrade = computeGrade(percentage);
        const allAbsent = subjects.length > 0 && subjects.every((s) => s.isAbsent);
        const anyFail = subjects.some((s) => !s.isAbsent && s.percentage < 33);
        const result = allAbsent ? "Absent" : anyFail || percentage < 33 ? "Fail" : "Pass";

        // Attach matching CoScholasticMarks
        rawCoScholastic.forEach((cs) => {
          const sameSession = !cs.session || String(cs.session).trim().toLowerCase() === g.session.toLowerCase();
          const sameTerm = !cs.term || !g.term || String(cs.term).trim().toLowerCase() === g.term.toLowerCase();
          if (sameSession && sameTerm) {
            const aKey = String(cs.area || "").trim().toLowerCase();
            if (aKey && !g.coScholasticMap.has(aKey)) {
              g.coScholasticMap.set(aKey, {
                area: String(cs.area || "").trim(),
                grade: String(cs.grade || "").trim(),
                gradePoint: Number(cs.gradePoint || 0),
                remark: String(cs.remark || "").trim(),
              });
            }
          }
        });

        const atlSkills = rawAtl
          .filter((a) => {
            const sameSession = !a.session || String(a.session).trim().toLowerCase() === g.session.toLowerCase();
            const sameTerm = !a.term || !g.term || String(a.term).trim().toLowerCase() === g.term.toLowerCase();
            return sameSession && sameTerm;
          })
          .map((a) => ({
            skillCategory: String(a.skillCategory || "").trim(),
            skillCluster: String(a.skillCluster || "").trim(),
            level: String(a.level || "").trim(),
            remark: String(a.remark || "").trim(),
          }));

        return {
          id: g.key,
          reportCardId: g.reportCardId,
          session: g.session,
          term: g.term,
          examName: g.examName,
          examType: g.examType,
          totalObtained: Math.round(totalObtained * 100) / 100,
          totalMax: Math.round(totalMax * 100) / 100,
          percentage,
          grade: autoGrade.grade,
          gradePoint: autoGrade.gradePoint,
          rank: g.rank,
          attendance: g.attendance,
          result,
          classTeacherRemark: g.classTeacherRemark,
          principalRemark: g.principalRemark,
          remarks: g.remarks,
          publishedAt: g.publishedAt,
          subjects,
          coScholastic: [...g.coScholasticMap.values()],
          atlSkills,
        };
      }).sort((a, b) => {
        if (b.session !== a.session) return b.session.localeCompare(a.session);
        const da = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
        const db = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
        return db - da;
      });

      const sessionNames = sessionDocs
        .map((s) => s.name || s.data?.sessionName || s.data?.name)
        .filter(Boolean);
      const sessions = Array.from(new Set([
        currentSession,
        ...sessionNames,
        ...allExams.map((e) => e.session),
      ].map((v) => String(v || "").trim()).filter(Boolean)));

      const exams = allExams.filter((e) => {
        if (reqSession && reqSession !== "All" && e.session.toLowerCase() !== reqSession.toLowerCase()) return false;
        if (reqTerm && reqTerm !== "All" && e.term.toLowerCase() !== reqTerm.toLowerCase()) return false;
        return true;
      });

      const totalExams = exams.length;
      const passedExams = exams.filter((e) => e.result === "Pass").length;
      const failedExams = exams.filter((e) => e.result === "Fail").length;
      const sumObt = exams.reduce((s, e) => s + e.totalObtained, 0);
      const sumMax = exams.reduce((s, e) => s + e.totalMax, 0);
      const overallPercentage = sumMax > 0 ? Math.round((sumObt / sumMax) * 10000) / 100 : 0;
      const overallGradeObj = computeGrade(overallPercentage);
      const totalSubjectsEvaluated = exams.reduce((s, e) => s + e.subjects.length, 0);
      const highestExamPercentage = exams.length > 0 ? Math.max(...exams.map((e) => e.percentage)) : 0;

      let bestSubject = null;
      exams.forEach((e) => {
        e.subjects.forEach((sub) => {
          if (sub.isAbsent) return;
          if (!bestSubject || sub.percentage > bestSubject.percentage) {
            bestSubject = {
              subject: sub.subject,
              percentage: sub.percentage,
              grade: sub.grade,
              examName: e.examName,
              obtainedMarks: sub.obtainedMarks,
              maxMarks: sub.maxMarks,
            };
          }
        });
      });

      const coScholastic = rawCoScholastic.map((cs) => ({
        session: String(cs.session || currentSession).trim(),
        term: String(cs.term || "").trim(),
        area: String(cs.area || "").trim(),
        grade: String(cs.grade || "").trim(),
        gradePoint: Number(cs.gradePoint || 0),
        remark: String(cs.remark || "").trim(),
      }));

      const atlSkills = rawAtl.map((a) => ({
        session: String(a.session || currentSession).trim(),
        term: String(a.term || "").trim(),
        skillCategory: String(a.skillCategory || "").trim(),
        skillCluster: String(a.skillCluster || "").trim(),
        level: String(a.level || "").trim(),
        remark: String(a.remark || "").trim(),
      }));

      return res.json({
        success: true,
        data: {
          school: schoolDoc
            ? {
                name: schoolDoc.school_name || "",
                address: schoolDoc.address || "",
                city: schoolDoc.city || "",
                state: schoolDoc.state || "",
                pincode: schoolDoc.pincode || "",
                phone: schoolDoc.phone || "",
                email: schoolDoc.email || "",
                image: schoolDoc.school_image || "",
                website: schoolDoc.websiteAddress || "",
                affiliationNo: schoolDoc.affiliationNo || "",
                principalSignature: schoolDoc.principalSignature || "",
                boardLogo: schoolDoc.boardLogo || "",
              }
            : null,
          student: {
            id: String(admissionDoc?._id || studentDoc?._id || ""),
            name: studentName || "Student",
            admissionNo: admissionDoc?.admissionNo || "",
            rollNumber,
            className,
            section,
            fatherName: admissionDoc?.fatherName || studentDoc?.guardian || "",
            motherName: admissionDoc?.motherName || "",
            photo: admissionDoc?.photo || admissionDoc?.studentImage || studentDoc?.student_image || "",
          },
          currentSession,
          sessions,
          summary: {
            totalExams,
            passedExams,
            failedExams,
            overallPercentage,
            overallGrade: totalExams > 0 ? overallGradeObj.grade : "-",
            totalSubjectsEvaluated,
            highestExamPercentage,
            bestSubject,
            coScholasticCount: coScholastic.length,
          },
          exams,
          coScholastic,
          atlSkills,
        },
      });
    } catch (error) {
      return handleError(res, error, "Unable to load your exam results");
    }
  },

  myExamSchedule: async (req, res) => {
    try {
      const school = schoolId(req);
      if (!school) {
        return res.status(401).json({ success: false, message: "School context missing" });
      }
      const reqSession = String(req.query?.session || "").trim();
      const currentSession = getAcademicSession();
      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
      const isParent = roleUpper === "PARENT";

      const candidateIds = new Set();
      [
        req.user?.studentId,
        req.user?.id,
        req.user?._id,
        ...(Array.isArray(req.rbac?.scope?.studentIds) ? req.rbac.scope.studentIds : []),
      ].forEach((val) => {
        if (val && mongoose.Types.ObjectId.isValid(String(val))) candidateIds.add(String(val));
      });
      const oidList = [...candidateIds].map((id) => new mongoose.Types.ObjectId(id));
      const userAdmissionNo = String(req.user?.admissionNo || "").trim();
      const userEmail = String(req.user?.email || "").trim().toLowerCase();
      const escapedEmail = userEmail ? userEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "";

      const admissionOr = [];
      if (isParent && mongoose.Types.ObjectId.isValid(String(req.user?.id || ""))) {
        admissionOr.push({ parentUser: req.user.id });
      }
      if (!isParent && mongoose.Types.ObjectId.isValid(String(req.user?.id || ""))) {
        admissionOr.push({ studentUser: req.user.id });
      }
      if (oidList.length > 0) admissionOr.push({ _id: { $in: oidList } });
      if (userAdmissionNo) admissionOr.push({ admissionNo: userAdmissionNo });
      if (escapedEmail) admissionOr.push({ email: new RegExp(`^${escapedEmail}$`, "i") });

      const studentOr = [];
      if (!isParent && oidList.length > 0) studentOr.push({ _id: { $in: oidList } });
      if (!isParent && escapedEmail) studentOr.push({ email: new RegExp(`^${escapedEmail}$`, "i") });

      const [initialAdmission, studentDoc] = await Promise.all([
        admissionOr.length > 0
          ? StudentAdmission.findOne({ school, $or: admissionOr })
              .populate("class", "class_text class_num")
              .lean()
          : Promise.resolve(null),
        studentOr.length > 0
          ? Student.findOne({ school, $or: studentOr })
              .populate("student_class", "class_text class_num")
              .lean()
          : Promise.resolve(null),
      ]);

      let admissionDoc = initialAdmission;
      if (!admissionDoc && studentDoc) {
        const fallbackOr = [];
        if (studentDoc.email) {
          const esc = String(studentDoc.email).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          fallbackOr.push({ email: new RegExp(`^${esc}$`, "i") });
        }
        if (studentDoc.roll_number) {
          fallbackOr.push({ rollNumber: String(studentDoc.roll_number).trim() });
        }
        if (fallbackOr.length > 0) {
          admissionDoc = await StudentAdmission.findOne({ school, $or: fallbackOr })
            .populate("class", "class_text class_num")
            .lean();
        }
      }

      const classId = admissionDoc?.class?._id || admissionDoc?.class || studentDoc?.student_class?._id || studentDoc?.student_class || null;
      const className = String(admissionDoc?.class?.class_text || studentDoc?.student_class?.class_text || "").trim();
      const section = String(admissionDoc?.section || "").trim();
      const studentName = admissionDoc
        ? [admissionDoc.firstName, admissionDoc.lastName].filter(Boolean).join(" ").trim()
        : String(studentDoc?.name || req.user?.name || req.user?.owner_name || "Student").trim();

      const [schoolDoc, examTypesDocs, examSystemDocs, rawSchedules, sessionDocs] = await Promise.all([
        School.findById(school)
          .select("school_name address city state pincode phone email school_image")
          .lean(),
        ExamType.find({ school, status: { $ne: "Inactive" } }).sort({ createdAt: 1, name: 1 }).lean(),
        ExamSystem.find({ school, status: { $ne: "Inactive" } }).sort({ createdAt: -1 }).lean(),
        ExamSchedule.find({ school, status: { $ne: "Inactive" } }).sort({ startDate: 1, createdAt: 1 }).lean(),
        MasterConfiguration.find({ school, module: "session", active: { $ne: false } })
          .sort({ createdAt: -1 })
          .select("name data")
          .lean(),
      ]);

      const classMatches = (docClass = "", docClassId = null) => {
        const cleanDoc = String(docClass || "").trim().toLowerCase();
        const studentClassLower = className.toLowerCase();
        if (!cleanDoc && !docClassId) return true;
        if (docClassId && classId && String(docClassId) === String(classId)) return true;
        if (studentClassLower && cleanDoc === studentClassLower) return true;
        if (classId && cleanDoc === String(classId).toLowerCase()) return true;
        return false;
      };

      const sectionMatches = (docSection = "") => {
        const cleanSec = String(docSection || "").trim().toLowerCase();
        if (!cleanSec || !section) return true;
        return cleanSec === section.toLowerCase();
      };

      const studentSchedules = rawSchedules.filter((sc) => {
        const okCls = classMatches(sc.className);
        const okSec = sectionMatches(sc.section);
        const okSess = !reqSession || reqSession === "All" || !sc.session || String(sc.session).trim().toLowerCase() === reqSession.toLowerCase();
        return okCls && okSec && okSess;
      });

      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);

      const normalizePaper = (subj, scheduleDoc, idx) => {
        const dt = subj.date ? new Date(subj.date) : null;
        let paperStatus = "Scheduled";
        let daysAway = null;
        let dayName = "";
        if (dt && !Number.isNaN(dt.getTime())) {
          dayName = dt.toLocaleDateString("en-US", { weekday: "long" });
          const cmp = new Date(dt);
          cmp.setHours(0, 0, 0, 0);
          daysAway = Math.round((cmp.getTime() - todayStart.getTime()) / 86400000);
          if (daysAway < 0) paperStatus = "Completed";
          else if (daysAway === 0) paperStatus = "Today";
          else paperStatus = "Upcoming";
        }
        return {
          id: `${scheduleDoc._id}-${idx}`,
          scheduleId: String(scheduleDoc._id),
          examName: String(scheduleDoc.examName || "").trim(),
          examType: String(scheduleDoc.examType || scheduleDoc.examName || "").trim(),
          session: String(scheduleDoc.session || "").trim(),
          subjectName: String(subj.subjectName || "Subject").trim(),
          date: subj.date || null,
          dayName,
          startTime: String(subj.startTime || "").trim(),
          endTime: String(subj.endTime || "").trim(),
          duration: Number(subj.duration) || 0,
          maxMarks: Number(subj.maxMarks) || 0,
          passingMarks: Number(subj.passingMarks) || 0,
          seating: String(subj.seating || scheduleDoc.seating || "").trim(),
          tag: String(subj.tag || scheduleDoc.tag || "").trim(),
          additionalInfo: String(subj.additionalInfo || scheduleDoc.additionalInfo || "").trim(),
          status: paperStatus,
          daysAway,
        };
      };

      // Build exam type cards list from ExamType, ExamSystem.examTypeAssignments, and ExamSchedule
      const cardsMap = new Map();
      const ensureCard = ({ key, title, code = "", description = "", commonType = "", term = "", session = "", maxMarks = 0, duration = 0, order = 999 }) => {
        const cleanTitle = String(title || "").trim();
        if (!cleanTitle) return null;
        const mapKey = String(key || cleanTitle.toLowerCase());
        if (!cardsMap.has(mapKey)) {
          cardsMap.set(mapKey, {
            id: mapKey,
            title: cleanTitle,
            code: String(code || "").trim(),
            description: String(description || "").trim(),
            commonType: String(commonType || "").trim(),
            term: String(term || "").trim(),
            session: String(session || "").trim(),
            defaultMaxMarks: Number(maxMarks) || 0,
            defaultDuration: Number(duration) || 0,
            order,
            startDate: null,
            endDate: null,
            papers: [],
            schedules: [],
          });
        }
        const card = cardsMap.get(mapKey);
        if (!card.description && description) card.description = String(description).trim();
        if (!card.term && term) card.term = String(term).trim();
        if (!card.session && session) card.session = String(session).trim();
        if (!card.commonType && commonType) card.commonType = String(commonType).trim();
        return card;
      };

      // 1. Seed cards from ExamType master
      examTypesDocs.forEach((et, idx) => {
        ensureCard({
          key: `et-${et._id}`,
          title: et.name,
          code: et.code,
          description: et.description,
          commonType: et.commonType,
          maxMarks: et.maxMarks,
          duration: et.duration,
          order: idx,
        });
      });

      // 2. Enrich / add cards from matching ExamSystem examTypeAssignments
      examSystemDocs.forEach((sys) => {
        const assignedClasses = Array.isArray(sys.classAssignments) ? sys.classAssignments : [];
        const sysMatchesClass =
          assignedClasses.length > 0
            ? assignedClasses.some((ca) => ca.enabled !== false && classMatches(ca.className, ca.classId))
            : classMatches(sys.className, sys.classId);
        if (!sysMatchesClass) return;
        const sysSessOk = !reqSession || reqSession === "All" || !sys.session || String(sys.session).trim().toLowerCase() === reqSession.toLowerCase();
        if (!sysSessOk) return;

        (sys.examTypeAssignments || []).forEach((eta, idx) => {
          if (eta.enabled === false || !eta.examType) return;
          const existingByTitle = [...cardsMap.values()].find(
            (c) => c.title.toLowerCase() === String(eta.examType).trim().toLowerCase()
          );
          if (existingByTitle) {
            if (!existingByTitle.term && eta.term) existingByTitle.term = String(eta.term).trim();
            if (!existingByTitle.session && sys.session) existingByTitle.session = String(sys.session).trim();
            if (!existingByTitle.description && eta.description) existingByTitle.description = String(eta.description).trim();
          } else {
            ensureCard({
              key: `sys-${sys._id}-${idx}`,
              title: eta.examType,
              description: eta.description || "",
              term: eta.term || "",
              session: sys.session || "",
              order: Number(eta.order) || 100 + idx,
            });
          }
        });
      });

      // 3. Attach ExamSchedule docs and their subject papers
      const allPapers = [];
      studentSchedules.forEach((sc, sIdx) => {
        const targetLabel = String(sc.examType || sc.examName || "").trim();
        const nameLower = String(sc.examName || "").trim().toLowerCase();
        const typeLower = String(sc.examType || "").trim().toLowerCase();

        let card = [...cardsMap.values()].find(
          (c) =>
            (typeLower && c.title.toLowerCase() === typeLower) ||
            (nameLower && c.title.toLowerCase() === nameLower)
        );
        if (!card) {
          card = ensureCard({
            key: `sc-${sc._id}`,
            title: targetLabel || `Exam ${sIdx + 1}`,
            description: sc.additionalInfo || "",
            session: sc.session || "",
            order: 500 + sIdx,
          });
        }
        if (!card) return;

        if (sc.session && !card.session) card.session = String(sc.session).trim();
        if (sc.startDate && (!card.startDate || new Date(sc.startDate) < new Date(card.startDate))) {
          card.startDate = sc.startDate;
        }
        if (sc.endDate && (!card.endDate || new Date(sc.endDate) > new Date(card.endDate))) {
          card.endDate = sc.endDate;
        }

        const papers = (sc.subjects || []).map((subj, pIdx) => normalizePaper(subj, sc, pIdx));
        papers.forEach((p) => {
          card.papers.push(p);
          allPapers.push(p);
        });
        card.schedules.push({
          id: String(sc._id),
          examName: String(sc.examName || "").trim(),
          examType: String(sc.examType || "").trim(),
          session: String(sc.session || "").trim(),
          startDate: sc.startDate || null,
          endDate: sc.endDate || null,
          seating: String(sc.seating || "").trim(),
          additionalInfo: String(sc.additionalInfo || "").trim(),
          paperCount: papers.length,
        });
      });

      const examTypes = [...cardsMap.values()]
        .map((c) => {
          const sortedPapers = [...c.papers].sort((a, b) => {
            const da = a.date ? new Date(a.date).getTime() : Number.MAX_SAFE_INTEGER;
            const db = b.date ? new Date(b.date).getTime() : Number.MAX_SAFE_INTEGER;
            return da - db;
          });
          const dates = sortedPapers.map((p) => p.date).filter(Boolean).map((d) => new Date(d).getTime());
          const startDate = c.startDate || (dates.length ? new Date(Math.min(...dates)) : null);
          const endDate = c.endDate || (dates.length ? new Date(Math.max(...dates)) : null);
          const upcomingCount = sortedPapers.filter((p) => p.status === "Upcoming" || p.status === "Today").length;
          return {
            id: c.id,
            title: c.title,
            code: c.code,
            description: c.description,
            commonType: c.commonType,
            term: c.term,
            session: c.session,
            defaultMaxMarks: c.defaultMaxMarks,
            defaultDuration: c.defaultDuration,
            order: c.order,
            startDate,
            endDate,
            paperCount: sortedPapers.length,
            upcomingCount,
            hasSchedule: sortedPapers.length > 0,
            papers: sortedPapers,
            schedules: c.schedules,
          };
        })
        .sort((a, b) => {
          if (a.hasSchedule !== b.hasSchedule) return a.hasSchedule ? -1 : 1;
          return (a.order ?? 999) - (b.order ?? 999);
        });

      const upcomingPapersList = allPapers
        .filter((p) => p.status === "Upcoming" || p.status === "Today")
        .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
      const nextExam = upcomingPapersList[0] || null;

      const sessionNames = sessionDocs
        .map((s) => s.name || s.data?.sessionName || s.data?.name)
        .filter(Boolean);
      const sessions = Array.from(new Set([
        currentSession,
        ...sessionNames,
        ...rawSchedules.map((sc) => sc.session),
      ].map((v) => String(v || "").trim()).filter(Boolean)));

      return res.json({
        success: true,
        data: {
          school: schoolDoc
            ? {
                name: schoolDoc.school_name || "",
                address: [schoolDoc.address, schoolDoc.city, schoolDoc.state, schoolDoc.pincode].filter(Boolean).join(", "),
                phone: schoolDoc.phone || "",
                email: schoolDoc.email || "",
                image: schoolDoc.school_image || "",
              }
            : null,
          student: {
            id: String(admissionDoc?._id || studentDoc?._id || ""),
            name: studentName,
            admissionNo: String(admissionDoc?.admissionNo || "").trim(),
            rollNumber: String(admissionDoc?.rollNumber || studentDoc?.roll_number || "").trim(),
            className,
            section,
            photo: admissionDoc?.photo || admissionDoc?.studentImage || studentDoc?.student_image || "",
          },
          currentSession,
          sessions,
          summary: {
            totalExamTypes: examTypes.length,
            scheduledExamTypes: examTypes.filter((e) => e.hasSchedule).length,
            totalPapers: allPapers.length,
            upcomingPapers: upcomingPapersList.length,
            nextExam,
          },
          examTypes,
          allPapers: allPapers.sort((a, b) => {
            const da = a.date ? new Date(a.date).getTime() : Number.MAX_SAFE_INTEGER;
            const db = b.date ? new Date(b.date).getTime() : Number.MAX_SAFE_INTEGER;
            return da - db;
          }),
        },
      });
    } catch (error) {
      return handleError(res, error, "Unable to load your exam schedule");
    }
  },
};

module.exports = exportedFunctions;
