/**
 * Exam → Test Assignment Controller
 *
 * Full lifecycle for assigning tests (from Question Bank, Online Exams, or External links)
 * to classes/sections/students with unique per-student access links, live tracking,
 * bulk grading, ExamMarks sync, and a public student test-taking runner.
 */
const crypto = require("crypto");
const mongoose = require("mongoose");
const {
  TestAssignment, OnlineExam, ExamQuestion, ExamMarks, ExamGradingSystem,
} = require("../model/exam/exam.models");
const Class = require("../model/class.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Student = require("../model/role/student.model");
const School = require("../model/role/school.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const { getAcademicSession } = require("../utils/academicSession");

const MAX_STUDENTS = 2000;
const VALID_STATUSES = ["Draft", "Active", "Scheduled", "Completed", "Closed", "Inactive"];
const ASSIGNEE_STATUSES = ["Assigned", "In Progress", "Completed", "Absent", "Expired"];

const schoolId = (req) => req.user?.schoolId || req.user?.school;
const isObjectId = (v) => Boolean(v) && mongoose.Types.ObjectId.isValid(String(v));
const str = (v) => String(v ?? "").trim();
const round1 = (n) => Math.round(Number(n || 0) * 10) / 10;
const genToken = () => crypto.randomBytes(12).toString("hex");

const genTestCode = (subject = "", title = "") => {
  const prefix = (str(subject) || str(title) || "TST").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 4) || "TST";
  const yr = String(new Date().getFullYear()).slice(-2);
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase().slice(0, 5);
  return `TA-${prefix}-${yr}-${rand}`;
};

const handleError = (res, error, fallback) => {
  if (error?.name === "ValidationError") {
    return res.status(400).json({ success: false, message: Object.values(error.errors).map((e) => e.message).join(", ") });
  }
  if (error?.name === "CastError") return res.status(400).json({ success: false, message: `Invalid value for ${error.path}` });
  if (error?.code === 11000) return res.status(409).json({ success: false, message: "A test assignment with this test code already exists" });
  return res.status(500).json({ success: false, message: fallback, error: error?.message });
};

const rollKey = (roll) => {
  const m = String(roll ?? "").match(/\d+/);
  return m ? Number.parseFloat(m[0]) : Number.MAX_SAFE_INTEGER;
};
const sortAssignees = (list = []) => [...list].sort((a, b) => {
  const d = rollKey(a.rollNumber) - rollKey(b.rollNumber);
  if (d) return d;
  const r = String(a.rollNumber || "").localeCompare(String(b.rollNumber || ""), undefined, { numeric: true });
  if (r) return r;
  return String(a.studentName || "").localeCompare(String(b.studentName || ""));
});

async function resolveSession(school, session) {
  if (str(session)) return str(session);
  const docs = await MasterConfiguration.find({ school, module: "session", active: { $ne: false } })
    .sort({ createdAt: -1 }).select("name data").lean();
  const cur = docs.find((d) => d.data?.isCurrentSession) || docs[0];
  return cur?.name || cur?.data?.sessionName || cur?.data?.name || getAcademicSession();
}

async function resolveClass(school, { classId, className }) {
  if (isObjectId(classId)) {
    const cls = await Class.findOne({ _id: classId, school }).select("_id class_text").lean();
    if (cls) return cls;
  }
  if (str(className)) return Class.findOne({ school, class_text: str(className) }).select("_id class_text").lean();
  return null;
}

function computeStats(assignees = [], totalMarks = 0, passingMarks = 0) {
  const total = assignees.length;
  const completed = assignees.filter((a) => a.status === "Completed").length;
  const inProgress = assignees.filter((a) => a.status === "In Progress").length;
  const absent = assignees.filter((a) => a.status === "Absent").length;
  const pending = assignees.filter((a) => a.status === "Assigned" || a.status === "Expired").length;
  const scored = assignees.filter((a) => a.score !== null && a.score !== undefined && !Number.isNaN(Number(a.score)));
  const max = Number(totalMarks) || 0;
  const passMark = Number(passingMarks) || 0;
  let passed = 0;
  let sumScore = 0;
  let sumPct = 0;
  let highestScore = null;
  let lowestScore = null;

  scored.forEach((a) => {
    const sc = Number(a.score);
    const aMax = Number(a.maxScore) || max;
    const pct = aMax > 0 ? round1((sc / aMax) * 100) : 0;
    sumScore += sc;
    sumPct += pct;
    if (highestScore === null || sc > highestScore) highestScore = sc;
    if (lowestScore === null || sc < lowestScore) lowestScore = sc;
    const isPass = typeof a.passed === "boolean" ? a.passed : (passMark > 0 ? sc >= passMark : pct >= 33);
    if (isPass) passed += 1;
  });

  return {
    total,
    completed,
    inProgress,
    pending,
    absent,
    passed,
    avgScore: scored.length ? round1(sumScore / scored.length) : 0,
    avgPercentage: scored.length ? round1(sumPct / scored.length) : 0,
    highestScore,
    lowestScore,
  };
}

function applyStats(doc) {
  const stats = computeStats(doc.assignees || [], doc.totalMarks, doc.passingMarks);
  doc.stats = stats;
  doc.studentsCount = stats.total;
  doc.completedCount = stats.completed;
}

function summaryOf(doc) {
  const stats = doc.stats || computeStats(doc.assignees || [], doc.totalMarks, doc.passingMarks);
  return {
    _id: doc._id,
    title: doc.title,
    testCode: doc.testCode,
    sourceType: doc.sourceType || "External",
    onlineExamId: doc.onlineExamId || null,
    questionBankExam: doc.questionBankExam || "",
    externalLink: doc.externalLink || "",
    classId: doc.classId || null,
    className: doc.className || "",
    section: doc.section || "",
    subject: doc.subject || "",
    term: doc.term || "",
    examType: doc.examType || "",
    session: doc.session || "",
    instructions: doc.instructions || "",
    date: doc.date || null,
    startAt: doc.startAt || null,
    dueAt: doc.dueAt || null,
    durationMinutes: doc.durationMinutes || 30,
    questionsCount: doc.questionsCount || 0,
    totalMarks: doc.totalMarks || 0,
    passingMarks: doc.passingMarks || 0,
    shuffleQuestions: Boolean(doc.shuffleQuestions),
    showResultImmediately: doc.showResultImmediately !== false,
    allowMultipleAttempts: Boolean(doc.allowMultipleAttempts),
    maxAttempts: doc.maxAttempts || 1,
    studentsCount: doc.studentsCount ?? stats.total,
    completedCount: doc.completedCount ?? stats.completed,
    stats,
    status: doc.status || "Active",
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function buildAssigneeDoc(student, maxScore = 0) {
  return {
    studentId: student._id,
    studentName: `${student.firstName || ""} ${student.lastName || ""}`.trim(),
    admissionNo: student.admissionNo || "",
    rollNumber: student.rollNumber || "",
    section: student.section || "",
    mobile: student.mobileNumber || student.mobile || "",
    email: student.email || "",
    accessToken: genToken(),
    assignedAt: new Date(),
    status: "Assigned",
    maxScore: Number(maxScore) || 0,
  };
}

function isWithinWindow(doc) {
  const now = Date.now();
  if (doc.startAt && now < new Date(doc.startAt).getTime()) return { ok: false, reason: "not_started", message: "This test has not started yet." };
  if (doc.dueAt && now > new Date(doc.dueAt).getTime()) return { ok: false, reason: "expired", message: "The deadline for this test has passed." };
  if (["Closed", "Inactive", "Draft"].includes(doc.status)) return { ok: false, reason: "closed", message: `This test is currently ${doc.status.toLowerCase()}.` };
  return { ok: true };
}

module.exports = {
  // GET /exam/test-assignments/sources?code=...
  sources: async (req, res) => {
    try {
      const school = schoolId(req);
      const code = str(req.query?.code);

      const [onlineExams, qbGroups] = await Promise.all([
        OnlineExam.find({ school, status: { $ne: "Inactive" } })
          .sort({ createdAt: -1 }).limit(200)
          .select("_id title examType className section session date duration totalMarks link")
          .lean(),
        ExamQuestion.aggregate([
          { $match: { school: new mongoose.Types.ObjectId(school) } },
          {
            $group: {
              _id: { examName: "$examName", className: "$className", subject: "$subject" },
              questionsCount: { $sum: 1 },
              totalMarks: { $sum: { $ifNull: ["$marks", 1] } },
              session: { $first: "$session" },
              questionIds: { $push: "$_id" },
            },
          },
          { $sort: { "_id.examName": 1 } },
          { $limit: 200 },
        ]),
      ]);

      const questionBanks = qbGroups.map((g) => ({
        key: `${g._id.examName}|||${g._id.className || ""}|||${g._id.subject || ""}`,
        examName: g._id.examName,
        className: g._id.className || "",
        subject: g._id.subject || "",
        session: g.session || "",
        questionsCount: g.questionsCount,
        totalMarks: g.totalMarks,
        questionIds: g.questionIds.map(String),
      }));

      let matched = null;
      if (code) {
        const rx = new RegExp(`^${code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
        const existing = await TestAssignment.findOne({ school, testCode: rx }).select("-assignees").lean();
        if (existing) {
          matched = {
            matchSource: "TestAssignment",
            title: existing.title,
            testCode: existing.testCode,
            sourceType: existing.sourceType || "External",
            onlineExamId: existing.onlineExamId ? String(existing.onlineExamId) : "",
            questionBankExam: existing.questionBankExam || "",
            externalLink: existing.externalLink || "",
            className: existing.className || "",
            section: existing.section || "",
            subject: existing.subject || "",
            term: existing.term || "",
            examType: existing.examType || "",
            session: existing.session || "",
            durationMinutes: existing.durationMinutes || 30,
            questionsCount: existing.questionsCount || 0,
            totalMarks: existing.totalMarks || 0,
            passingMarks: existing.passingMarks || 0,
            instructions: existing.instructions || "",
            alreadyExists: true,
            existingId: String(existing._id),
          };
        } else {
          const oe = onlineExams.find((o) => String(o._id) === code || o.title.toLowerCase() === code.toLowerCase());
          const qb = questionBanks.find((q) => q.examName.toLowerCase() === code.toLowerCase());
          if (oe) {
            matched = {
              matchSource: "OnlineExam",
              title: oe.title,
              testCode: genTestCode(oe.examType, oe.title),
              sourceType: "OnlineExam",
              onlineExamId: String(oe._id),
              externalLink: oe.link || "",
              className: oe.className || "",
              section: oe.section || "",
              examType: oe.examType || "",
              session: oe.session || "",
              durationMinutes: oe.duration || 30,
              totalMarks: oe.totalMarks || 0,
            };
          } else if (qb) {
            matched = {
              matchSource: "QuestionBank",
              title: qb.examName,
              testCode: genTestCode(qb.subject, qb.examName),
              sourceType: "QuestionBank",
              questionBankExam: qb.examName,
              questionIds: qb.questionIds,
              className: qb.className || "",
              subject: qb.subject || "",
              session: qb.session || "",
              questionsCount: qb.questionsCount,
              totalMarks: qb.totalMarks,
            };
          }
        }
      }

      res.json({
        success: true,
        data: {
          onlineExams: onlineExams.map((o) => ({ ...o, _id: String(o._id) })),
          questionBanks,
          generatedCode: genTestCode(),
          matched,
        },
      });
    } catch (error) { handleError(res, error, "Unable to load test sources"); }
  },

  // GET /exam/test-assignments
  list: async (req, res) => {
    try {
      const school = schoolId(req);
      const { session, className, section, subject, status, sourceType, search } = req.query || {};
      const filter = { school };
      if (str(session)) filter.session = str(session);
      if (str(className)) filter.className = str(className);
      if (str(section)) filter.section = str(section);
      if (str(subject)) filter.subject = str(subject);
      if (str(status)) filter.status = str(status);
      if (str(sourceType)) filter.sourceType = str(sourceType);
      if (str(search)) {
        const rx = new RegExp(str(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        filter.$or = [{ title: rx }, { testCode: rx }, { subject: rx }, { className: rx }];
      }
      const docs = await TestAssignment.find(filter).select("-assignees").sort({ createdAt: -1 }).limit(500).lean();
      res.json({ success: true, data: docs.map(summaryOf) });
    } catch (error) { handleError(res, error, "Unable to load test assignments"); }
  },

  // GET /exam/test-assignments/:id
  detail: async (req, res) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid assignment id" });
      const doc = await TestAssignment.findOne({ _id: req.params.id, school: schoolId(req) }).lean();
      if (!doc) return res.status(404).json({ success: false, message: "Test assignment not found" });

      let questions = [];
      if (doc.questionIds?.length) {
        questions = await ExamQuestion.find({ _id: { $in: doc.questionIds }, school: schoolId(req) })
          .select("_id questionType question marks difficulty subject")
          .lean();
      }
      const assignees = sortAssignees(doc.assignees || []).map((a) => ({
        _id: String(a._id),
        studentId: a.studentId ? String(a.studentId) : "",
        studentName: a.studentName,
        admissionNo: a.admissionNo || "",
        rollNumber: a.rollNumber || "",
        section: a.section || "",
        mobile: a.mobile || "",
        email: a.email || "",
        accessToken: a.accessToken,
        assignedAt: a.assignedAt,
        status: a.status,
        startedAt: a.startedAt,
        submittedAt: a.submittedAt,
        attempts: a.attempts || 0,
        timeSpentSeconds: a.timeSpentSeconds || 0,
        score: a.score,
        maxScore: a.maxScore || doc.totalMarks || 0,
        percentage: a.percentage,
        passed: a.passed,
        answeredCount: Array.isArray(a.answers) ? a.answers.filter((x) => str(x.answer)).length : 0,
        remark: a.remark || "",
      }));

      res.json({
        success: true,
        data: {
          ...summaryOf(doc),
          questionIds: (doc.questionIds || []).map(String),
          questions,
          assignees,
        },
      });
    } catch (error) { handleError(res, error, "Unable to load test assignment details"); }
  },

  // POST /exam/test-assignments
  create: async (req, res) => {
    try {
      const school = schoolId(req);
      const body = req.body || {};
      const title = str(body.title);
      if (!title) return res.status(400).json({ success: false, message: "Test title is required" });

      const testCode = (str(body.testCode) || genTestCode(body.subject, title)).toUpperCase();
      const dup = await TestAssignment.findOne({ school, testCode }).select("_id").lean();
      if (dup) return res.status(409).json({ success: false, message: `Test code "${testCode}" is already in use` });

      const sourceType = ["QuestionBank", "OnlineExam", "External"].includes(body.sourceType) ? body.sourceType : "External";
      const cls = await resolveClass(school, body);
      const className = cls?.class_text || str(body.className);
      const section = str(body.section);
      const session = await resolveSession(school, body.session);

      if (body.startAt && body.dueAt && new Date(body.dueAt) < new Date(body.startAt)) {
        return res.status(400).json({ success: false, message: "Due date/time must be after start date/time" });
      }

      // Resolve linked questions if QuestionBank
      let questionIds = [];
      let questionsCount = Math.max(0, Number(body.questionsCount) || 0);
      let totalMarks = Math.max(0, Number(body.totalMarks) || 0);

      if (sourceType === "QuestionBank") {
        let qDocs = [];
        if (Array.isArray(body.questionIds) && body.questionIds.length) {
          const validIds = body.questionIds.filter(isObjectId);
          qDocs = await ExamQuestion.find({ school, _id: { $in: validIds } }).select("_id marks").lean();
        } else if (str(body.questionBankExam)) {
          const qFilter = { school, examName: str(body.questionBankExam) };
          if (str(body.subject)) qFilter.subject = str(body.subject);
          qDocs = await ExamQuestion.find(qFilter).select("_id marks").lean();
        }
        questionIds = qDocs.map((q) => q._id);
        if (qDocs.length) {
          questionsCount = qDocs.length;
          if (!totalMarks) totalMarks = qDocs.reduce((s, q) => s + (Number(q.marks) || 1), 0);
        }
      }

      const passingMarks = Math.max(0, Number(body.passingMarks) || 0);
      if (totalMarks > 0 && passingMarks > totalMarks) {
        return res.status(400).json({ success: false, message: "Passing marks cannot exceed total marks" });
      }

      // Resolve initial student assignees
      let studentDocs = [];
      if (Array.isArray(body.studentIds) && body.studentIds.length) {
        const ids = body.studentIds.filter(isObjectId);
        studentDocs = await StudentAdmission.find({ school, _id: { $in: ids }, isDisabled: { $ne: true } })
          .select("_id firstName lastName admissionNo rollNumber section mobileNumber email")
          .limit(MAX_STUDENTS).lean();
      } else if (body.assignAllClass && cls) {
        const sf = { school, class: cls._id, isDisabled: { $ne: true } };
        if (section) sf.section = section;
        studentDocs = await StudentAdmission.find(sf)
          .select("_id firstName lastName admissionNo rollNumber section mobileNumber email")
          .limit(MAX_STUDENTS).lean();
      }

      const assignees = sortAssignees(studentDocs.map((s) => buildAssigneeDoc(s, totalMarks)));
      const status = VALID_STATUSES.includes(body.status) ? body.status : "Active";

      const doc = new TestAssignment({
        school,
        title,
        testCode,
        sourceType,
        onlineExamId: isObjectId(body.onlineExamId) ? body.onlineExamId : null,
        questionBankExam: str(body.questionBankExam),
        questionIds,
        externalLink: str(body.externalLink),
        classId: cls?._id || null,
        className,
        section,
        subject: str(body.subject),
        term: str(body.term),
        examType: str(body.examType),
        session,
        instructions: str(body.instructions),
        date: body.date || body.startAt || new Date(),
        startAt: body.startAt || null,
        dueAt: body.dueAt || null,
        durationMinutes: Math.min(600, Math.max(1, Number(body.durationMinutes) || 30)),
        questionsCount,
        totalMarks,
        passingMarks,
        shuffleQuestions: Boolean(body.shuffleQuestions),
        showResultImmediately: body.showResultImmediately !== false,
        allowMultipleAttempts: Boolean(body.allowMultipleAttempts),
        maxAttempts: Math.min(20, Math.max(1, Number(body.maxAttempts) || 1)),
        assignees,
        status,
        createdBy: req.user?.id || null,
        updatedBy: req.user?.id || null,
      });
      applyStats(doc);
      await doc.save();

      res.status(201).json({
        success: true,
        data: summaryOf(doc.toObject()),
        message: `Test "${title}" assigned to ${assignees.length} student(s) with unique test links`,
      });
    } catch (error) { handleError(res, error, "Unable to create test assignment"); }
  },

  // PUT /exam/test-assignments/:id
  update: async (req, res) => {
    try {
      const school = schoolId(req);
      if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid assignment id" });
      const doc = await TestAssignment.findOne({ _id: req.params.id, school });
      if (!doc) return res.status(404).json({ success: false, message: "Test assignment not found" });

      const body = req.body || {};
      if (str(body.title)) doc.title = str(body.title);
      if (str(body.testCode) && str(body.testCode).toUpperCase() !== doc.testCode) {
        const nextCode = str(body.testCode).toUpperCase();
        const dup = await TestAssignment.findOne({ school, testCode: nextCode, _id: { $ne: doc._id } }).select("_id").lean();
        if (dup) return res.status(409).json({ success: false, message: `Test code "${nextCode}" is already in use` });
        doc.testCode = nextCode;
      }
      if (body.startAt && body.dueAt && new Date(body.dueAt) < new Date(body.startAt)) {
        return res.status(400).json({ success: false, message: "Due date/time must be after start date/time" });
      }
      const cls = await resolveClass(school, body);
      if (cls) { doc.classId = cls._id; doc.className = cls.class_text; }
      else if (body.className !== undefined) doc.className = str(body.className);

      ["section", "subject", "term", "examType", "session", "instructions", "externalLink"].forEach((k) => {
        if (body[k] !== undefined) doc[k] = str(body[k]);
      });
      if (body.date !== undefined) doc.date = body.date || null;
      if (body.startAt !== undefined) doc.startAt = body.startAt || null;
      if (body.dueAt !== undefined) doc.dueAt = body.dueAt || null;
      if (body.durationMinutes !== undefined) doc.durationMinutes = Math.min(600, Math.max(1, Number(body.durationMinutes) || 30));
      if (body.questionsCount !== undefined) doc.questionsCount = Math.max(0, Number(body.questionsCount) || 0);
      if (body.totalMarks !== undefined) doc.totalMarks = Math.max(0, Number(body.totalMarks) || 0);
      if (body.passingMarks !== undefined) doc.passingMarks = Math.max(0, Number(body.passingMarks) || 0);
      if (doc.totalMarks > 0 && doc.passingMarks > doc.totalMarks) {
        return res.status(400).json({ success: false, message: "Passing marks cannot exceed total marks" });
      }
      if (body.shuffleQuestions !== undefined) doc.shuffleQuestions = Boolean(body.shuffleQuestions);
      if (body.showResultImmediately !== undefined) doc.showResultImmediately = Boolean(body.showResultImmediately);
      if (body.allowMultipleAttempts !== undefined) doc.allowMultipleAttempts = Boolean(body.allowMultipleAttempts);
      if (body.maxAttempts !== undefined) doc.maxAttempts = Math.min(20, Math.max(1, Number(body.maxAttempts) || 1));
      if (body.status && VALID_STATUSES.includes(body.status)) doc.status = body.status;
      doc.updatedBy = req.user?.id || null;

      applyStats(doc);
      await doc.save();
      res.json({ success: true, data: summaryOf(doc.toObject()), message: "Test assignment updated" });
    } catch (error) { handleError(res, error, "Unable to update test assignment"); }
  },

  // POST /exam/test-assignments/:id/students
  addStudents: async (req, res) => {
    try {
      const school = schoolId(req);
      if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid assignment id" });
      const doc = await TestAssignment.findOne({ _id: req.params.id, school });
      if (!doc) return res.status(404).json({ success: false, message: "Test assignment not found" });

      const body = req.body || {};
      let studentDocs = [];
      if (Array.isArray(body.studentIds) && body.studentIds.length) {
        const ids = body.studentIds.filter(isObjectId);
        studentDocs = await StudentAdmission.find({ school, _id: { $in: ids }, isDisabled: { $ne: true } })
          .select("_id firstName lastName admissionNo rollNumber section mobileNumber email")
          .limit(MAX_STUDENTS).lean();
      } else {
        const cls = await resolveClass(school, { classId: body.classId || doc.classId, className: body.className || doc.className });
        if (!cls) return res.status(400).json({ success: false, message: "Select a class or specific students to add" });
        const sf = { school, class: cls._id, isDisabled: { $ne: true } };
        const sec = str(body.section !== undefined ? body.section : doc.section);
        if (sec) sf.section = sec;
        studentDocs = await StudentAdmission.find(sf)
          .select("_id firstName lastName admissionNo rollNumber section mobileNumber email")
          .limit(MAX_STUDENTS).lean();
      }

      const existingIds = new Set((doc.assignees || []).map((a) => String(a.studentId || "")));
      let added = 0;
      studentDocs.forEach((s) => {
        if (existingIds.has(String(s._id))) return;
        doc.assignees.push(buildAssigneeDoc(s, doc.totalMarks));
        existingIds.add(String(s._id));
        added += 1;
      });

      applyStats(doc);
      doc.updatedBy = req.user?.id || null;
      await doc.save();
      res.json({
        success: true,
        data: { added, stats: doc.stats },
        message: added ? `Added ${added} student(s) with unique test links` : "All selected students are already assigned",
      });
    } catch (error) { handleError(res, error, "Unable to add students"); }
  },

  // DELETE /exam/test-assignments/:id/students/:assigneeId
  removeStudent: async (req, res) => {
    try {
      const school = schoolId(req);
      if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid assignment id" });
      const doc = await TestAssignment.findOne({ _id: req.params.id, school });
      if (!doc) return res.status(404).json({ success: false, message: "Test assignment not found" });

      const target = String(req.params.assigneeId);
      const before = doc.assignees.length;
      doc.assignees = doc.assignees.filter((a) => String(a._id) !== target && String(a.studentId || "") !== target);
      if (doc.assignees.length === before) return res.status(404).json({ success: false, message: "Student not found in assignment" });

      applyStats(doc);
      doc.updatedBy = req.user?.id || null;
      await doc.save();
      res.json({ success: true, data: { stats: doc.stats }, message: "Student removed from assignment" });
    } catch (error) { handleError(res, error, "Unable to remove student"); }
  },

  // PATCH /exam/test-assignments/:id/students/:assigneeId
  updateStudent: async (req, res) => {
    try {
      const school = schoolId(req);
      if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid assignment id" });
      const doc = await TestAssignment.findOne({ _id: req.params.id, school });
      if (!doc) return res.status(404).json({ success: false, message: "Test assignment not found" });

      const target = String(req.params.assigneeId);
      const assignee = doc.assignees.find((a) => String(a._id) === target || String(a.studentId || "") === target);
      if (!assignee) return res.status(404).json({ success: false, message: "Assigned student not found" });

      const body = req.body || {};
      let message = "Student updated";
      if (body.action === "reset") {
        assignee.status = "Assigned";
        assignee.startedAt = null;
        assignee.submittedAt = null;
        assignee.timeSpentSeconds = 0;
        assignee.score = null;
        assignee.percentage = null;
        assignee.passed = null;
        assignee.answers = [];
        if (body.resetAttempts) assignee.attempts = 0;
        message = `Attempt reset for ${assignee.studentName}`;
      } else if (body.action === "regenerateLink") {
        assignee.accessToken = genToken();
        message = `Generated new unique link for ${assignee.studentName}`;
      } else {
        if (body.status && ASSIGNEE_STATUSES.includes(body.status)) {
          assignee.status = body.status;
          if (body.status === "Completed" && !assignee.submittedAt) assignee.submittedAt = new Date();
        }
        if (body.score !== undefined) {
          if (body.score === "" || body.score === null) {
            assignee.score = null;
            assignee.percentage = null;
            assignee.passed = null;
          } else {
            const sc = Number(body.score);
            const max = Number(body.maxScore ?? doc.totalMarks) || 0;
            if (Number.isNaN(sc) || sc < 0) return res.status(400).json({ success: false, message: "Score must be a positive number" });
            if (max > 0 && sc > max) return res.status(400).json({ success: false, message: `Score (${sc}) cannot exceed total marks (${max})` });
            assignee.score = sc;
            assignee.maxScore = max;
            assignee.percentage = max > 0 ? round1((sc / max) * 100) : null;
            assignee.passed = doc.passingMarks > 0 ? sc >= doc.passingMarks : (assignee.percentage !== null ? assignee.percentage >= 33 : null);
            if (!body.status) {
              assignee.status = "Completed";
              if (!assignee.submittedAt) assignee.submittedAt = new Date();
            }
          }
        }
        if (body.remark !== undefined) assignee.remark = str(body.remark).slice(0, 300);
      }

      applyStats(doc);
      doc.updatedBy = req.user?.id || null;
      await doc.save();
      res.json({ success: true, data: { assignee, stats: doc.stats }, message });
    } catch (error) { handleError(res, error, "Unable to update student record"); }
  },

  // POST /exam/test-assignments/:id/students/bulk-update
  bulkUpdateStudents: async (req, res) => {
    try {
      const school = schoolId(req);
      if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid assignment id" });
      const doc = await TestAssignment.findOne({ _id: req.params.id, school });
      if (!doc) return res.status(404).json({ success: false, message: "Test assignment not found" });

      const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (!rows.length) return res.status(400).json({ success: false, message: "No student updates provided" });

      const byId = new Map(doc.assignees.map((a) => [String(a._id), a]));
      const bySid = new Map(doc.assignees.filter((a) => a.studentId).map((a) => [String(a.studentId), a]));
      const byAdm = new Map(doc.assignees.filter((a) => a.admissionNo).map((a) => [a.admissionNo.toLowerCase(), a]));

      let updated = 0;
      const errors = [];
      const max = Number(doc.totalMarks) || 0;

      rows.forEach((r, idx) => {
        const assignee = byId.get(String(r.assigneeId || r._id || ""))
          || bySid.get(String(r.studentId || ""))
          || (r.admissionNo ? byAdm.get(String(r.admissionNo).trim().toLowerCase()) : null);
        if (!assignee) return;

        if (r.score !== undefined && r.score !== "") {
          if (r.score === null) {
            assignee.score = null;
            assignee.percentage = null;
            assignee.passed = null;
          } else {
            const sc = Number(r.score);
            if (Number.isNaN(sc) || sc < 0 || (max > 0 && sc > max)) {
              errors.push(`Row ${idx + 1} (${assignee.studentName}): invalid score`);
              return;
            }
            assignee.score = sc;
            assignee.maxScore = max;
            assignee.percentage = max > 0 ? round1((sc / max) * 100) : null;
            assignee.passed = doc.passingMarks > 0 ? sc >= doc.passingMarks : (assignee.percentage !== null ? assignee.percentage >= 33 : null);
            if (!r.status) {
              assignee.status = "Completed";
              if (!assignee.submittedAt) assignee.submittedAt = new Date();
            }
          }
        }
        if (r.status && ASSIGNEE_STATUSES.includes(r.status)) {
          assignee.status = r.status;
          if (r.status === "Completed" && !assignee.submittedAt) assignee.submittedAt = new Date();
        }
        if (r.remark !== undefined) assignee.remark = str(r.remark).slice(0, 300);
        updated += 1;
      });

      if (errors.length) return res.status(422).json({ success: false, message: errors.slice(0, 3).join("; "), errors });

      applyStats(doc);
      doc.updatedBy = req.user?.id || null;
      await doc.save();
      res.json({ success: true, data: { updated, stats: doc.stats }, message: `Updated ${updated} student(s)` });
    } catch (error) { handleError(res, error, "Unable to bulk update students"); }
  },

  // POST /exam/test-assignments/:id/sync-marks
  syncMarks: async (req, res) => {
    try {
      const school = schoolId(req);
      if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid assignment id" });
      const doc = await TestAssignment.findOne({ _id: req.params.id, school }).lean();
      if (!doc) return res.status(404).json({ success: false, message: "Test assignment not found" });

      const subject = str(req.body?.subject || doc.subject);
      const examName = str(req.body?.examName || doc.title);
      const term = str(req.body?.term || doc.term);
      const examType = str(req.body?.examType || doc.examType);
      if (!subject) return res.status(400).json({ success: false, message: "Subject is required to sync scores to Exam Marks" });

      const scored = (doc.assignees || []).filter((a) => a.score !== null && a.score !== undefined && !Number.isNaN(Number(a.score)));
      if (!scored.length) return res.status(400).json({ success: false, message: "No graded students to sync" });

      const grading = await ExamGradingSystem.findOne({ school }).sort({ createdAt: -1 }).lean();
      const bands = (grading?.grades || []).slice().sort((a, b) => (b.minPercentage ?? b.minMarks ?? 0) - (a.minPercentage ?? a.minMarks ?? 0));
      const gradeFor = (pct) => {
        const m = bands.find((g) => pct >= (g.minPercentage ?? g.minMarks ?? 0) && pct <= (g.maxPercentage ?? g.maxMarks ?? 100));
        return { grade: m?.grade || "", gradePoint: m?.gradePoint ?? 0 };
      };

      const max = Number(doc.totalMarks) || 100;
      let synced = 0;
      for (const a of scored) {
        const obtained = Number(a.score);
        const pct = max > 0 ? round1((obtained / max) * 100) : 0;
        const g = gradeFor(pct);
        await ExamMarks.findOneAndUpdate(
          { school, examName, subject, admissionNo: a.admissionNo || "", term },
          {
            $set: {
              studentId: a.studentId || null,
              studentName: a.studentName,
              admissionNo: a.admissionNo || "",
              rollNumber: a.rollNumber || "",
              className: doc.className || "",
              section: a.section || doc.section || "",
              session: doc.session || getAcademicSession(),
              examType,
              term,
              maxMarks: max,
              obtainedMarks: obtained,
              percentage: pct,
              grade: g.grade,
              gradePoint: g.gradePoint,
              remark: a.remark || "",
            },
          },
          { upsert: true, new: true },
        );
        synced += 1;
      }

      res.json({ success: true, data: { synced }, message: `Synced ${synced} student score(s) to Exam Marks (${examName} — ${subject})` });
    } catch (error) { handleError(res, error, "Unable to sync scores to Exam Marks"); }
  },

  // PATCH /exam/test-assignments/:id/status
  toggleStatus: async (req, res) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid assignment id" });
      const status = str(req.body?.status);
      if (!VALID_STATUSES.includes(status)) return res.status(400).json({ success: false, message: "Invalid status" });
      const doc = await TestAssignment.findOneAndUpdate(
        { _id: req.params.id, school: schoolId(req) },
        { $set: { status, updatedBy: req.user?.id || null } },
        { new: true },
      ).select("-assignees").lean();
      if (!doc) return res.status(404).json({ success: false, message: "Test assignment not found" });
      res.json({ success: true, data: summaryOf(doc), message: `Test status set to ${status}` });
    } catch (error) { handleError(res, error, "Unable to update status"); }
  },

  // POST /exam/test-assignments/:id/duplicate
  duplicate: async (req, res) => {
    try {
      const school = schoolId(req);
      if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid assignment id" });
      const src = await TestAssignment.findOne({ _id: req.params.id, school }).lean();
      if (!src) return res.status(404).json({ success: false, message: "Test assignment not found" });

      const body = req.body || {};
      const cls = await resolveClass(school, { classId: body.classId || src.classId, className: body.className || src.className });
      const className = cls?.class_text || str(body.className) || src.className;
      const section = body.section !== undefined ? str(body.section) : src.section;
      const newCode = genTestCode(src.subject, src.title);

      let assignees = [];
      if (body.assignAllClass && cls) {
        const sf = { school, class: cls._id, isDisabled: { $ne: true } };
        if (section) sf.section = section;
        const students = await StudentAdmission.find(sf)
          .select("_id firstName lastName admissionNo rollNumber section mobileNumber email")
          .limit(MAX_STUDENTS).lean();
        assignees = sortAssignees(students.map((s) => buildAssigneeDoc(s, src.totalMarks)));
      }

      const copy = new TestAssignment({
        school,
        title: str(body.title) || `${src.title} (Copy)`,
        testCode: newCode,
        sourceType: src.sourceType,
        onlineExamId: src.onlineExamId,
        questionBankExam: src.questionBankExam,
        questionIds: src.questionIds || [],
        externalLink: src.externalLink,
        classId: cls?._id || null,
        className,
        section,
        subject: src.subject,
        term: src.term,
        examType: src.examType,
        session: str(body.session) || src.session,
        instructions: src.instructions,
        date: new Date(),
        startAt: body.startAt || null,
        dueAt: body.dueAt || null,
        durationMinutes: src.durationMinutes,
        questionsCount: src.questionsCount,
        totalMarks: src.totalMarks,
        passingMarks: src.passingMarks,
        shuffleQuestions: src.shuffleQuestions,
        showResultImmediately: src.showResultImmediately,
        allowMultipleAttempts: src.allowMultipleAttempts,
        maxAttempts: src.maxAttempts,
        assignees,
        status: assignees.length ? "Active" : "Draft",
        createdBy: req.user?.id || null,
        updatedBy: req.user?.id || null,
      });
      applyStats(copy);
      await copy.save();
      res.status(201).json({ success: true, data: summaryOf(copy.toObject()), message: `Duplicated as "${copy.title}" (${newCode})` });
    } catch (error) { handleError(res, error, "Unable to duplicate assignment"); }
  },

  // DELETE /exam/test-assignments/:id
  remove: async (req, res) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid assignment id" });
      const doc = await TestAssignment.findOneAndDelete({ _id: req.params.id, school: schoolId(req) });
      if (!doc) return res.status(404).json({ success: false, message: "Test assignment not found" });
      res.json({ success: true, data: doc._id, message: "Test assignment deleted" });
    } catch (error) { handleError(res, error, "Unable to delete test assignment"); }
  },

  /* ═══════════════════════ Public Student Test Runner ═══════════════════════ */

  // GET /exam/public/test/:token
  publicGet: async (req, res) => {
    try {
      const token = str(req.params.token);
      if (!token) return res.status(400).json({ success: false, message: "Invalid test link" });

      const doc = await TestAssignment.findOne({ "assignees.accessToken": token }).lean();
      if (!doc) return res.status(404).json({ success: false, message: "Test link is invalid or has been revoked" });

      const assignee = (doc.assignees || []).find((a) => a.accessToken === token);
      if (!assignee) return res.status(404).json({ success: false, message: "Student link not found" });

      const [schoolDoc, rawQuestions] = await Promise.all([
        School.findById(doc.school).select("school_name school_image").lean(),
        doc.questionIds?.length
          ? ExamQuestion.find({ _id: { $in: doc.questionIds } }).select("_id questionType question options marks image fileUrl").lean()
          : Promise.resolve([]),
      ]);

      const win = isWithinWindow(doc);
      const maxAttempts = doc.allowMultipleAttempts ? (doc.maxAttempts || 1) : 1;
      const canAttempt = win.ok && (assignee.status !== "Completed" || (assignee.attempts || 0) < maxAttempts);

      // Never leak isCorrect / correctAnswer to the student before submission
      let questions = rawQuestions.map((q) => ({
        _id: String(q._id),
        questionType: q.questionType || "MCQ",
        question: q.question,
        options: (q.options || []).map((o) => ({ text: o.text })),
        marks: Number(q.marks) || 1,
        image: q.image || "",
        fileUrl: q.fileUrl || "",
      }));
      if (doc.shuffleQuestions && assignee.status !== "Completed") {
        // deterministic shuffle per student token so refreshing preserves order
        const seed = parseInt(token.slice(0, 8), 16) || 1;
        questions = questions
          .map((q, i) => ({ q, k: ((seed * (i + 1) * 2654435761) >>> 0) % 10000 }))
          .sort((a, b) => a.k - b.k)
          .map((x) => x.q);
      }

      res.json({
        success: true,
        data: {
          school: { name: schoolDoc?.school_name || "", logo: schoolDoc?.school_image || "" },
          assignment: {
            title: doc.title,
            testCode: doc.testCode,
            sourceType: doc.sourceType,
            externalLink: doc.externalLink || "",
            className: doc.className,
            section: doc.section,
            subject: doc.subject,
            instructions: doc.instructions,
            startAt: doc.startAt,
            dueAt: doc.dueAt,
            durationMinutes: doc.durationMinutes || 30,
            questionsCount: questions.length || doc.questionsCount || 0,
            totalMarks: doc.totalMarks || 0,
            passingMarks: doc.passingMarks || 0,
            showResultImmediately: doc.showResultImmediately !== false,
            maxAttempts,
            status: doc.status,
          },
          student: {
            studentName: assignee.studentName,
            admissionNo: assignee.admissionNo,
            rollNumber: assignee.rollNumber,
            section: assignee.section,
            status: assignee.status,
            startedAt: assignee.startedAt,
            submittedAt: assignee.submittedAt,
            attempts: assignee.attempts || 0,
            timeSpentSeconds: assignee.timeSpentSeconds || 0,
            score: doc.showResultImmediately !== false ? assignee.score : null,
            maxScore: assignee.maxScore || doc.totalMarks || 0,
            percentage: doc.showResultImmediately !== false ? assignee.percentage : null,
            passed: doc.showResultImmediately !== false ? assignee.passed : null,
          },
          window: win,
          canAttempt,
          questions,
        },
      });
    } catch (error) { handleError(res, error, "Unable to load test"); }
  },

  // POST /exam/public/test/:token/start
  publicStart: async (req, res) => {
    try {
      const token = str(req.params.token);
      const doc = await TestAssignment.findOne({ "assignees.accessToken": token });
      if (!doc) return res.status(404).json({ success: false, message: "Test link is invalid or revoked" });
      const assignee = doc.assignees.find((a) => a.accessToken === token);
      if (!assignee) return res.status(404).json({ success: false, message: "Student link not found" });

      const win = isWithinWindow(doc);
      if (!win.ok) return res.status(403).json({ success: false, message: win.message });

      const maxAttempts = doc.allowMultipleAttempts ? (doc.maxAttempts || 1) : 1;
      if (assignee.status === "Completed" && (assignee.attempts || 0) >= maxAttempts) {
        return res.status(403).json({ success: false, message: "You have already completed all allowed attempts" });
      }

      if (assignee.status !== "In Progress") {
        assignee.status = "In Progress";
        assignee.startedAt = new Date();
      }
      applyStats(doc);
      await doc.save();
      res.json({ success: true, data: { startedAt: assignee.startedAt, status: assignee.status } });
    } catch (error) { handleError(res, error, "Unable to start test"); }
  },

  // POST /exam/public/test/:token/submit
  publicSubmit: async (req, res) => {
    try {
      const token = str(req.params.token);
      const doc = await TestAssignment.findOne({ "assignees.accessToken": token });
      if (!doc) return res.status(404).json({ success: false, message: "Test link is invalid or revoked" });
      const assignee = doc.assignees.find((a) => a.accessToken === token);
      if (!assignee) return res.status(404).json({ success: false, message: "Student link not found" });

      const maxAttempts = doc.allowMultipleAttempts ? (doc.maxAttempts || 1) : 1;
      if (assignee.status === "Completed" && (assignee.attempts || 0) >= maxAttempts) {
        return res.status(403).json({ success: false, message: "You have already submitted this test" });
      }

      const incoming = Array.isArray(req.body?.answers) ? req.body.answers : [];
      const ansMap = new Map(incoming.map((a) => [String(a.questionId), str(a.answer)]));
      const elapsed = Math.max(0, Math.round(Number(req.body?.timeSpentSeconds) || (assignee.startedAt ? (Date.now() - new Date(assignee.startedAt).getTime()) / 1000 : 0)));

      let score = null;
      let maxScore = Number(doc.totalMarks) || 0;
      const gradedAnswers = [];

      if (doc.questionIds?.length) {
        const questions = await ExamQuestion.find({ _id: { $in: doc.questionIds } }).lean();
        let totalAwarded = 0;
        let qTotalMarks = 0;
        let hasAutoGraded = false;

        questions.forEach((q) => {
          const marks = Number(q.marks) || 1;
          qTotalMarks += marks;
          const studentAns = ansMap.get(String(q._id)) || "";
          const qType = q.questionType || "MCQ";

          let isCorrect = null;
          let marksAwarded = 0;
          if (qType === "MCQ" || qType === "TrueFalse" || qType === "FillBlank") {
            hasAutoGraded = true;
            const correctOpt = (q.options || []).find((o) => o.isCorrect)?.text;
            const expected = str(correctOpt || q.correctAnswer).toLowerCase();
            if (expected && studentAns) {
              isCorrect = studentAns.toLowerCase() === expected;
              marksAwarded = isCorrect ? marks : 0;
            } else {
              isCorrect = false;
            }
            totalAwarded += marksAwarded;
          }
          gradedAnswers.push({ questionId: q._id, answer: studentAns, isCorrect, marksAwarded });
        });

        if (!maxScore) maxScore = qTotalMarks;
        if (hasAutoGraded) score = totalAwarded;
      }

      assignee.answers = gradedAnswers;
      assignee.status = "Completed";
      assignee.submittedAt = new Date();
      assignee.attempts = (assignee.attempts || 0) + 1;
      assignee.timeSpentSeconds = elapsed;
      assignee.maxScore = maxScore;

      if (score !== null) {
        assignee.score = score;
        assignee.percentage = maxScore > 0 ? round1((score / maxScore) * 100) : 0;
        assignee.passed = doc.passingMarks > 0 ? score >= doc.passingMarks : assignee.percentage >= 33;
      }

      applyStats(doc);
      await doc.save();

      res.json({
        success: true,
        data: {
          status: assignee.status,
          submittedAt: assignee.submittedAt,
          timeSpentSeconds: assignee.timeSpentSeconds,
          showResultImmediately: doc.showResultImmediately !== false,
          score: doc.showResultImmediately !== false ? assignee.score : null,
          maxScore,
          percentage: doc.showResultImmediately !== false ? assignee.percentage : null,
          passed: doc.showResultImmediately !== false ? assignee.passed : null,
        },
        message: "Test submitted successfully",
      });
    } catch (error) { handleError(res, error, "Unable to submit test"); }
  },

  // GET /exam/my-tests — dynamic student/parent assigned tests & online assessments
  myTests: async (req, res) => {
    try {
      const school = schoolId(req);
      if (!school) {
        return res.status(401).json({ success: false, message: "School context missing" });
      }
      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
      const isParent = roleUpper === "PARENT";

      const candidateIds = new Set();
      [
        req.user?.studentId,
        req.user?.id,
        req.user?._id,
        ...(Array.isArray(req.rbac?.scope?.studentIds) ? req.rbac.scope.studentIds : []),
      ].forEach((val) => {
        if (isObjectId(val)) candidateIds.add(String(val));
      });
      const oidList = [...candidateIds].map((id) => new mongoose.Types.ObjectId(id));
      const userAdmissionNo = str(req.user?.admissionNo);
      const userEmail = str(req.user?.email).toLowerCase();
      const escapedEmail = userEmail ? userEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "";

      const admissionOr = [];
      if (isParent && isObjectId(req.user?.id)) admissionOr.push({ parentUser: req.user.id });
      if (!isParent && isObjectId(req.user?.id)) admissionOr.push({ studentUser: req.user.id });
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
          const esc = str(studentDoc.email).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          fallbackOr.push({ email: new RegExp(`^${esc}$`, "i") });
        }
        if (studentDoc.roll_number) {
          fallbackOr.push({ rollNumber: str(studentDoc.roll_number) });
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
      if (admissionDoc?.studentUser && isObjectId(admissionDoc.studentUser)) {
        idStrings.add(String(admissionDoc.studentUser));
      }
      if (!isParent && isObjectId(req.user?.id)) idStrings.add(String(req.user.id));

      const studentObjectIds = [...idStrings]
        .filter((id) => isObjectId(id))
        .map((id) => new mongoose.Types.ObjectId(id));
      const admissionNos = Array.from(new Set([
        str(admissionDoc?.admissionNo),
        userAdmissionNo,
      ].filter(Boolean)));
      const studentName = admissionDoc
        ? [admissionDoc.firstName, admissionDoc.lastName].filter(Boolean).join(" ").trim()
        : str(studentDoc?.name || req.user?.name || req.user?.owner_name || "Student");
      const classId = admissionDoc?.class?._id || admissionDoc?.class || studentDoc?.student_class?._id || studentDoc?.student_class || null;
      const className = str(admissionDoc?.class?.class_text || studentDoc?.student_class?.class_text);
      const section = str(admissionDoc?.section);
      const rollNumber = str(admissionDoc?.rollNumber || studentDoc?.roll_number);

      const assigneeMatches = (assignee) => {
        if (!assignee) return false;
        if (assignee.studentId && idStrings.has(String(assignee.studentId))) return true;
        const aAdm = str(assignee.admissionNo).toLowerCase();
        if (aAdm && admissionNos.some((no) => no.toLowerCase() === aAdm)) return true;
        if (studentName && str(assignee.studentName).toLowerCase() === studentName.toLowerCase()) {
          if (!assignee.rollNumber || !rollNumber || str(assignee.rollNumber) === rollNumber) return true;
        }
        return false;
      };

      const queryOr = [];
      if (studentObjectIds.length > 0) queryOr.push({ "assignees.studentId": { $in: studentObjectIds } });
      if (admissionNos.length > 0) queryOr.push({ "assignees.admissionNo": { $in: admissionNos } });
      if (queryOr.length === 0 && studentName) {
        queryOr.push({
          "assignees.studentName": new RegExp(`^${studentName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
        });
      }

      const [rawAssignments, rawOnlineExams] = await Promise.all([
        queryOr.length > 0
          ? TestAssignment.find({
              school,
              status: { $nin: ["Draft", "Inactive"] },
              $or: queryOr,
            })
              .sort({ dueAt: 1, date: -1, createdAt: -1 })
              .lean()
          : Promise.resolve([]),
        OnlineExam.find({
          school,
          status: { $ne: "Inactive" },
        })
          .sort({ date: -1, createdAt: -1 })
          .limit(100)
          .lean(),
      ]);

      const now = Date.now();
      const linkedOnlineIds = new Set();

      const tests = rawAssignments
        .map((doc) => {
          const mine = (doc.assignees || []).find(assigneeMatches);
          if (!mine) return null;
          if (doc.onlineExamId) linkedOnlineIds.add(String(doc.onlineExamId));

          const startMs = doc.startAt ? new Date(doc.startAt).getTime() : null;
          const dueMs = doc.dueAt ? new Date(doc.dueAt).getTime() : null;
          const notStartedYet = Boolean(startMs && now < startMs);
          const pastDue = Boolean(dueMs && now > dueMs);
          const closed = ["Closed", "Completed", "Inactive", "Draft"].includes(doc.status);
          const maxAttempts = doc.allowMultipleAttempts ? (doc.maxAttempts || 1) : 1;
          const attemptsUsed = Number(mine.attempts || 0);

          let tabStatus = "Pending";
          if (mine.status === "Completed") tabStatus = "Completed";
          else if (mine.status === "In Progress") tabStatus = "In Progress";
          else tabStatus = "Pending";

          const isExpired = tabStatus !== "Completed" && (mine.status === "Expired" || pastDue || closed);
          const canAttempt =
            !isParent &&
            !notStartedYet &&
            !isExpired &&
            mine.status !== "Absent" &&
            (tabStatus !== "Completed" || attemptsUsed < maxAttempts) &&
            (doc.sourceType === "External" ? Boolean(doc.externalLink) : Boolean(mine.accessToken));

          const showRes = doc.showResultImmediately !== false;
          const maxScore = Number(mine.maxScore || doc.totalMarks || 0);

          return {
            id: String(doc._id),
            title: str(doc.title),
            testCode: str(doc.testCode),
            sourceType: doc.sourceType || "External",
            subject: str(doc.subject),
            term: str(doc.term),
            examType: str(doc.examType),
            session: str(doc.session),
            className: str(doc.className || className),
            section: str(doc.section || section),
            instructions: str(doc.instructions),
            date: doc.date || null,
            startAt: doc.startAt || null,
            dueAt: doc.dueAt || null,
            durationMinutes: Number(doc.durationMinutes) || 30,
            questionsCount: Number(doc.questionsCount) || (doc.questionIds?.length || 0),
            totalMarks: Number(doc.totalMarks) || maxScore,
            passingMarks: Number(doc.passingMarks) || 0,
            testStatus: doc.status || "Active",
            assigneeStatus: mine.status || "Assigned",
            tabStatus,
            isExpired,
            notStartedYet,
            canAttempt,
            accessToken: mine.accessToken || "",
            takeTestPath: mine.accessToken ? `/take-test/${mine.accessToken}` : "",
            externalLink: str(doc.externalLink),
            attempts: attemptsUsed,
            maxAttempts,
            startedAt: mine.startedAt || null,
            submittedAt: mine.submittedAt || null,
            timeSpentSeconds: Number(mine.timeSpentSeconds || 0),
            showResultImmediately: showRes,
            score: showRes && mine.score !== null && mine.score !== undefined ? Number(mine.score) : null,
            maxScore,
            percentage: showRes && mine.percentage !== null && mine.percentage !== undefined ? Number(mine.percentage) : null,
            passed: showRes && typeof mine.passed === "boolean" ? mine.passed : null,
            remark: str(mine.remark),
          };
        })
        .filter(Boolean);

      const matchesStudentClass = (exam) => {
        const examCls = str(exam.className).toLowerCase();
        const examSec = str(exam.section).toLowerCase();
        const clsOk = !examCls || !className || examCls === className.toLowerCase() || (classId && examCls === String(classId).toLowerCase());
        const secOk = !examSec || !section || examSec === section.toLowerCase();
        return clsOk && secOk;
      };

      const onlineExams = rawOnlineExams
        .filter((ex) => !linkedOnlineIds.has(String(ex._id)) && matchesStudentClass(ex))
        .map((ex) => ({
          id: String(ex._id),
          title: str(ex.title),
          examType: str(ex.examType),
          subject: str(ex.subject),
          className: str(ex.className),
          section: str(ex.section),
          session: str(ex.session),
          date: ex.date || null,
          duration: Number(ex.duration) || 0,
          totalMarks: Number(ex.totalMarks) || 0,
          link: str(ex.link),
          fileUrl: str(ex.fileUrl || ex.image),
        }));

      const completedTests = tests.filter((t) => t.tabStatus === "Completed");
      const scoredTests = completedTests.filter((t) => t.percentage !== null && t.percentage !== undefined);
      const avgPercentage = scoredTests.length > 0
        ? round1(scoredTests.reduce((sum, t) => sum + Number(t.percentage || 0), 0) / scoredTests.length)
        : 0;
      const passedCount = scoredTests.filter((t) => t.passed === true).length;

      return res.json({
        success: true,
        data: {
          student: {
            id: String(admissionDoc?._id || studentDoc?._id || ""),
            name: studentName,
            admissionNo: str(admissionDoc?.admissionNo),
            rollNumber,
            className,
            section,
            photo: admissionDoc?.photo || admissionDoc?.studentImage || studentDoc?.student_image || "",
          },
          summary: {
            all: tests.length,
            pending: tests.filter((t) => t.tabStatus === "Pending").length,
            inProgress: tests.filter((t) => t.tabStatus === "In Progress").length,
            completed: completedTests.length,
            onlineAssessments: onlineExams.length,
            avgPercentage,
            passedCount,
          },
          tests,
          onlineExams,
        },
      });
    } catch (error) {
      return handleError(res, error, "Unable to load your tests");
    }
  },
};
