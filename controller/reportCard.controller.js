const mongoose = require("mongoose");
const {
  ReportCardConfig, ExamMarks, MarksMultiSubject, ExamSystem, ExamGradingSystem,
  CoScholasticMarks, CoScholasticArea, SubjectRemarks, SubjectRemarksAll,
  ExamSchedule, ExamTerm, ExamType, ExamCommonType, BulkAttendanceUpdate,
} = require("../model/exam/exam.models");
const Class = require("../model/class.model");
const Subject = require("../model/subject.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Attendance = require("../model/attendance.model");
const School = require("../model/role/school.model");
const { getAcademicSession } = require("../utils/academicSession");
const { sortByRollAsc } = require("../utils/studentRollSort");

const schoolId = (req) => req.user?.schoolId || req.user?.school;

const handleError = (res, error, fallback) =>
  res.status(500).json({ success: false, message: fallback, error: error.message });

// Default report-card configuration — matches Settings UI & CBSE Progress Report defaults
const DEFAULT_CONFIG = {
  studentFilters: { attendanceTerm: "", showRank: true, searchStudents: true },
  examSettings: {
    exams: true, overall: false, overallGrade: false, examGrade: false,
    termTotal: true, showWeightage: true, showRemarks: true,
    subjectRemarks: true, termTotalGrade: false, maxMarks: true,
  },
  coScholastic: { enabled: false, gradingComment: "", assessment: true, gradeDisplay: true, comment: "" },
  studentInfo: {
    studentName: true, fatherName: true, motherName: true, dob: true,
    admissionNo: true, rollNumber: true, contactNumber: false, profileImage: false,
    className: true, section: true, height: false, heightUnit: "cm", weight: false,
    signature: false, boardLogo: false, showAttendance: false, classTeacherSignature: true,
  },
  otherSettings: {
    signature: false, boardLogo: false, showAttendance: false, classTeacherSignature: true,
    showPromotedClass: false, showDate: false, registrationDescription: false,
    affiliationNumber: true, principalSignature: true, parentSignature: true,
  },
  conversion: { enabled: false, mode: "linear", slope: 1, intercept: 0, cap: 100, rules: [] },
  weightage: [],
  formats: { cbse: true, progress: true, standard: true, converted: true, weightage: true, kg: true, general: true },
  design: {
    headerColor: "#1a4a7c", textColor: "#ffffff", tableHeaderColor: "#1a4a7c",
    subtextColor: "#e0e0e0", accentColor: "#14b895", schoolName: "", address: "", phone: "", email: "",
    logo: "", boardLogo: "",
  },
  remarks: "",
};

const deepMerge = (base, over = {}) => {
  const out = { ...base };
  Object.keys(over || {}).forEach((k) => {
    if (over[k] && typeof over[k] === "object" && !Array.isArray(over[k]) && base[k] && typeof base[k] === "object" && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], over[k]);
    } else {
      out[k] = over[k];
    }
  });
  return out;
};

const scopeOf = (q = {}) => ({
  scopeClass: String(q.className || q.scopeClass || "").trim(),
  scopeSection: String(q.section || q.scopeSection || "").trim(),
  scopeSession: String(q.session || q.scopeSession || "").trim(),
});

// scopeClass may arrive as a Class _id (settings page select) or class_text — normalise to class_text
const resolveScopeClass = async (school, scopeClass) => {
  const raw = String(scopeClass || "").trim();
  if (!raw) return "";
  if (mongoose.Types.ObjectId.isValid(raw)) {
    const cls = await Class.findOne({ _id: raw, school }).select("class_text").lean();
    if (cls?.class_text) return cls.class_text;
  }
  return raw;
};

const CONFIG_KEYS = ["studentFilters", "examSettings", "coScholastic", "studentInfo", "otherSettings", "conversion", "weightage", "formats", "design", "remarks"];

const pickConfig = (doc) => {
  const out = {};
  CONFIG_KEYS.forEach((k) => { if (doc?.[k] !== undefined) out[k] = doc[k]; });
  return out;
};

