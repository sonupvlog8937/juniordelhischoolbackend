const Attendance = require("../model/attendance.model");
const { ExamMarks } = require("../model/exam/exam.models");
const Notice = require("../model/notice.model");
const Parent = require("../model/role/parent.model");
const Student = require("../model/role/student.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const StudentInfoActivity = require("../model/studentInfoActivity.model");
const School = require("../model/role/school.model");
const Communication = require("../model/communication.model");
const { sortByRollAsc } = require("../utils/studentRollSort");

const getSchoolId = (req) => req.user?.schoolId || req.user?.school;
const idOf = (value) => String(value?._id || value || "");

const summarizeAttendance = (records) => {
  const presentCount = records.filter((record) => record.status === "Present").length;
  const absentCount = records.filter((record) => record.status === "Absent").length;
  const totalRecords = presentCount + absentCount;
  return {
    presentCount,
    absentCount,
    totalRecords,
    attendancePercentage: totalRecords
      ? Number(((presentCount / totalRecords) * 100).toFixed(2))
      : 0,
  };
};

const summarizePerformance = (marks, manualRecords) => {
  const exams = new Map();
  for (const mark of marks) {
    const examType = String(mark.examType || mark.examName || "Exam").trim();
    const current = exams.get(examType) || { examType, totalMarks: 0, maxMarks: 0 };
    current.totalMarks += Number(mark.obtainedMarks) || 0;
    current.maxMarks += Number(mark.maxMarks) || 100;
    exams.set(examType, current);
  }

  const manualTypes = new Set();
  for (const record of manualRecords) {
    const data = record.data || {};
    const examType = String(data.examType || data.examName || "").trim();
    if (!examType || manualTypes.has(examType)) continue;
    manualTypes.add(examType);
    const percentage = Number(data.percentage ?? data.totalMarks ?? 0);
    exams.set(examType, {
      examType,
      totalMarks: Number(data.totalMarks ?? percentage),
      maxMarks: 100,
      percentage: Math.min(100, Math.max(0, Math.round(percentage))),
    });
  }

  const series = [...exams.values()].map((exam) => ({
    ...exam,
    percentage: exam.percentage ?? (exam.maxMarks
      ? Math.min(100, Math.max(0, Math.round((exam.totalMarks / exam.maxMarks) * 100)))
      : 0),
  }));
  const overallPercentage = series.length
    ? Number((series.reduce((sum, exam) => sum + exam.percentage, 0) / series.length).toFixed(1))
    : 0;
  return { overallPercentage, exams: series };
};

const loadNotices = (school) =>
  Notice.find({ school, audience: "student" }).sort({ date: -1, _id: -1 }).limit(10).lean();

const loadStudentCirculars = async (school) => {
  const records = await Communication.find({
    school,
    resource: "circular",
  }).sort({ createdAt: -1 }).lean();

  return records
    .filter((record) => {
      const data = record.data || {};
      return (data.audience || "student") === "student"
        && (data.status || record.status || "Active") === "Active";
    })
    .map((record) => {
      const data = record.data || {};
      return {
        _id: record._id,
        title: "School Circular",
        message: data.message || "",
        date: record.createdAt,
        circular: true,
      };
    });
};

module.exports = {
  getStudentDashboard: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const student = await Student.findOne({ _id: req.user?.id, school })
        .select("-password")
        .populate("student_class", "class_text class_num")
        .lean();
      if (!student) return res.status(404).json({ success: false, message: "Student account not found." });

      const admission = await StudentAdmission.findOne({
        school,
        studentUser: student._id,
      }).select("_id admissionNo class").populate("class", "class_text class_num").lean();
      const attendanceFilter = {
        school,
        $or: [
          { student: student._id },
          ...(admission ? [{ studentAdmission: admission._id }] : []),
        ],
      };
      const markClauses = admission
        ? [{ studentId: admission._id }, ...(admission.admissionNo ? [{ admissionNo: admission.admissionNo }] : [])]
        : [];
      const [attendanceRecords, marks, manualRecords, notices, circulars, schoolInfo] = await Promise.all([
        Attendance.find(attendanceFilter).select("date status").sort({ date: -1 }).lean(),
        markClauses.length
          ? ExamMarks.find({ school, $or: markClauses }).select("examName examType obtainedMarks maxMarks").lean()
          : Promise.resolve([]),
        admission
          ? StudentInfoActivity.find({ school, resource: "performance", student: admission._id })
            .select("data createdAt").sort({ createdAt: -1 }).lean()
          : Promise.resolve([]),
        loadNotices(school),
        loadStudentCirculars(school),
        School.findById(school).select("school_name shortName address phone email school_image").lean(),
      ]);

      const mergedNotices = [
        ...notices.map((notice) => ({ ...notice, circular: false })),
        ...circulars,
      ].sort((a, b) => new Date(b.date || b.createdAt || 0) - new Date(a.date || a.createdAt || 0)).slice(0, 10);

      return res.json({
        success: true,
        data: {
          school: schoolInfo || null,
          student: { ...student, student_class: admission?.class || student.student_class },
          attendance: summarizeAttendance(attendanceRecords),
          performance: summarizePerformance(marks, manualRecords),
          notices: mergedNotices,
        },
      });
    } catch (error) {
      console.error("Unable to load student portal dashboard:", error);
      return res.status(500).json({ success: false, message: "Unable to load student dashboard." });
    }
  },

  getParentDashboard: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const parent = await Parent.findOne({ _id: req.user?.id, school }).select("children").lean();
      if (!parent) return res.status(404).json({ success: false, message: "Parent account not found." });

      const children = await Student.find({
        _id: { $in: parent.children || [] },
        school,
      }).select("name roll_number student_class student_image").populate("student_class", "class_text class_num").lean();
      const childIds = children.map((child) => child._id);
      const admissions = childIds.length
        ? await StudentAdmission.find({
          school,
          studentUser: { $in: childIds },
        }).select("_id studentUser admissionNo rollNumber class").populate("class", "class_text class_num").lean()
        : [];
      const admissionIds = admissions.map((admission) => admission._id);
      const admissionNumbers = admissions.map((admission) => admission.admissionNo).filter(Boolean);
      const attendanceOr = [
        ...(childIds.length ? [{ student: { $in: childIds } }] : []),
        ...(admissionIds.length ? [{ studentAdmission: { $in: admissionIds } }] : []),
      ];
      const performanceOr = [
        ...(admissionIds.length ? [{ studentId: { $in: admissionIds } }] : []),
        ...(admissionNumbers.length ? [{ admissionNo: { $in: admissionNumbers } }] : []),
      ];
      const [attendanceRecords, marks, manualRecords, notices, circulars, schoolInfo] = await Promise.all([
        attendanceOr.length
          ? Attendance.find({ school, $or: attendanceOr }).select("student studentAdmission date status").sort({ date: -1 }).lean()
          : Promise.resolve([]),
        performanceOr.length
          ? ExamMarks.find({ school, $or: performanceOr }).select("studentId admissionNo examName examType obtainedMarks maxMarks").lean()
          : Promise.resolve([]),
        admissionIds.length
          ? StudentInfoActivity.find({ school, resource: "performance", student: { $in: admissionIds } })
            .select("student data createdAt").sort({ createdAt: -1 }).lean()
          : Promise.resolve([]),
        loadNotices(school),
        loadStudentCirculars(school),
        School.findById(school).select("school_name shortName address phone email school_image").lean(),
      ]);
      const mergedNotices = [
        ...notices.map((notice) => ({ ...notice, circular: false })),
        ...circulars,
      ].sort((a, b) => new Date(b.date || b.createdAt || 0) - new Date(a.date || a.createdAt || 0)).slice(0, 10);
      const admissionsByStudent = new Map(admissions.map((admission) => [idOf(admission.studentUser), admission]));

      return res.json({
        success: true,
        data: {
          children: sortByRollAsc(children.map((child) => {
            const admission = admissionsByStudent.get(idOf(child._id));
            const childAttendance = attendanceRecords.filter((record) =>
              idOf(record.student) === idOf(child._id)
              || (admission && idOf(record.studentAdmission) === idOf(admission._id))
            );
            const childMarks = admission
              ? marks.filter((mark) =>
                idOf(mark.studentId) === idOf(admission._id)
                || (admission.admissionNo && mark.admissionNo === admission.admissionNo)
              )
              : [];
            const childManualRecords = admission
              ? manualRecords.filter((record) => idOf(record.student) === idOf(admission._id))
              : [];
            return {
              ...child,
              student_class: admission?.class || child.student_class,
              admissionNo: admission?.admissionNo || "",
              roll_number: admission?.rollNumber || child.roll_number || "",
              rollNumber: admission?.rollNumber || child.roll_number || "",
              attendance: summarizeAttendance(childAttendance),
              performance: summarizePerformance(childMarks, childManualRecords),
            };
          })),
          school: schoolInfo || null,
          notices: mergedNotices,
        },
      });
    } catch (error) {
      console.error("Unable to load parent portal dashboard:", error);
      return res.status(500).json({ success: false, message: "Unable to load parent dashboard." });
    }
  },
};
