const mongoose = require("mongoose");
const Attendance = require("../model/attendance.model");
const Student = require("../model/role/student.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const School = require("../model/role/school.model");
const Class = require("../model/class.model");
const Leave = require("../model/leave.model");
const Communication = require("../model/communication.model");
const moment = require("moment");
const {
  buildStudentsSortedByRollPipeline,
  sortStudentsByRollInMemory,
} = require("../utils/studentRollSort");

const toSafeObjectId = (id) => {
  if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
  return new mongoose.Types.ObjectId(id);
};

/** One calendar day [start, end) in UTC for YYYY-MM-DD strings (matches client dates). */
const utcDayBoundsFromYmdString = (ymd) => {
  const start = moment.utc(String(ymd).trim(), "YYYY-MM-DD", true).startOf("day");
  if (!start.isValid()) return null;
  const endExclusive = start.clone().add(1, "day").startOf("day");
  return { start: start.toDate(), endExclusive: endExclusive.toDate() };
};

/** Normalize attendance day to UTC midnight for that calendar date. */
const normalizeAttendanceDayInput = (dateInput) => {
  if (dateInput == null || dateInput === "") {
    return moment.utc().startOf("day").toDate();
  }
  const s = String(dateInput).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return moment.utc(s, "YYYY-MM-DD").startOf("day").toDate();
  }
  const parsed = new Date(dateInput);
  if (!Number.isNaN(parsed.getTime())) {
    const ymd = moment.utc(parsed).format("YYYY-MM-DD");
    return moment.utc(ymd, "YYYY-MM-DD").startOf("day").toDate();
  }
  return moment.utc().startOf("day").toDate();
};

/** Bounds for listing/checking attendance for req.query.date or today's UTC calendar date. */
const utcBoundsForQueryDate = (req) => {
  const raw = req.query?.date;
  const ymd =
    raw && /^\d{4}-\d{2}-\d{2}$/.test(String(raw))
      ? String(raw).trim()
      : moment.utc().format("YYYY-MM-DD");
  return utcDayBoundsFromYmdString(ymd);
};

const buildSummaryFromStatusBuckets = (statusBuckets = []) => {
  const presentCount =
    statusBuckets.find((item) => item._id === "Present")?.count || 0;
  const absentCount =
    statusBuckets.find((item) => item._id === "Absent")?.count || 0;
  const totalRecords = presentCount + absentCount;
  const attendancePercentage =
    totalRecords > 0 ? Number(((presentCount / totalRecords) * 100).toFixed(2)) : 0;

  return { presentCount, absentCount, totalRecords, attendancePercentage };
};