const loadConfig = async (school, scope) => {
  // try progressively broader scopes: exact → class-only → global default
  const candidates = [
    scope,
    { scopeClass: scope.scopeClass, scopeSection: "", scopeSession: "" },
    { scopeClass: "", scopeSection: "", scopeSession: "" },
  ];
  for (const cand of candidates) {
    const doc = await ReportCardConfig.findOne({ school, ...cand }).lean();
    if (doc) return deepMerge(DEFAULT_CONFIG, pickConfig(doc));
  }
  return DEFAULT_CONFIG;
};

// normalise grading bands to { grade, minPct, maxPct, gradePoint, remark, description }
const normalizeBands = (grading) =>
  (grading?.grades || [])
    .map((g) => ({
      grade: g.grade || "",
      minPct: g.minPercentage ?? g.minMarks ?? 0,
      maxPct: g.maxPercentage ?? g.maxMarks ?? 100,
      gradePoint: g.gradePoint ?? 0,
      remark: g.remark || g.description || "",
      description: g.description || g.remark || "",
    }))
    .sort((a, b) => b.minPct - a.minPct);

const FALLBACK_GRADES = [
  { grade: "A1", minPct: 91, maxPct: 100, gradePoint: 10, remark: "Excellent", description: "Excellent" },
  { grade: "A2", minPct: 81, maxPct: 90, gradePoint: 9, remark: "Best", description: "Best" },
  { grade: "B1", minPct: 71, maxPct: 80, gradePoint: 8, remark: "Very Good", description: "Very Good" },
  { grade: "B2", minPct: 61, maxPct: 70, gradePoint: 7, remark: "Good", description: "Good" },
  { grade: "C1", minPct: 51, maxPct: 60, gradePoint: 6, remark: "Average", description: "Average" },
  { grade: "C2", minPct: 41, maxPct: 50, gradePoint: 5, remark: "Needs Improvement", description: "Needs Improvement" },
  { grade: "D", minPct: 33, maxPct: 40, gradePoint: 4, remark: "Dull", description: "Dull" },
];

const gradeForPct = (bands, pct) =>
  bands.find((b) => pct >= b.minPct && pct <= b.maxPct) || null;

const studentKeys = (m) => {
  const keys = [];
  if (m.studentId) keys.push(`id:${m.studentId}`);
  const adm = String(m.admissionNo || "").trim();
  if (adm) {
    keys.push(`adm:${adm}`);
    keys.push(`adm:${adm.toLowerCase()}`);
  }
  const name = String(m.studentName || "").trim().toLowerCase();
  if (name) keys.push(`name:${name}`);
  if (!keys.length) keys.push(`adm:${name}`);
  return [...new Set(keys)];
};
const examKeyOf = (m) => `${m.examName || ""}||${m.term || ""}||${m.examType || ""}`;

module.exports = {
  // GET /exam/report-card-config?className&section&session
  getConfig: async (req, res) => {
    try {
      const school = schoolId(req);
      const scope = scopeOf(req.query);
      scope.scopeClass = await resolveScopeClass(school, scope.scopeClass);
      const config = await loadConfig(school, scope);
      res.json({ success: true, data: config });
    } catch (error) { handleError(res, error, "Unable to load report card settings"); }
  },

  // PUT /exam/report-card-config  { scopeClass/scopeSection/scopeSession or className/section/session, ...config fields }
  saveConfig: async (req, res) => {
    try {
      const school = schoolId(req);
      const scope = scopeOf(req.body || {});
      scope.scopeClass = await resolveScopeClass(school, scope.scopeClass);
      const fields = {};
      CONFIG_KEYS.forEach((k) => { if (req.body?.[k] !== undefined) fields[k] = req.body[k]; });
      const doc = await ReportCardConfig.findOneAndUpdate(
        { school, ...scope },
        { $set: { ...fields, updatedBy: req.user?.id } },
        { new: true, upsert: true, setDefaultsOnInsert: true },
      );
      res.json({ success: true, data: deepMerge(DEFAULT_CONFIG, pickConfig(doc.toObject ? doc.toObject() : doc)), message: "Report card settings saved" });
    } catch (error) { handleError(res, error, "Unable to save report card settings"); }
  },

  // GET /exam/report-card-data?classId|className&section&session&attendanceTerm
  // Full payload for the report generator: students + subjects + per-exam marks + co-scholastic + remarks + grading + config + branding
  data: async (req, res) => {
    try {
      const school = schoolId(req);
      const { classId, className: qClassName, section = "", session = "", term = "", examType = "", attendanceTerm = "" } = req.query || {};

      // Resolve school's configured session (MasterConfiguration) before falling back to calendar session
      const sessionDocs = await MasterConfiguration.find({ school, module: "session", active: { $ne: false } })
        .sort({ createdAt: -1 })
        .select("name data")
        .lean();
      const configuredSessions = sessionDocs
        .map((d) => d.name || d.data?.sessionName || d.data?.name)
        .filter(Boolean);
      const currentSessionDoc = sessionDocs.find((d) => d.data?.isCurrentSession) || sessionDocs[0];
      const schoolCurrentSession = currentSessionDoc?.name || currentSessionDoc?.data?.sessionName || currentSessionDoc?.data?.name || getAcademicSession();
      const effectiveSession = session || schoolCurrentSession;

      // resolve class (include assigned subjects as fallback when ExamSystem is not yet configured)
      let cls = null;
      if (classId && mongoose.Types.ObjectId.isValid(classId)) {
        cls = await Class.findOne({ _id: classId, school })
          .select("_id class_text class_num asignSubTeach")
          .populate("asignSubTeach.subject", "subject_name name")
          .lean();
      }
      let className = cls?.class_text || qClassName || "";
      if (!className) return res.status(400).json({ success: false, message: "classId or className is required" });
      if (!cls) {
        cls = await Class.findOne({ school, class_text: className })
          .select("_id class_text class_num asignSubTeach")
          .populate("asignSubTeach.subject", "subject_name name")
          .lean();
        if (cls?.class_text) className = cls.class_text;
      }

      const studentFilter = { school };
      if (cls) studentFilter.class = cls._id;
      else studentFilter.className = className;
      if (section) studentFilter.section = section;

      const students = sortByRollAsc(
        await StudentAdmission.find(studentFilter)
          .select("firstName lastName admissionNo rollNumber class section photo aadharNumber mobileNumber alternateMobileNumber email fatherName motherName guardianName dateOfBirth admissionDate gender category religion caste bloodGroup height weight house address city state pincode transportEnabled pickupPoint transportFeesMonth hostelEnabled roomNumber feesDetails studentUser parentUser status isDisabled disableReason")
          .populate("class", "class_text class_num")
          .populate("studentUser", "email name student_image")
          .populate("parentUser", "email name")
          .limit(2000)
          .lean()
      );
      if (!students.length) {
        const emptyScope = scopeOf(req.query);
        emptyScope.scopeClass = await resolveScopeClass(school, emptyScope.scopeClass || className);
        return res.json({ success: true, data: { students: [], subjects: [], exams: [], marksByStudent: {}, coScholasticByStudent: {}, remarksByStudent: {}, coScholasticAreas: [], grading: null, config: await loadConfig(school, emptyScope), school: {}, className, section, session: effectiveSession, message: "No students found" } });
      }

      const studentIds = students.map((s) => s._id);
      const admissionNos = students.map((s) => s.admissionNo).filter(Boolean);
      const userIds = students.map((s) => s.studentUser?._id || s.studentUser).filter(Boolean);

      // ── exam systems + subject master (loaded before marks so ObjectId subjects & empty terms resolve cleanly) ──
      const [systems, allSchoolSubjects] = await Promise.all([
        ExamSystem.find({
          school, status: "Active",
          $or: [{ className }, { "classAssignments.className": className }],
        }).lean(),
        Subject.find({ school }).select("subject_name name").lean(),
      ]);
      const sysForClass = systems.find((s) =>
        (s.classAssignments || []).some((a) => a.className === className && a.enabled !== false && (!section || !a.section || a.section === section)),
      ) || systems[0] || null;
      const subjectIdToName = Object.fromEntries(
        allSchoolSubjects.map((s) => [String(s._id), String(s.subject_name || s.name || "").trim()]).filter(([, n]) => n),
      );
      const inferredTermByType = {};
      (sysForClass?.examTypeAssignments || []).forEach((a) => {
        if (a.enabled !== false && a.examType && a.term) {
          const k = String(a.examType).trim().toLowerCase();
          if (!inferredTermByType[k]) inferredTermByType[k] = a.term;
        }
      });

      // ── marks (ExamMarks + MarksMultiSubject fallback; handle session mismatches cleanly) ──
      const classKeys = [...new Set([className, cls?._id ? String(cls._id) : ""].filter(Boolean))];
      const andClauses = [{
        $or: [
          { studentId: { $in: studentIds } },
          ...(admissionNos.length ? [{ admissionNo: { $in: admissionNos } }] : []),
          { className: { $in: classKeys }, studentId: null, admissionNo: "" },
        ],
      }];
      if (section) {
        andClauses.push({ $or: [{ section }, { section: "" }, { section: { $exists: false } }] });
      }
      // Only strictly isolate by session when the school explicitly has multiple configured sessions and the caller picked one
      if (session && configuredSessions.length > 1) {
        andClauses.push({ $or: [{ session }, { session: "" }, { session: { $exists: false } }] });
      }
      const markFilter = { school, $and: andClauses };
      const rawMarks = await ExamMarks.find(markFilter).limit(100000).lean();

      // Prioritize rows matching effectiveSession when the same student+exam+subject has duplicates across sessions
      const marks = rawMarks.slice().sort((a, b) => {
        const aMatch = a.session === effectiveSession ? 1 : 0;
        const bMatch = b.session === effectiveSession ? 1 : 0;
        return aMatch - bMatch;
      });

      const examsMap = new Map();
      const marksByStudent = {};
      const subjectMax = {};
      const ingestMark = (m) => {
        const resolvedTerm = m.term || inferredTermByType[String(m.examType || "").trim().toLowerCase()] || "";
        const normExam = { ...m, term: resolvedTerm };
        const eKey = examKeyOf(normExam);
        if (!examsMap.has(eKey)) {
          examsMap.set(eKey, { key: eKey, examName: m.examName || "", term: resolvedTerm, examType: m.examType || "" });
        }
        const keys = studentKeys(m);
        let bucket = null;
        for (const sKey of keys) {
          if (marksByStudent[sKey]?.[eKey]) { bucket = marksByStudent[sKey][eKey]; break; }
        }
        if (!bucket) bucket = { subjects: {}, totalObtained: 0, totalMax: 0, exams: 1 };
        keys.forEach((sKey) => {
          if (!marksByStudent[sKey]) marksByStudent[sKey] = {};
          marksByStudent[sKey][eKey] = bucket;
        });
        const max = Number(m.maxMarks) || 100;
        const obtained = Number(m.obtainedMarks);
        const safeObtained = Number.isFinite(obtained) ? obtained : 0;
        const pct = max > 0 ? Math.round((safeObtained / max) * 10000) / 100 : 0;
        const rawSub = String(m.subject || "").trim();
        const subjectName = subjectIdToName[rawSub] || rawSub;
        if (!subjectName) return;
        const normSubKey = subjectName.toLowerCase();
        const existingKey = Object.keys(bucket.subjects).find((k) => k.trim().toLowerCase() === normSubKey);
        if (existingKey) {
          const prev = bucket.subjects[existingKey];
          bucket.totalObtained -= prev.obtained || 0;
          bucket.totalMax -= prev.max || 0;
          if (existingKey !== subjectName) delete bucket.subjects[existingKey];
        }
        bucket.subjects[subjectName] = {
          obtained: safeObtained, max, percentage: pct,
          grade: m.grade || "", gradePoint: m.gradePoint || 0, remark: m.remark || "",
        };
        bucket.totalObtained += safeObtained;
        bucket.totalMax += max;
        subjectMax[subjectName] = Math.max(subjectMax[subjectName] || 0, max);
      };

      // Load legacy MarksMultiSubject entries first as fallback so ExamMarks always wins
      const mmsFilter = {
        school,
        className: { $in: classKeys },
        ...(section ? { $or: [{ section }, { section: "" }, { section: { $exists: false } }] } : {}),
      };
      if (session && configuredSessions.length > 1) {
        mmsFilter.$and = [{ $or: [{ session }, { session: "" }, { session: { $exists: false } }] }];
      }
      const mmsDocs = await MarksMultiSubject.find(mmsFilter).limit(500).lean();
      mmsDocs.forEach((doc) => {
        (doc.entries || []).forEach((entry) => {
          ingestMark({
            ...entry,
            examName: doc.examName,
            examType: doc.examType,
            term: doc.term,
            session: doc.session,
          });
        });
      });

      // Authoritative ExamMarks rows (effectiveSession sorted last so it wins duplicates)
      marks.forEach(ingestMark);

      const exams = [...examsMap.values()].sort((a, b) =>
        (a.term || "").localeCompare(b.term || "") || (a.examName || "").localeCompare(b.examName || ""));

      const sysSubjects = sysForClass
        ? (sysForClass.subjects?.length ? sysForClass.subjects : (sysForClass.subjectAssignments || []).filter((x) => x.enabled !== false))
            .map((s) => ({ name: s.subjectName, maxMarks: s.maxMarks || 100 }))
            .filter((s) => s.name)
        : [];
      const normName = (s) => String(s || "").trim().toLowerCase();
      const subjectMap = new Map();
      sysSubjects.forEach((s) => {
        const key = normName(s.name);
        if (!key || subjectMap.has(key)) return;
        subjectMap.set(key, { name: String(s.name).trim(), maxMarks: s.maxMarks || subjectMax[s.name] || 100 });
      });
      // fallback to class-assigned subjects if ExamSystem didn't cover them
      (cls?.asignSubTeach || []).forEach((item) => {
        const subName = item?.subject?.subject_name || item?.subject?.name || "";
        const key = normName(subName);
        if (!key || subjectMap.has(key)) return;
        subjectMap.set(key, { name: String(subName).trim(), maxMarks: subjectMax[subName] || 100 });
      });
      Object.entries(subjectMax).forEach(([name, max]) => {
        const key = normName(name);
        if (!key) return;
        if (!subjectMap.has(key)) subjectMap.set(key, { name: String(name).trim(), maxMarks: max });
      });
      const subjects = [...subjectMap.values()];

      // grading system
      let grading = null;
      if (sysForClass?.gradingSystemId) {
        grading = await ExamGradingSystem.findById(sysForClass.gradingSystemId).lean();
      }
      if (!grading) grading = await ExamGradingSystem.findOne({ school, status: "Active" }).sort({ createdAt: -1 }).lean();
      const bands = normalizeBands(grading);
      const gradingOut = grading ? { name: grading.name, grades: bands.length ? bands : FALLBACK_GRADES } : { name: "", grades: FALLBACK_GRADES };

      // ── co-scholastic marks ──
      const csFilter = { school, className: { $in: classKeys } };
      if (effectiveSession) csFilter.$or = [{ session: effectiveSession }, { session: "" }, { session: { $exists: false } }];
      const csMarks = await CoScholasticMarks.find(csFilter).limit(50000).lean();
      const coScholasticByStudent = {};
      const areaSet = new Set();
      csMarks.forEach((m) => {
        const entry = { grade: m.grade || "", gradePoint: m.gradePoint || 0, remark: m.remark || "" };
        studentKeys(m).forEach((sKey) => {
          if (!coScholasticByStudent[sKey]) coScholasticByStudent[sKey] = {};
          coScholasticByStudent[sKey][m.area] = entry;
        });
        if (m.area) areaSet.add(m.area);
      });
      (sysForClass?.coScholasticAssignments || []).forEach((a) => { if (a.area && a.enabled !== false) areaSet.add(a.area); });
      if (!areaSet.size) {
        const allAreas = await CoScholasticArea.find({ school }).select("name").lean();
        allAreas.forEach((a) => areaSet.add(a.name));
      }
      const coScholasticAreas = [...areaSet].sort();

      // ── remarks (subject-wise + bulk remarks-all; newest + most scope-specific wins) ──
      const normKey = (v) => String(v || "").trim().toLowerCase();
      const studentKeysByLookup = new Map();
      students.forEach((s) => {
        const allKeys = [
          `id:${s._id}`,
          s.admissionNo ? `adm:${String(s.admissionNo).trim()}` : "",
          `name:${`${s.firstName} ${s.lastName || ""}`.trim().toLowerCase()}`,
        ].filter(Boolean);
        allKeys.forEach((k) => studentKeysByLookup.set(k, allKeys));
      });
      const expandKeys = (rawKeys) => {
        const out = new Set();
        rawKeys.filter(Boolean).forEach((k) => {
          out.add(k);
          const matched = studentKeysByLookup.get(k);
          if (matched) matched.forEach((mk) => out.add(mk));
        });
        return [...out];
      };

      const remarksByStudent = {};
      const remarkWinners = {}; // `${key}::${subKey}` -> { prio, ts, src }
      const putRemark = (keys, rawSubject, rawRemark, meta = {}, srcRank = 1) => {
        const cleanRemark = String(rawRemark || "").trim();
        if (!cleanRemark) return;
        if (section && meta.section && normKey(meta.section) !== normKey(section)) return;
        if (term && meta.term && normKey(meta.term) !== normKey(term)) return;
        if (examType && meta.examType && normKey(meta.examType) !== normKey(examType)) return;

        const subRaw = String(rawSubject || "").trim();
        const subject = subjectIdToName[subRaw] || subRaw;
        const isGeneral = !subject || normKey(subject) === "general";
        const subKey = isGeneral ? "__general__" : normKey(subject);
        const prio =
          (term && meta.term && normKey(meta.term) === normKey(term) ? 4 : 0) +
          (examType && meta.examType && normKey(meta.examType) === normKey(examType) ? 4 : 0) +
          (effectiveSession && meta.session && normKey(meta.session) === normKey(effectiveSession) ? 2 : 0) +
          (section && meta.section && normKey(meta.section) === normKey(section) ? 1 : 0);
        const ts = meta.updatedAt || meta.createdAt ? new Date(meta.updatedAt || meta.createdAt).getTime() || 0 : 0;

        expandKeys(keys).forEach((key) => {
          if (!remarksByStudent[key]) remarksByStudent[key] = { subjects: {}, general: "" };
          const wKey = `${key}::${subKey}`;
          const prev = remarkWinners[wKey];
          const better = !prev
            || prio > prev.prio
            || (prio === prev.prio && ts > prev.ts)
            || (prio === prev.prio && ts === prev.ts && srcRank >= prev.src);
          if (!better) return;
          remarkWinners[wKey] = { prio, ts, src: srcRank };
          if (isGeneral) remarksByStudent[key].general = cleanRemark;
          else remarksByStudent[key].subjects[subject] = cleanRemark;
        });
      };

      const remarkOrClauses = [
        { studentId: { $in: studentIds } },
        ...(admissionNos.length ? [{ admissionNo: { $in: admissionNos } }] : []),
        { className: { $in: classKeys } },
      ];
      const [subjectRemarks, remarksAll] = await Promise.all([
        SubjectRemarks.find({ school, $or: remarkOrClauses }).limit(50000).lean(),
        SubjectRemarksAll.find({ school, className: { $in: classKeys } }).limit(2000).lean(),
      ]);
      subjectRemarks.forEach((r) => {
        const keys = [
          r.studentId ? `id:${r.studentId}` : "",
          r.admissionNo ? `adm:${String(r.admissionNo).trim()}` : "",
          r.studentName ? `name:${String(r.studentName).trim().toLowerCase()}` : "",
        ];
        putRemark(keys, r.subject, r.remark, r, 2);
      });
      remarksAll.forEach((doc) => {
        (doc.remarks || []).forEach((r) => {
          const keys = [
            r.studentId ? `id:${r.studentId}` : "",
            r.admissionNo ? `adm:${String(r.admissionNo).trim()}` : "",
            r.studentName ? `name:${String(r.studentName).trim().toLowerCase()}` : "",
          ];
          putRemark(keys, r.subject, r.remark, doc, 1);
        });
      });

      // ── attendance (per studentUser → Student role id, optionally scoped to attendanceTerm dates) ──
      const attendanceByUser = {};
      if (userIds.length) {
        const attMatch = { school, student: { $in: userIds } };
        if (cls?._id) attMatch.class = cls._id;
        if (attendanceTerm) {
          const termDoc = await ExamTerm.findOne({
            school,
            name: attendanceTerm,
            ...(effectiveSession ? { session: effectiveSession } : {}),
          }).select("startDate endDate").lean();
          if (termDoc?.startDate || termDoc?.endDate) {
            attMatch.date = {};
            if (termDoc.startDate) attMatch.date.$gte = termDoc.startDate;
            if (termDoc.endDate) attMatch.date.$lte = termDoc.endDate;
          }
        }
        const attAgg = await Attendance.aggregate([
          { $match: attMatch },
          { $group: { _id: "$student", present: { $sum: { $cond: [{ $eq: ["$status", "Present"] }, 1, 0] } }, total: { $sum: 1 } } },
        ]);
        attAgg.forEach((a) => { attendanceByUser[String(a._id)] = a; });
      }

      // ── exam attendance (Bulk Attendance Update) — overrides daily attendance when a sheet exists.
      //    With attendanceTerm → that term's sheet; without → cumulative across all terms of the session.
      const examAttendanceByStudent = {};
      {
        const sheetFilter = { school, className, session: effectiveSession };
        // a whole-class sheet (section "") also applies; section-specific sheets win for the same term
        if (section) sheetFilter.section = { $in: [section, ""] };
        if (attendanceTerm) sheetFilter.term = attendanceTerm;
        const sheets = await BulkAttendanceUpdate.find(sheetFilter).select("students term section").lean();
        sheets.sort((a, b) => (a.section ? 1 : 0) - (b.section ? 1 : 0));
        const perTerm = {}; // studentKey -> { term -> { present, total } }
        sheets.forEach((sheet) => (sheet.students || []).forEach((r) => {
          const key = r.studentId ? `id:${r.studentId}` : (r.admissionNo ? `adm:${r.admissionNo}` : "");
          if (!key) return;
          perTerm[key] = perTerm[key] || {};
          perTerm[key][sheet.term || ""] = { present: Number(r.presentDays) || 0, total: Number(r.workingDays) || 0 };
        }));
        Object.entries(perTerm).forEach(([key, terms]) => {
          examAttendanceByStudent[key] = Object.values(terms).reduce(
            (acc, t) => ({ present: acc.present + t.present, total: acc.total + t.total }),
            { present: 0, total: 0 },
          );
        });
      }

      // ── schedules (exam names available for this class) ──
      const schedules = await ExamSchedule.find({ school, className: { $in: classKeys }, ...(effectiveSession ? { session: effectiveSession } : {}) })
        .select("examName examType term session subjects").sort({ createdAt: -1 }).limit(200).lean();
      // add any scheduled subjects not already in subjectMap
      schedules.forEach((sch) => {
        (sch.subjects || []).forEach((sub) => {
          const sName = String(sub.subjectName || "").trim();
          const key = normName(sName);
          if (key && !subjectMap.has(key)) subjectMap.set(key, { name: sName, maxMarks: sub.maxMarks || 100 });
        });
      });

      // ── terms/types/commonTypes for weightage + filters ──
      const [terms, examTypes, commonTypes] = await Promise.all([
        ExamTerm.find({ school, status: "Active" }).sort({ order: 1, name: 1 }).select("name session").lean(),
        ExamType.find({ school, status: "Active" }).sort({ name: 1 }).select("name commonType").lean(),
        ExamCommonType.find({ school, status: "Active" }).select("name weightage").lean(),
      ]);
      const commonWeightMap = Object.fromEntries(commonTypes.map((c) => [String(c.name || "").trim().toLowerCase(), c.weightage || 0]));
      const typeWeightMap = {};
      examTypes.forEach((t) => {
        const wt = commonWeightMap[String(t.commonType || "").trim().toLowerCase()] || 0;
        if (wt) typeWeightMap[String(t.name || "").trim().toLowerCase()] = wt;
      });
      (sysForClass?.examTypeAssignments || []).forEach((a) => {
        if (a.enabled !== false && a.examType && Number(a.weightage) > 0) {
          typeWeightMap[String(a.examType).trim().toLowerCase()] = Number(a.weightage);
        }
      });

      // ── promoted class (next class in order) ──
      let promotedClass = "";
      if (cls?._id) {
        const allClasses = await Class.find({ school }).sort({ class_num: 1, class_text: 1 }).select("_id class_text class_num").lean();
        const idx = allClasses.findIndex((c) => String(c._id) === String(cls._id));
        if (idx >= 0 && idx < allClasses.length - 1) promotedClass = allClasses[idx + 1].class_text || "";
      }

      // ── school branding ──
      const schoolDoc = await School.findById(school)
        .select("school_name school_image boardLogo affiliationNo registrationNo registrationDescription principalSignature phone officeNo helpNo email address city state pincode shortName")
        .lean();

      // config scoped to this class/section/session (falls back to class-only then global)
      const config = await loadConfig(school, {
        scopeClass: className,
        scopeSection: section || "",
        scopeSession: session || "",
      });

      // attach attendance + lookup keys to students
      const studentsOut = students.map((s) => {
        const uid = s.studentUser?._id || s.studentUser;
        const examAtt = examAttendanceByStudent[`id:${s._id}`] || (s.admissionNo ? examAttendanceByStudent[`adm:${s.admissionNo}`] : null);
        const att = examAtt || (uid ? attendanceByUser[String(uid)] : null);
        const admKey = `adm:${s.admissionNo || ""}`;
        const idKey = `id:${s._id}`;
        const nameKey = `name:${`${s.firstName} ${s.lastName || ""}`.trim().toLowerCase()}`;
        return {
          value: String(s._id),
          studentName: `${s.firstName} ${s.lastName || ""}`.trim(),
          firstName: s.firstName || "",
          lastName: s.lastName || "",
          username: s.studentUser?.email?.split("@")[0] || "",
          studentLoginEmail: s.studentUser?.email || "",
          parentUsername: s.parentUser?.email?.split("@")[0] || "",
          parentLoginEmail: s.parentUser?.email || "",
          admissionNo: s.admissionNo || "",
          rollNumber: s.rollNumber || "",
          className: s.class?.class_text || className,
          classId: String(s.class?._id || cls?._id || ""),
          section: s.section || section || "",
          fatherName: s.fatherName || "",
          motherName: s.motherName || "",
          guardianName: s.guardianName || "",
          mobile: s.mobileNumber || s.email || "",
          mobileNumber: s.mobileNumber || "",
          alternateMobileNumber: s.alternateMobileNumber || "",
          email: s.email || "",
          dob: s.dateOfBirth || "",
          admissionDate: s.admissionDate || "",
          aadharNumber: s.aadharNumber || "",
          category: s.category || "",
          religion: s.religion || "",
          caste: s.caste || "",
          bloodGroup: s.bloodGroup || "",
          house: s.house || "",
          address: s.address || "",
          city: s.city || "",
          state: s.state || "",
          pincode: s.pincode || "",
          transportEnabled: Boolean(s.transportEnabled),
          pickupPoint: s.pickupPoint || "",
          transportFeesMonth: s.transportFeesMonth || "",
          hostelEnabled: Boolean(s.hostelEnabled),
          roomNumber: s.roomNumber || "",
          feesDetails: Array.isArray(s.feesDetails) ? s.feesDetails : [],
          height: s.height || "",
          weight: s.weight || "",
          photo: s.photo || s.studentUser?.student_image || "",
          gender: s.gender || "",
          status: s.status || "Active",
          isDisabled: Boolean(s.isDisabled),
          disableReason: s.disableReason || "",
          attendance: att ? { present: att.present, total: att.total, percentage: att.total ? Math.round((att.present / att.total) * 1000) / 10 : 0, source: examAtt ? "exam" : "daily" } : null,
          keys: [idKey, admKey, nameKey],
        };
      });

      res.json({
        success: true,
        data: {
          students: studentsOut,
          subjects: [...subjectMap.values()],
          exams,
          schedules,
          terms: terms.map((t) => ({ value: t.name, label: `${t.name} (${t.session})` })),
          examTypes: examTypes.map((t) => ({ value: t.name, label: t.name })),
          examTypeWeights: typeWeightMap,
          marksByStudent,
          coScholasticByStudent,
          coScholasticAreas,
          remarksByStudent,
          grading: gradingOut,
          config,
          promotedClass,
          className,
          section,
          session: effectiveSession,
          attendanceTerm,
          school: schoolDoc ? {
            name: schoolDoc.school_name || "",
            logo: schoolDoc.school_image || "",
            boardLogo: schoolDoc.boardLogo || "",
            affiliationNo: schoolDoc.affiliationNo || "",
            registrationNo: schoolDoc.registrationNo || "",
            registrationDescription: schoolDoc.registrationDescription || "",
            principalSignature: schoolDoc.principalSignature || "",
            phone: schoolDoc.phone || schoolDoc.officeNo || schoolDoc.helpNo || "",
            email: schoolDoc.email || "",
            address: String(schoolDoc.address || "").trim() || [schoolDoc.city, schoolDoc.state, schoolDoc.pincode].filter(Boolean).join(", "),
          } : {},
        },
      });
    } catch (error) { handleError(res, error, "Unable to load report card data"); }
  },
};