module.exports = {
  markAttendance: async (req, res) => {
    const { studentId, date, status, classId } = req.body;
    const schoolId = req.user.schoolId;
    try {
      const attendance = new Attendance({
        student: studentId,
        date: normalizeAttendanceDayInput(date),
        status,
        class: classId,
        school: schoolId,
      });
      await attendance.save();
      res.status(201).json(attendance);
    } catch (err) {
      res.status(500).json({ message: "Error marking attendance", err });
    }
  },

  getAttendance: async (req, res) => {
    const { studentId } = req.params;
    const schoolId = req.user.schoolId;
    if (req.user.role === "STUDENT" && String(studentId) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: "Students can view only their own attendance." });
    }
    const hasPagination = req.query.page || req.query.limit;
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.max(parseInt(req.query.limit, 10) || 10, 1);
    const skip = (page - 1) * limit;

    const studentObjectId = toSafeObjectId(studentId);
    const schoolObjectId = toSafeObjectId(schoolId);

    if (!studentObjectId || !schoolObjectId) {
      return res.status(400).json({ success: false, message: "Invalid student id." });
    }

    try {
      const filterQuery = { student: studentObjectId, school: schoolObjectId };
      const attendanceQuery = Attendance.find(filterQuery)
        .populate("student", "-password")
        .sort({ date: -1, createdAt: -1 });

      if (hasPagination) {
        attendanceQuery.skip(skip).limit(limit);
      }

      const [attendance, total, statusSummary] = await Promise.all([
        attendanceQuery,
        Attendance.countDocuments(filterQuery),
        Attendance.aggregate([
          { $match: filterQuery },
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ]),
      ]);

      const summary = buildSummaryFromStatusBuckets(statusSummary);
      const resolvedLimit = hasPagination ? limit : total || 0;

      res.status(200).json({
        success: true,
        data: attendance,
        summary,
        pagination: {
          total,
          page: hasPagination ? page : 1,
          limit: resolvedLimit,
          totalPages: hasPagination ? Math.ceil(total / limit) || 1 : 1,
        },
      });
    } catch (err) {
      console.log(err);
      res.status(500).json({ success: false, message: "Error fetching attendance", err });
    }
  },

  getSchoolAttendanceOverview: async (req, res) => {
    const schoolId = req.user.schoolId;
    const schoolObjectId = toSafeObjectId(schoolId);
    const selectedClassObjectId = toSafeObjectId(req.query.student_class);
    const requestedDate = req.query.date ? moment(req.query.date) : null;
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.max(parseInt(req.query.limit, 10) || 10, 1);
    const skip = (page - 1) * limit;

    if (!schoolObjectId) {
      return res.status(400).json({ success: false, message: "Invalid school id." });
    }

    try {
      const studentFilter = { school: schoolObjectId };
      if (req.query.search) {
        studentFilter.name = { $regex: req.query.search, $options: "i" };
      }
      if (selectedClassObjectId) {
        studentFilter.student_class = selectedClassObjectId;
      }

      const [allClasses, total, students, totalStudentsInSchool, latestAttendance] =
        await Promise.all([
          Class.find({ school: schoolObjectId })
            .select(["class_text", "class_num"])
            .sort({ class_num: 1, class_text: 1 })
            .lean(),
          Student.countDocuments(studentFilter),
          Student.aggregate(
            buildStudentsSortedByRollPipeline(studentFilter, skip, limit, true)
          ),
          Student.countDocuments({ school: schoolObjectId }),
          Attendance.findOne({ school: schoolObjectId })
            .sort({ date: -1, createdAt: -1 })
            .select(["date"])
            .lean(),
        ]);

      const classIds = allClasses.map((classItem) => classItem._id);
      const studentIds = students.map((student) => student._id);

      let classStudentCountRows = [];
      let classAttendanceRows = [];

      if (classIds.length > 0) {
        [classStudentCountRows, classAttendanceRows] = await Promise.all([
          Student.aggregate([
            {
              $match: {
                school: schoolObjectId,
                student_class: { $in: classIds },
              },
            },
            {
              $group: {
                _id: "$student_class",
                totalStudents: { $sum: 1 },
              },
            },
          ]),
          Attendance.aggregate([
            {
              $match: {
                school: schoolObjectId,
                class: { $in: classIds },
              },
            },
            {
              $group: {
                _id: { class: "$class", status: "$status" },
                count: { $sum: 1 },
              },
            },
            {
              $group: {
                _id: "$_id.class",
                presentCount: {
                  $sum: {
                    $cond: [{ $eq: ["$_id.status", "Present"] }, "$count", 0],
                  },
                },
                absentCount: {
                  $sum: {
                    $cond: [{ $eq: ["$_id.status", "Absent"] }, "$count", 0],
                  },
                },
                totalMarked: { $sum: "$count" },
              },
            },
          ]),
        ]);
      }

      const classStudentMap = new Map(
        classStudentCountRows.map((item) => [String(item._id), item.totalStudents || 0])
      );
      const classAttendanceMap = new Map(
        classAttendanceRows.map((item) => [String(item._id), item])
      );

      const classSummary = allClasses.map((classItem) => {
        const classStats = classAttendanceMap.get(String(classItem._id)) || {};
        const presentCount = classStats.presentCount || 0;
        const absentCount = classStats.absentCount || 0;
        const totalMarked = classStats.totalMarked || 0;
        return {
          classId: classItem._id,
          class_text: classItem.class_text,
          class_num: classItem.class_num,
          totalStudents: classStudentMap.get(String(classItem._id)) || 0,
          presentCount,
          absentCount,
          totalMarked,
          attendancePercentage:
            totalMarked > 0 ? Number(((presentCount / totalMarked) * 100).toFixed(2)) : 0,
        };
      });

      let studentAttendanceRows = [];
      if (studentIds.length > 0) {
        studentAttendanceRows = await Attendance.aggregate([
          {
            $match: {
              school: schoolObjectId,
              student: { $in: studentIds },
            },
          },
          {
            $group: {
              _id: { student: "$student", status: "$status" },
              count: { $sum: 1 },
            },
          },
          {
            $group: {
              _id: "$_id.student",
              presentCount: {
                $sum: {
                  $cond: [{ $eq: ["$_id.status", "Present"] }, "$count", 0],
                },
              },
              absentCount: {
                $sum: {
                  $cond: [{ $eq: ["$_id.status", "Absent"] }, "$count", 0],
                },
              },
              totalRecords: { $sum: "$count" },
            },
          },
        ]);
      }

      const studentAttendanceMap = new Map(
        studentAttendanceRows.map((item) => [String(item._id), item])
      );

      const studentData = students.map((student) => {
        const attendanceStats = studentAttendanceMap.get(String(student._id)) || {};
        const presentCount = attendanceStats.presentCount || 0;
        const absentCount = attendanceStats.absentCount || 0;
        const totalRecords = attendanceStats.totalRecords || 0;
        return {
          ...student,
          attendanceSummary: {
            presentCount,
            absentCount,
            totalRecords,
            attendancePercentage:
              totalRecords > 0
                ? Number(((presentCount / totalRecords) * 100).toFixed(2))
                : 0,
          },
        };
      });

      let schoolSummary = {
        totalStudents: totalStudentsInSchool,
        presentCount: 0,
        absentCount: totalStudentsInSchool,
        markedCount: 0,
        attendancePercentage: 0,
        latestAttendanceDate: null,
      };

      const summaryDate = requestedDate?.isValid()
        ? requestedDate.toDate()
        : latestAttendance?.date || null;

      if (summaryDate) {
        const startOfDay = moment(summaryDate).startOf("day").toDate();
        const endOfDay = moment(summaryDate).endOf("day").toDate();

        const latestStatusPerStudent = await Attendance.aggregate([
          {
            $match: {
              school: schoolObjectId,
              date: { $gte: startOfDay, $lte: endOfDay },
            },
          },
          { $sort: { createdAt: -1 } },
          {
            $group: {
              _id: "$student",
              status: { $first: "$status" },
            },
          },
          {
            $group: {
              _id: "$status",
              count: { $sum: 1 },
            },
          },
        ]);

        const presentCount =
          latestStatusPerStudent.find((item) => item._id === "Present")?.count || 0;
        const markedCount = latestStatusPerStudent.reduce(
          (acc, item) => acc + (item.count || 0),
          0
        );
        const absentCount = Math.max(totalStudentsInSchool - presentCount, 0);
        const attendancePercentage =
          totalStudentsInSchool > 0
            ? Number(((presentCount / totalStudentsInSchool) * 100).toFixed(2))
            : 0;

        schoolSummary = {
          totalStudents: totalStudentsInSchool,
          presentCount,
          absentCount,
          markedCount,
          attendancePercentage,
          latestAttendanceDate: summaryDate,
        };
      }

      res.status(200).json({
        success: true,
        data: studentData,
        classSummary,
        schoolSummary,
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit) || 1,
        },
      });
    } catch (error) {
      console.log("Error in getSchoolAttendanceOverview", error);
      res
        .status(500)
        .json({ success: false, message: "Error fetching attendance overview." });
    }
  },

  getTeacherClassAttendanceOverview: async (req, res) => {
    const schoolObjectId = toSafeObjectId(req.user.schoolId);
    const teacherObjectId = toSafeObjectId(req.user.id);
    const classObjectId = toSafeObjectId(req.params.classId);
    const bounds =
      req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date))
        ? utcDayBoundsFromYmdString(String(req.query.date).trim())
        : utcDayBoundsFromYmdString(moment.utc().format("YYYY-MM-DD"));

    if (!schoolObjectId || !teacherObjectId || !classObjectId) {
      return res.status(400).json({ success: false, message: "Invalid request data." });
    }

    try {
      const isSchoolRole = req.user.role === "SCHOOL";
      const classQuery = isSchoolRole
        ? { _id: classObjectId, school: schoolObjectId }
        : {
            _id: classObjectId,
            school: schoolObjectId,
            $or: [
              { attendee: teacherObjectId },
              { "asignSubTeach.teacher": teacherObjectId },
            ],
          };

      const classData = await Class.findOne(classQuery)
        .select(["class_text", "class_num"])
        .lean();

      if (!classData) {
        return res
          .status(404)
          .json({
            success: false,
            message: isSchoolRole
              ? "Class not found for this school."
              : "Class not found or you are not assigned to this class.",
          });
      }

      // Use mongoose find (casts query like school routes). Raw aggregate $match does NOT cast,
      // so mixed string/ObjectId in DB or JWT could yield zero rows.
      let students = await Student.find({
        school: req.user.schoolId,
        student_class: req.params.classId,
      })
        .select("name roll_number guardian_phone guardian gender age email student_class")
        .lean();
      students = sortStudentsByRollInMemory(students);

      const studentIds = students.map((student) => student._id);
      const totalStudents = students.length;

      if (!bounds) {
        return res.status(400).json({ success: false, message: "Invalid date." });
      }
      const startOfDay = bounds.start;
      const endExclusive = bounds.endExclusive;

      let latestStatusRows = [];
      let overallRows = [];

      if (studentIds.length > 0) {
        [latestStatusRows, overallRows] = await Promise.all([
          Attendance.aggregate([
            {
              $match: {
                school: schoolObjectId,
                class: classObjectId,
                student: { $in: studentIds },
                date: { $gte: startOfDay, $lt: endExclusive },
              },
            },
            { $sort: { createdAt: -1 } },
            {
              $group: {
                _id: "$student",
                status: { $first: "$status" },
              },
            },
          ]),
          Attendance.aggregate([
            {
              $match: {
                school: schoolObjectId,
                class: classObjectId,
                student: { $in: studentIds },
              },
            },
            {
              $group: {
                _id: { student: "$student", status: "$status" },
                count: { $sum: 1 },
              },
            },
            {
              $group: {
                _id: "$_id.student",
                presentCount: {
                  $sum: {
                    $cond: [{ $eq: ["$_id.status", "Present"] }, "$count", 0],
                  },
                },
                absentCount: {
                  $sum: {
                    $cond: [{ $eq: ["$_id.status", "Absent"] }, "$count", 0],
                  },
                },
                totalRecords: { $sum: "$count" },
              },
            },
          ]),
        ]);
      }

      const todayStatusMap = new Map(
        latestStatusRows.map((row) => [String(row._id), row.status])
      );
      const overallMap = new Map(overallRows.map((row) => [String(row._id), row]));

      const studentData = students.map((student) => {
        const overallStats = overallMap.get(String(student._id)) || {};
        const presentCount = overallStats.presentCount || 0;
        const absentCount = overallStats.absentCount || 0;
        const totalRecords = overallStats.totalRecords || 0;

        return {
          ...student,
          todayStatus: todayStatusMap.get(String(student._id)) || "Not Marked",
          attendanceSummary: {
            presentCount,
            absentCount,
            totalRecords,
            attendancePercentage:
              totalRecords > 0
                ? Number(((presentCount / totalRecords) * 100).toFixed(2))
                : 0,
          },
        };
      });

      const presentCount = studentData.filter(
        (student) => student.todayStatus === "Present"
      ).length;
      const markedCount = studentData.filter(
        (student) => student.todayStatus !== "Not Marked"
      ).length;
      const absentCount = Math.max(totalStudents - presentCount, 0);
      const attendancePercentage =
        totalStudents > 0 ? Number(((presentCount / totalStudents) * 100).toFixed(2)) : 0;

      res.status(200).json({
        success: true,
        classData,
        date: startOfDay,
        summary: {
          totalStudents,
          presentCount,
          absentCount,
          markedCount,
          attendancePercentage,
        },
        data: studentData,
      });
    } catch (error) {
      console.log("Error in getTeacherClassAttendanceOverview", error);
      res
        .status(500)
        .json({ success: false, message: "Error fetching class attendance overview." });
    }
  },

  checkAttendance: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const bounds = utcBoundsForQueryDate(req);

      if (!bounds) {
        return res.status(400).json({ success: false, message: "Invalid date." });
      }

      const attendanceForToday = await Attendance.findOne({
        class: req.params.classId,
        school: schoolId,
        date: {
          $gte: bounds.start,
          $lt: bounds.endExclusive,
        },
      });

      if (attendanceForToday) {
        return res
          .status(200)
          .json({ attendanceTaken: true, message: "Attendance already taken for today" });
      }
      return res.status(200).json({
        attendanceTaken: false,
        message: "No attendance taken yet for today",
      });
    } catch (error) {
      console.error("Error checking attendance:", error);
      return res.status(500).json({ message: "Server error", error });
    }
  },

  /* ---------- Daily Student Attendance Sheet (StudentAdmission-backed, 5 statuses) ---------- */

  getDailyAttendanceSheet: async (req, res) => {
    try {
      const schoolId = toSafeObjectId(req.user.schoolId || req.user.id);
      if (!schoolId) return res.status(401).json({ success: false, message: "Unauthorized school context." });

      const { date, classId, section = "" } = req.query;
      const ymd = date && /^\d{4}-\d{2}-\d{2}$/.test(String(date).trim())
        ? String(date).trim()
        : moment.utc().format("YYYY-MM-DD");
      const bounds = utcDayBoundsFromYmdString(ymd);
      if (!bounds) return res.status(400).json({ success: false, message: "Invalid date format." });

      const classObjId = toSafeObjectId(classId);
      if (!classObjId) return res.status(400).json({ success: false, message: "Please select a class." });

      const secClean = String(section || "").trim();
      const studentFilter = {
        school: schoolId,
        class: classObjId,
        isDisabled: { $ne: true },
        status: { $ne: "Inactive" },
        studentStatus: { $nin: ["PASSOUT", "DROPOUT", "Passout", "Dropout", "passout", "dropout"] },
      };
      if (secClean) {
        const escapedSec = secClean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        studentFilter.section = new RegExp(`^\\s*${escapedSec}\\s*$`, "i");
      }

      const [classDoc, schoolDoc, students] = await Promise.all([
        Class.findOne({ _id: classObjId, school: schoolId }).select("class_text class_num").lean(),
        School.findById(schoolId).select("school_name shortName school_image address city state pincode email phone officeNo").lean(),
        StudentAdmission.find(studentFilter)
          .populate("class", "class_text class_num")
          .populate("studentUser", "email")
          .select("username admissionNo rollNumber firstName lastName section class mobileNumber smsNumber whatsappNumber fatherName studentUser")
          .lean(),
      ]);

      const admIds = students.map((s) => s._id);
      const userIds = students.map((s) => s.studentUser?._id || s.studentUser).filter(Boolean);
      const idOr = [];
      if (admIds.length) idOr.push({ studentAdmission: { $in: admIds } });
      if (userIds.length) idOr.push({ student: { $in: userIds } });
      if (admIds.length) idOr.push({ student: { $in: admIds } });

      const existingRecords = idOr.length
        ? await Attendance.find({
          school: schoolId,
          date: { $gte: bounds.start, $lt: bounds.endExclusive },
          $or: idOr,
        }).lean()
        : [];

      const byAdmId = new Map();
      const byStudentId = new Map();
      existingRecords.forEach((rec) => {
        if (rec.studentAdmission) byAdmId.set(String(rec.studentAdmission), rec.status);
        if (rec.student) byStudentId.set(String(rec.student), rec.status);
      });

      // Natural sort by numeric Roll No, then Admission No, then Name
      const sorted = [...students].sort((a, b) => {
        const ra = parseInt(String(a.rollNumber || "").replace(/\D/g, ""), 10);
        const rb = parseInt(String(b.rollNumber || "").replace(/\D/g, ""), 10);
        if (!Number.isNaN(ra) && !Number.isNaN(rb) && ra !== rb) return ra - rb;
        if (!Number.isNaN(ra) && Number.isNaN(rb)) return -1;
        if (Number.isNaN(ra) && !Number.isNaN(rb)) return 1;
        return String(a.admissionNo || "").localeCompare(String(b.admissionNo || ""), undefined, { numeric: true });
      });

      const rows = sorted.map((s) => {
        const uid = s.studentUser?._id ? String(s.studentUser._id) : (s.studentUser ? String(s.studentUser) : "");
        const status = byAdmId.get(String(s._id)) || (uid ? byStudentId.get(uid) : "") || byStudentId.get(String(s._id)) || "";
        const emailPrefix = s.studentUser?.email ? String(s.studentUser.email).split("@")[0] : "";
        return {
          _id: String(s._id),
          username: s.username || emailPrefix || (s.admissionNo ? `std${s.admissionNo}` : ""),
          admissionNo: s.admissionNo || "",
          rollNumber: s.rollNumber || "",
          name: `${s.firstName || ""} ${s.lastName || ""}`.trim(),
          fatherName: s.fatherName || "",
          section: s.section || "",
          className: s.class?.class_text || classDoc?.class_text || "",
          contact: s.smsNumber || s.mobileNumber || s.whatsappNumber || "",
          whatsappNumber: s.whatsappNumber || s.smsNumber || s.mobileNumber || "",
          status,
        };
      });

      const summary = {
        total: rows.length,
        present: rows.filter((r) => r.status === "Present").length,
        absent: rows.filter((r) => r.status === "Absent").length,
        halfDay: rows.filter((r) => r.status === "Half Day").length,
        late: rows.filter((r) => r.status === "Late").length,
        holiday: rows.filter((r) => r.status === "Holiday").length,
        unmarked: rows.filter((r) => !r.status).length,
      };

      return res.status(200).json({
        success: true,
        data: {
          date: ymd,
          classInfo: { id: String(classObjId), name: classDoc?.class_text || "" },
          section: secClean,
          school: schoolDoc ? {
            name: schoolDoc.school_name || "",
            address: [schoolDoc.address, schoolDoc.city, schoolDoc.state, schoolDoc.pincode].filter(Boolean).join(", "),
            schoolInfoAddress: schoolDoc.address || "",
            email: schoolDoc.email || "",
            phone: schoolDoc.phone || schoolDoc.officeNo || "",
            logo: schoolDoc.school_image || "",
          } : null,
          students: rows,
          summary,
        },
      });
    } catch (error) {
      console.error("getDailyAttendanceSheet error:", error);
      return res.status(500).json({ success: false, message: "Unable to load attendance sheet." });
    }
  },

  saveDailyAttendanceSheet: async (req, res) => {
    try {
      const schoolId = toSafeObjectId(req.user.schoolId || req.user.id);
      if (!schoolId) return res.status(401).json({ success: false, message: "Unauthorized school context." });

      const { date, records } = req.body || {};
      if (!Array.isArray(records) || !records.length) {
        return res.status(400).json({ success: false, message: "No attendance records to save." });
      }
      const ymd = date && /^\d{4}-\d{2}-\d{2}$/.test(String(date).trim())
        ? String(date).trim()
        : moment.utc().format("YYYY-MM-DD");
      const bounds = utcDayBoundsFromYmdString(ymd);
      if (!bounds) return res.status(400).json({ success: false, message: "Invalid date." });

      const ALLOWED = new Set(["Present", "Absent", "Half Day", "Late", "Holiday", ""]);
      const validIds = records.map((r) => toSafeObjectId(r.studentAdmissionId)).filter(Boolean);
      const admDocs = await StudentAdmission.find({ _id: { $in: validIds }, school: schoolId })
        .select("_id class section studentUser")
        .lean();
      const admMap = new Map(admDocs.map((d) => [String(d._id), d]));

      let savedCount = 0;
      for (const item of records) {
        const adm = admMap.get(String(item.studentAdmissionId));
        if (!adm) continue;
        const normalized = String(item.status || "").trim() === "Halfday" ? "Half Day" : String(item.status || "").trim();
        if (!ALLOWED.has(normalized)) continue;

        const linkedStudentId = adm.studentUser || adm._id;
        const matchOr = [{ studentAdmission: adm._id }, { student: linkedStudentId }];

        if (!normalized) {
          await Attendance.deleteMany({
            school: schoolId,
            date: { $gte: bounds.start, $lt: bounds.endExclusive },
            $or: matchOr,
          });
          savedCount += 1;
          continue;
        }

        const existing = await Attendance.findOne({
          school: schoolId,
          date: { $gte: bounds.start, $lt: bounds.endExclusive },
          $or: matchOr,
        });

        if (existing) {
          existing.status = normalized;
          existing.studentAdmission = adm._id;
          existing.student = linkedStudentId;
          existing.class = adm.class;
          existing.section = adm.section || "";
          existing.date = bounds.start;
          await existing.save();
        } else {
          await Attendance.create({
            school: schoolId,
            studentAdmission: adm._id,
            student: linkedStudentId,
            class: adm.class,
            section: adm.section || "",
            date: bounds.start,
            status: normalized,
          });
        }
        savedCount += 1;
      }

      return res.status(200).json({
        success: true,
        savedCount,
        message: `Attendance saved for ${savedCount} student(s) on ${ymd}.`,
      });
    } catch (error) {
      console.error("saveDailyAttendanceSheet error:", error);
      return res.status(500).json({ success: false, message: "Unable to save attendance." });
    }
  },

  getMyMonthlyAttendance: async (req, res) => {
    try {
      const schoolId = toSafeObjectId(req.user?.schoolId || req.user?.school || req.user?.id);
      const userId = toSafeObjectId(req.user?.id || req.user?._id);
      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();

      const now = new Date();
      const month = Math.min(12, Math.max(1, parseInt(req.query.month, 10) || (now.getMonth() + 1)));
      const year = Math.min(2100, Math.max(2000, parseInt(req.query.year, 10) || now.getFullYear()));
      const daysInMonth = new Date(year, month, 0).getDate();

      const extractYmd = (raw) => {
        const dt = new Date(raw);
        if (Number.isNaN(dt.getTime())) return null;
        if (dt.getUTCHours() === 0 && dt.getUTCMinutes() === 0) {
          return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
        }
        const ist = new Date(dt.getTime() + 330 * 60 * 1000);
        return { y: ist.getUTCFullYear(), m: ist.getUTCMonth() + 1, d: ist.getUTCDate() };
      };

      const pad = (n) => String(n).padStart(2, "0");

      const admissionFilter =
        roleUpper === "PARENT"
          ? { school: schoolId, parentUser: userId }
          : { school: schoolId, studentUser: userId };

      const [studentDoc, initialAdmission] = await Promise.all([
        userId && roleUpper !== "PARENT"
          ? Student.findById(userId)
              .select("name email roll_number student_class")
              .populate("student_class", "class_text")
              .lean()
              .catch(() => null)
          : Promise.resolve(null),
        schoolId && userId
          ? StudentAdmission.findOne(admissionFilter)
              .populate("class", "class_text")
              .select("_id studentUser firstName lastName admissionNo rollNumber class section")
              .lean()
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      let admission = initialAdmission;
      if (!admission && schoolId && studentDoc) {
        const fallbackOr = [];
        if (studentDoc.email) fallbackOr.push({ email: studentDoc.email });
        if (studentDoc.roll_number) fallbackOr.push({ rollNumber: studentDoc.roll_number });
        if (fallbackOr.length > 0) {
          admission = await StudentAdmission.findOne({ school: schoolId, $or: fallbackOr })
            .populate("class", "class_text")
            .select("_id studentUser firstName lastName admissionNo rollNumber class section")
            .lean()
            .catch(() => null);
        }
      }

      const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
      const end = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
      const queryStart = new Date(start.getTime() - 24 * 60 * 60 * 1000);
      const queryEnd = new Date(end.getTime() + 24 * 60 * 60 * 1000);
      const yearStart = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
      const yearEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));

      const idCandidates = [...new Set([userId, admission?._id, admission?.studentUser].filter(Boolean).map((id) => String(id)))]
        .map((id) => toSafeObjectId(id))
        .filter(Boolean);

      const [attendanceRecords, leaveDocs, holidayDocs, ytdRecords] =
        idCandidates.length && schoolId
          ? await Promise.all([
              Attendance.find({
                school: schoolId,
                date: { $gte: queryStart, $lte: queryEnd },
                $or: [{ student: { $in: idCandidates } }, { studentAdmission: { $in: idCandidates } }],
              })
                .select("date status")
                .sort({ date: 1, updatedAt: 1 })
                .lean()
                .catch(() => []),
              Leave.find({
                school: schoolId,
                applicant_type: "Student",
                applicant: { $in: idCandidates },
                status: "Approved",
                from_date: { $lte: end },
                to_date: { $gte: start },
              })
                .select("from_date to_date leave_type reason")
                .lean()
                .catch(() => []),
              Communication.find({ school: schoolId, resource: "holidays" })
                .select("data status")
                .lean()
                .catch(() => []),
              Attendance.find({
                school: schoolId,
                date: { $gte: yearStart, $lte: yearEnd },
                $or: [{ student: { $in: idCandidates } }, { studentAdmission: { $in: idCandidates } }],
              })
                .select("date status")
                .sort({ date: 1, updatedAt: 1 })
                .lean()
                .catch(() => []),
            ])
          : [[], [], [], []];

      const byDay = new Map();
      for (const r of attendanceRecords) {
        const ymd = extractYmd(r.date);
        if (!ymd || ymd.y !== year || ymd.m !== month) continue;
        byDay.set(ymd.d, {
          day: ymd.d,
          date: `${ymd.y}-${pad(ymd.m)}-${pad(ymd.d)}`,
          status: r.status || "",
          note: "",
        });
      }

      // Overlay approved student leaves where not marked Present / Half Day / Late
      const keepMarked = new Set(["Present", "Half Day", "Late"]);
      for (const lv of leaveDocs) {
        const fromYmd = extractYmd(lv.from_date);
        const toYmd = extractYmd(lv.to_date || lv.from_date);
        if (!fromYmd || !toYmd) continue;
        const fromDate = new Date(Date.UTC(fromYmd.y, fromYmd.m - 1, fromYmd.d));
        const toDate = new Date(Date.UTC(toYmd.y, toYmd.m - 1, toYmd.d));
        for (let d = 1; d <= daysInMonth; d += 1) {
          const cur = new Date(Date.UTC(year, month - 1, d));
          if (cur < fromDate || cur > toDate) continue;
          const existing = byDay.get(d);
          if (existing && keepMarked.has(existing.status)) continue;
          byDay.set(d, {
            day: d,
            date: `${year}-${pad(month)}-${pad(d)}`,
            status: "Leave",
            note: String(lv.leave_type || lv.reason || "Approved Leave").trim(),
          });
        }
      }

      // Overlay school holidays where day is unmarked
      for (const h of holidayDocs) {
        const data = h.data || {};
        if ((data.status || h.status || "Active") !== "Active") continue;
        const fromText = String(data.fromDate || data.date || data.startDate || "").trim();
        if (!fromText) continue;
        const toText = String(data.toDate || data.endDate || fromText).trim();
        const fromYmd = extractYmd(fromText);
        const toYmd = extractYmd(toText);
        if (!fromYmd || !toYmd) continue;
        const fromDate = new Date(Date.UTC(fromYmd.y, fromYmd.m - 1, fromYmd.d));
        const toDate = new Date(Date.UTC(toYmd.y, toYmd.m - 1, toYmd.d));
        const holidayTitle = String(data.holidayName || data.title || data.name || "School Holiday").trim();
        for (let d = 1; d <= daysInMonth; d += 1) {
          const cur = new Date(Date.UTC(year, month - 1, d));
          if (cur < fromDate || cur > toDate) continue;
          if (byDay.has(d)) continue;
          byDay.set(d, {
            day: d,
            date: `${year}-${pad(month)}-${pad(d)}`,
            status: "Holiday",
            note: holidayTitle,
          });
        }
      }

      const dayList = Array.from(byDay.values()).sort((a, b) => a.day - b.day);
      const late = dayList.filter((d) => d.status === "Late").length;
      const present = dayList.filter((d) => d.status === "Present" || d.status === "Late").length;
      const absent = dayList.filter((d) => d.status === "Absent").length;
      const leave = dayList.filter((d) => d.status === "Leave" || d.status === "On Leave").length;
      const halfDay = dayList.filter((d) => d.status === "Half Day").length;
      const holiday = dayList.filter((d) => d.status === "Holiday").length;
      const totalMarked = present + absent + leave + halfDay;
      const percentage = totalMarked > 0 ? Number((((present + halfDay * 0.5) / totalMarked) * 100).toFixed(1)) : 0;

      // Year-to-date summary
      const ytdByDate = new Map();
      for (const r of ytdRecords) {
        const ymd = extractYmd(r.date);
        if (!ymd || ymd.y !== year) continue;
        ytdByDate.set(`${ymd.y}-${pad(ymd.m)}-${pad(ymd.d)}`, r.status || "");
      }
      const ytdStatuses = Array.from(ytdByDate.values());
      const ytdPresent = ytdStatuses.filter((s) => s === "Present" || s === "Late").length;
      const ytdAbsent = ytdStatuses.filter((s) => s === "Absent").length;
      const ytdHalfDay = ytdStatuses.filter((s) => s === "Half Day").length;
      const ytdTotalMarked = ytdStatuses.filter((s) => Boolean(s) && s !== "Holiday").length;
      const ytdPercentage = ytdTotalMarked > 0 ? Number((((ytdPresent + ytdHalfDay * 0.5) / ytdTotalMarked) * 100).toFixed(1)) : 0;

      const studentName = admission
        ? `${admission.firstName || ""} ${admission.lastName || ""}`.trim()
        : studentDoc?.name || req.user?.name || req.user?.username || "Student";
      const classBase = admission?.class?.class_text || studentDoc?.student_class?.class_text || "";
      const classLabel = classBase ? `${classBase}${admission?.section ? ` - ${admission.section}` : ""}` : "";

      return res.status(200).json({
        success: true,
        data: {
          month,
          year,
          student: {
            name: studentName,
            className: classLabel,
            admissionNo: admission?.admissionNo || "",
            rollNumber: admission?.rollNumber || studentDoc?.roll_number || "",
          },
          records: dayList,
          summary: { present, absent, leave, halfDay, late, holiday, totalMarked, percentage },
          ytd: { present: ytdPresent, absent: ytdAbsent, halfDay: ytdHalfDay, totalMarked: ytdTotalMarked, percentage: ytdPercentage },
        },
      });
    } catch (error) {
      console.error("getMyMonthlyAttendance error:", error);
      return res.status(500).json({ success: false, message: "Unable to load monthly attendance." });
    }
  },
};
