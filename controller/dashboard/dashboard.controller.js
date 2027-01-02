const mongoose = require("mongoose");

// Import Models
const Dashboard = require("../../model/dashboard/dashboard.model");
const StudentAdmission = require("../../model/studentInformation/studentAdmission.model");
const { compareByRollAsc, sortByRollAsc } = require("../../utils/studentRollSort");
const Teacher = require("../../model/role/teacher.model");
const Attendance = require("../../model/attendance.model");
const FeePayment = require("../../model/feeCollections/feePayment.model");
const FeeCollection = require("../../model/feeCollections/feeCollection.model");
const StudentFeeReceipt = require("../../model/studentFee/studentFeeReceipt.model");
const Complaint = require("../../model/frontOffice/complaint.model");
const LibraryBook = require("../../model/library.model");
const LibraryResource = require("../../model/libraryResource.model");
const TransportRoute = require("../../model/transport.model");
const Leave = require("../../model/leave.model");
const BookIssue = require("../../model/bookIssue.model");
const Examination = require("../../model/examination.model");
const { ExamSchedule } = require("../../model/exam/exam.models");
const Event = require("../../model/event.model");
const Communication = require("../../model/communication.model");
const HumanResource = require("../../model/humanResource.model");
const AcademicClass = require("../../model/class.model");
const Section = require("../../model/section.model");
const Subject = require("../../model/subject.model");
const ClassTeacher = require("../../model/classTeacher.model");
const Period = require("../../model/period.model");
const StudentTimetable = require("../../model/studentTimetable.model");
const TimetableResource = require("../../model/timetableResource.model");
const ChangeArrangement = require("../../model/changeArrangement.model");
const Homework = require("../../model/homework.model");
const HomeworkSubmission = require("../../model/homeworkSubmission.model");
const LeaveResource = require("../../model/leaveResource.model");
const OnlineClassResource = require("../../model/onlineClassResource.model");
const StudyMaterial = require("../../model/studyMaterial.model");
const AcademicContentResource = require("../../model/academicContentResource.model");
const BehaviourResource = require("../../model/behaviourResource.model");
const MasterConfiguration = require("../../model/masterConfiguration.model");
const Notice = require("../../model/notice.model");
const School = require("../../model/role/school.model");
const ViceAdmin = require("../../model/role/viceAdmin.model");
const Accountant = require("../../model/role/accountant.model");
const Receptionist = require("../../model/role/receptionist.model");
const Librarian = require("../../model/role/librarian.model");
const Student = require("../../model/role/student.model");
const Parent = require("../../model/role/parent.model");

// Cache duration in milliseconds (5 minutes)
const CACHE_DURATION = 5 * 60 * 1000;

const getTodayDateString = () => {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
};

const toDateKey = (value) => {
  if (!value) return "";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    return value.slice(0, 10);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

const formatScheduleExamName = (examName = "", examType = "", className = "") => {
  let base = String(examName || examType || "Exam").trim();
  const cls = String(className || "").trim();
  if (cls) {
    const escaped = cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    base = base
      .replace(new RegExp(`^${escaped}\\s*[-–:]\\s*`, "i"), "")
      .replace(new RegExp(`\\s*[-–:]\\s*${escaped}$`, "i"), "")
      .trim();
  }
  return base || String(examType || examName || "Exam").trim();
};

const buildUpcomingExamsFromSchedules = (schedules = [], todayDateKey = getTodayDateString(), limit = 100) => {
  const items = [];
  schedules.forEach((schedule) => {
    const className = String(schedule.className || "").trim();
    const section = String(schedule.section || "").trim();
    const examType = String(schedule.examType || "").trim();
    const examName = formatScheduleExamName(schedule.examName, examType, className);
    const subjects = Array.isArray(schedule.subjects) ? schedule.subjects : [];

    if (subjects.length > 0) {
      subjects.forEach((subj) => {
        const dateKey = toDateKey(subj?.date || schedule.startDate);
        if (!dateKey || dateKey < todayDateKey) return;
        items.push({
          scheduleId: String(schedule._id),
          examName,
          examType,
          date: new Date(`${dateKey}T00:00:00.000Z`),
          dateKey,
          class: className,
          section,
          subject: String(subj?.subjectName || "").trim(),
          startTime: String(subj?.startTime || "").trim(),
          endTime: String(subj?.endTime || "").trim(),
        });
      });
    } else {
      const dateKey = toDateKey(schedule.startDate || schedule.endDate);
      if (!dateKey || dateKey < todayDateKey) return;
      items.push({
        scheduleId: String(schedule._id),
        examName,
        examType,
        date: new Date(`${dateKey}T00:00:00.000Z`),
        dateKey,
        class: className,
        section,
        subject: "",
        startTime: "",
        endTime: "",
      });
    }
  });

  items.sort((a, b) =>
    a.dateKey.localeCompare(b.dateKey) ||
    a.startTime.localeCompare(b.startTime) ||
    a.class.localeCompare(b.class) ||
    a.subject.localeCompare(b.subject)
  );

  return items.slice(0, limit).map(({ dateKey, ...rest }) => rest);
};

async function fetchUpcomingExamSchedules(schoolId, limit = 10) {
  const schedules = await ExamSchedule.find({
    school: schoolId,
    status: { $nin: ["Inactive", "Completed", "Draft"] },
  })
    .select("_id examName examType className section startDate endDate subjects status")
    .lean();

  return buildUpcomingExamsFromSchedules(schedules, getTodayDateString(), limit);
}

const buildUpcomingEvents = (schoolEvents = [], communicationEvents = [], todayDateKey = getTodayDateString(), limit = 10) => {
  const items = [];

  schoolEvents.forEach((ev) => {
    const startKey = toDateKey(ev.date);
    const endKey = toDateKey(ev.endDate) || startKey;
    const effectiveKey = startKey && startKey >= todayDateKey
      ? startKey
      : endKey && endKey >= todayDateKey
        ? todayDateKey
        : "";
    if (!effectiveKey) return;
    items.push({
      eventId: String(ev._id),
      title: String(ev.title || "Event").trim(),
      date: new Date(`${effectiveKey}T00:00:00.000Z`),
      dateKey: effectiveKey,
      type: String(ev.category || "Event").trim(),
      location: String(ev.location || "").trim(),
      startTime: String(ev.time || "").trim(),
      endTime: "",
    });
  });

  communicationEvents.forEach((record) => {
    const data = record.data || {};
    const startKey = toDateKey(data.fromDate);
    const endKey = toDateKey(data.toDate) || startKey;
    const effectiveKey = startKey && startKey >= todayDateKey
      ? startKey
      : endKey && endKey >= todayDateKey
        ? todayDateKey
        : "";
    if (!effectiveKey) return;
    items.push({
      eventId: String(record._id),
      title: String(data.eventName || data.title || "Event").trim(),
      date: new Date(`${effectiveKey}T00:00:00.000Z`),
      dateKey: effectiveKey,
      type: String(data.eventType || data.category || "Event").trim(),
      location: String(data.location || data.venue || "").trim(),
      startTime: String(data.startTime || "").trim(),
      endTime: String(data.endTime || "").trim(),
    });
  });

  items.sort((a, b) =>
    a.dateKey.localeCompare(b.dateKey) ||
    a.startTime.localeCompare(b.startTime) ||
    a.title.localeCompare(b.title)
  );

  return items.slice(0, limit).map(({ dateKey, ...rest }) => rest);
};

const isLeapYear = (year) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

const buildUpcomingBirthdays = (students = [], todayDateKey = getTodayDateString(), limit = 10) => {
  const [ty, tm, td] = todayDateKey.split("-").map(Number);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  const items = [];

  students.forEach((student) => {
    const dobKey = toDateKey(student.dateOfBirth);
    if (!dobKey) return;
    const [, bm, bd] = dobKey.split("-").map(Number);
    if (!bm || !bd) return;

    const resolveYearDate = (year) => {
      const day = bm === 2 && bd === 29 && !isLeapYear(year) ? 28 : bd;
      return Date.UTC(year, bm - 1, day);
    };

    let nextUtc = resolveYearDate(ty);
    if (nextUtc < todayUtc) {
      nextUtc = resolveYearDate(ty + 1);
    }
    const nextDate = new Date(nextUtc);
    const dateKey = `${nextDate.getUTCFullYear()}-${String(nextDate.getUTCMonth() + 1).padStart(2, "0")}-${String(nextDate.getUTCDate()).padStart(2, "0")}`;
    const name = [student.firstName, student.lastName].filter(Boolean).join(" ").trim() || "Student";
    const className = String(student.class?.class_text || student.class?.name || "").trim();
    const section = String(student.section || "").trim();

    items.push({
      studentId: String(student._id),
      name,
      rollNumber: String(student.rollNumber || "").trim(),
      class: className,
      section,
      photo: String(student.photo || "").trim(),
      date: new Date(`${dateKey}T00:00:00.000Z`),
      isToday: nextUtc === todayUtc,
      daysAway: Math.round((nextUtc - todayUtc) / 86400000),
    });
  });

  items.sort((a, b) => a.daysAway - b.daysAway || compareByRollAsc(a, b));
  return items.slice(0, limit).map(({ daysAway, ...rest }) => rest);
};

const DEFAULT_WORKING_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const splitFullName = (fullName = "") => {
  const parts = String(fullName || "").trim().split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0] || "",
    lastName: parts.slice(1).join(" ") || "",
  };
};

const resolveRoleModelByRole = (role = "") => {
  const r = String(role || "").trim().toUpperCase();
  if (r === "SCHOOL") return School;
  if (r === "TEACHER") return Teacher;
  if (r === "VICEADMIN" || r === "VICE_ADMIN") return ViceAdmin;
  if (r === "ACCOUNTANT") return Accountant;
  if (r === "RECEPTIONIST") return Receptionist;
  if (r === "LIBRARIAN") return Librarian;
  if (r === "STUDENT") return Student;
  if (r === "PARENT") return Parent;
  return null;
};

const toValidObjectIds = (ids = []) =>
  [...new Set(ids.map((id) => String(id || "").trim()).filter((id) => mongoose.Types.ObjectId.isValid(id)))]
    .map((id) => new mongoose.Types.ObjectId(id));

const resolveStaffIdentity = async (req) => {
  const schoolId = req.user?.schoolId || req.user?.school || req.user?.id || null;
  const userId = req.user?.id || req.user?._id || null;
  const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
  const Model = resolveRoleModelByRole(req.user?.role);

  const [userDoc, schoolDoc, hrStaffRecords, teacherRecords] = await Promise.all([
    Model && userId ? Model.findById(userId).select("-password").lean().catch(() => null) : Promise.resolve(null),
    schoolId
      ? School.findById(schoolId)
          .select("school_name owner_name email phone address city state school_image")
          .lean()
          .catch(() => null)
      : Promise.resolve(null),
    schoolId
      ? HumanResource.find({
          school: schoolId,
          resource: { $in: ["add-staff", "manage-staff"] },
        })
          .lean()
          .catch(() => [])
      : Promise.resolve([]),
    schoolId
      ? Teacher.find({ school: schoolId })
          .select("_id name email qualification gender teacher_image")
          .lean()
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const userEmails = new Set(
    [userDoc?.email, req.user?.email]
      .map((v) => String(v || "").trim().toLowerCase())
      .filter(Boolean)
  );
  const userUsernames = new Set(
    [userDoc?.username, req.user?.username]
      .map((v) => String(v || "").trim().toLowerCase())
      .filter(Boolean)
  );
  const initialNames = new Set(
    [userDoc?.owner_name, userDoc?.name, req.user?.owner_name, req.user?.name, req.user?.username]
      .map((v) => String(v || "").trim().toLowerCase())
      .filter(Boolean)
  );

  const staffDoc = hrStaffRecords.find((s) => {
    const d = s.data || {};
    if (userId && String(s._id) === String(userId)) return true;
    const sEmail = String(d.email || "").trim().toLowerCase();
    const sUsername = String(d.username || "").trim().toLowerCase();
    const sName = String(d.name || `${d.firstName || ""} ${d.lastName || ""}`.trim()).trim().toLowerCase();
    if (sEmail && userEmails.has(sEmail)) return true;
    if (sUsername && userUsernames.has(sUsername)) return true;
    if (sName && initialNames.has(sName)) return true;
    return false;
  }) || null;

  const staffData = staffDoc?.data || {};
  const allEmails = new Set(
    [...userEmails, String(staffData.email || "").trim().toLowerCase()].filter(Boolean)
  );
  const candidateNamesLowerSet = new Set(
    [
      ...initialNames,
      String(staffData.name || "").trim().toLowerCase(),
      String(`${staffData.firstName || ""} ${staffData.lastName || ""}`.trim()).toLowerCase(),
    ].filter(Boolean)
  );

  const teacherDoc = teacherRecords.find((t) => {
    if (userId && String(t._id) === String(userId)) return true;
    if (staffDoc && String(t._id) === String(staffDoc._id)) return true;
    const tEmail = String(t.email || "").trim().toLowerCase();
    const tName = String(t.name || "").trim().toLowerCase();
    if (tEmail && allEmails.has(tEmail)) return true;
    if (tName && candidateNamesLowerSet.has(tName)) return true;
    return false;
  }) || null;

  if (teacherDoc?.name) {
    candidateNamesLowerSet.add(String(teacherDoc.name).trim().toLowerCase());
  }

  const candidateIds = [
    ...new Set(
      [userId, staffDoc?._id, teacherDoc?._id]
        .map((id) => String(id || "").trim())
        .filter(Boolean)
    ),
  ];
  const candidateObjectIds = toValidObjectIds(candidateIds);
  const candidateNamesLower = [...candidateNamesLowerSet];

  const displayName =
    userDoc?.owner_name ||
    userDoc?.name ||
    staffData.name ||
    `${staffData.firstName || ""} ${staffData.lastName || ""}`.trim() ||
    teacherDoc?.name ||
    req.user?.owner_name ||
    req.user?.name ||
    req.user?.username ||
    "";
  const fallbackName = splitFullName(displayName);
  const firstName =
    staffData.firstName ||
    (staffData.name ? splitFullName(staffData.name).firstName : fallbackName.firstName) ||
    "";
  const lastName =
    staffData.lastName ||
    (staffData.name ? splitFullName(staffData.name).lastName : fallbackName.lastName) ||
    "";
  const fullName = `${firstName} ${lastName}`.trim() || displayName;

  const firstRbacRole = Array.isArray(req.user?.rbacRoleKeys)
    ? req.user.rbacRoleKeys.find((k) => k && k !== "super_admin")
    : null;
  const resolvedRole =
    staffData.staffRole ||
    req.user?.staffRole ||
    firstRbacRole ||
    req.user?.role ||
    "STAFF";
  const designation =
    staffData.designation ||
    staffData.staffRole ||
    userDoc?.qualification ||
    teacherDoc?.qualification ||
    req.user?.staffRole ||
    (firstRbacRole ? firstRbacRole.replace(/_/g, " ") : "") ||
    req.user?.role ||
    "";
  const email = userDoc?.email || staffData.email || teacherDoc?.email || req.user?.email || "";
  const phone = staffData.phone || staffData.contactNumber || staffData.mobile || userDoc?.phone || "";
  const department = staffData.department || userDoc?.department || "";
  const qualification = staffData.qualification || userDoc?.qualification || teacherDoc?.qualification || "";
  const employeeCode = staffData.employeeId || staffData.empCode || staffData.employeeCode || staffData.staffId || "";
  const joiningDate = staffData.joiningDate || staffData.dateOfJoining || "";
  const image_url =
    userDoc?.school_image ||
    userDoc?.teacher_image ||
    teacherDoc?.teacher_image ||
    userDoc?.accountant_image ||
    userDoc?.librarian_image ||
    userDoc?.receptionist_image ||
    staffData.image ||
    staffData.photo ||
    "";
  const school_name = schoolDoc?.school_name || req.user?.school_name || "";
  const school_image = schoolDoc?.school_image || "";

  const rbacRoleKeysStr = Array.isArray(req.user?.rbacRoleKeys) ? req.user.rbacRoleKeys.join(" ") : "";
  const isTeacherRole =
    roleUpper === "TEACHER" ||
    Boolean(teacherDoc && roleUpper !== "SCHOOL") ||
    /(teacher|hod|academic_coordinator|academic coordinator|principal|vice_principal|vice principal)/i.test(
      `${resolvedRole} ${designation} ${rbacRoleKeysStr}`
    );

  return {
    schoolId,
    userId,
    roleUpper,
    userDoc,
    schoolDoc,
    staffDoc,
    teacherDoc,
    candidateIds,
    candidateObjectIds,
    candidateNamesLower,
    isTeacherRole,
    profile: {
      firstName,
      lastName,
      fullName,
      email,
      phone,
      role: String(resolvedRole).replace(/_/g, " ").toUpperCase(),
      designation,
      department,
      qualification,
      employeeCode,
      joiningDate,
      school_name,
      school_image,
      image_url,
      isTeacherRole,
    },
  };
};

module.exports = {
  /**
   * Get Dashboard Statistics
   * Returns comprehensive dashboard data for school admin
   * Uses cache if available and fresh, otherwise computes fresh data
   */
  getDashboardStats: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;

      // Check if cached data exists and is fresh
      const cachedData = await Dashboard.findOne({ school: schoolId });
      const now = Date.now();

      if (cachedData && now - cachedData.lastUpdated.getTime() < CACHE_DURATION) {
        // Return cached data
        return res.status(200).json({
          success: true,
          data: formatDashboardResponse(cachedData),
          cached: true,
          lastUpdated: cachedData.lastUpdated,
        });
      }

      // Compute fresh data
      const dashboardData = await computeDashboardStats(schoolId);

      // Update or create cache
      await Dashboard.findOneAndUpdate(
        { school: schoolId },
        {
          ...dashboardData,
          lastUpdated: new Date(),
        },
        { upsert: true, new: true }
      );

      // Return computed data
      res.status(200).json({
        success: true,
        data: formatDashboardResponse(dashboardData),
        cached: false,
        lastUpdated: new Date(),
      });
    } catch (error) {
      console.error("Error in getDashboardStats:", error);
      res.status(500).json({
        success: false,
        message: "Server Error in Getting Dashboard Stats. Try later",
      });
    }
  },

  /**
   * Refresh Dashboard Cache
   * Manually triggers cache refresh and returns fresh data
   */
  refreshDashboardCache: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;

      // Compute fresh data
      const dashboardData = await computeDashboardStats(schoolId);

      // Update cache
      const updatedCache = await Dashboard.findOneAndUpdate(
        { school: schoolId },
        {
          ...dashboardData,
          lastUpdated: new Date(),
        },
        { upsert: true, new: true }
      );

      res.status(200).json({
        success: true,
        message: "Dashboard cache refreshed successfully",
        data: formatDashboardResponse(updatedCache),
      });
    } catch (error) {
      console.error("Error in refreshDashboardCache:", error);
      res.status(500).json({
        success: false,
        message: "Server Error in Refreshing Dashboard Cache. Try later",
      });
    }
  },

  /**
   * Get Weekly Attendance Trends
   * Returns last 7 days attendance data for chart
   */
  getWeeklyAttendance: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const days = parseInt(req.query.days) || 7;

      const startDate = new Date();
      startDate.setDate(startDate.getDate() - days);
      startDate.setHours(0, 0, 0, 0);

      const attendanceTrends = await Attendance.aggregate([
        {
          $match: {
            school: new mongoose.Types.ObjectId(schoolId),
            date: { $gte: startDate },
          },
        },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m-%d", date: "$date" } },
            present: {
              $sum: { $cond: [{ $eq: ["$status", "Present"] }, 1, 0] },
            },
            absent: {
              $sum: { $cond: [{ $eq: ["$status", "Absent"] }, 1, 0] },
            },
          },
        },
        { $sort: { _id: 1 } },
      ]);

      res.status(200).json({
        success: true,
        data: attendanceTrends,
      });
    } catch (error) {
      console.error("Error in getWeeklyAttendance:", error);
      res.status(500).json({
        success: false,
        message: "Server Error in Getting Weekly Attendance. Try later",
      });
    }
  },

  /**
   * Get Today's Birthdays
   * Returns list of students with birthdays today
   */
  getTodayBirthdays: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const today = new Date();

      const birthdays = await StudentAdmission.find({
        school: schoolId,
        status: "Active",
        $expr: {
          $and: [
            { $eq: [{ $dayOfMonth: "$dateOfBirth" }, today.getDate()] },
            { $eq: [{ $month: "$dateOfBirth" }, today.getMonth() + 1] },
          ],
        },
      })
        .populate("class", "name")
        .select("firstName lastName rollNumber photo class")
        .lean();

      res.status(200).json({
        success: true,
        data: sortByRollAsc(birthdays).slice(0, 10),
      });
    } catch (error) {
      console.error("Error in getTodayBirthdays:", error);
      res.status(500).json({
        success: false,
        message: "Server Error in Getting Today's Birthdays. Try later",
      });
    }
  },

  /**
   * Get Upcoming Exams
   * Returns list of upcoming scheduled exams from ExamSchedule
   */
  getUpcomingExams: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const exams = await fetchUpcomingExamSchedules(schoolId, 10);

      res.status(200).json({
        success: true,
        data: exams,
      });
    } catch (error) {
      console.error("Error in getUpcomingExams:", error);
      res.status(500).json({
        success: false,
        message: "Server Error in Getting Upcoming Exams. Try later",
      });
    }
  },

  /**
   * Get Staff Dashboard Data
   * Returns basic staff information for any staff role
   * Uses same logic as My Profile for consistency
   */
  getStaffDashboard: async (req, res) => {
    try {
      const StudentAdmissionModel = require("../../model/studentInformation/studentAdmission.model");
      const identity = await resolveStaffIdentity(req);
      const { schoolId: school, userId, roleUpper, userDoc, schoolDoc, profile } = identity;

      if (roleUpper === "STUDENT" || roleUpper === "PARENT") {
        const admissionFilter =
          roleUpper === "STUDENT"
            ? { school, studentUser: userId }
            : { school, parentUser: userId };
        const admissionDoc = await StudentAdmissionModel.findOne(admissionFilter)
          .populate("class", "class_text")
          .lean();

        const studentFullName = admissionDoc
          ? `${admissionDoc.firstName || ""} ${admissionDoc.lastName || ""}`.trim()
          : "";
        const rawName =
          userDoc?.name ||
          studentFullName ||
          req.user?.name ||
          req.user?.username ||
          (roleUpper === "STUDENT" ? "Student" : "Parent");
        const nameParts = splitFullName(rawName);
        const classLabel = admissionDoc?.class?.class_text
          ? `${admissionDoc.class.class_text}${admissionDoc.section ? `-${admissionDoc.section}` : ""}`
          : "";
        const designation =
          roleUpper === "STUDENT"
            ? [classLabel ? `Class ${classLabel}` : "", admissionDoc?.admissionNo ? `Adm No: ${admissionDoc.admissionNo}` : ""]
                .filter(Boolean)
                .join(" • ") || "STUDENT"
            : [studentFullName ? `Parent of ${studentFullName}` : "PARENT", classLabel ? `Class ${classLabel}` : ""]
                .filter(Boolean)
                .join(" • ");

        return res.status(200).json({
          success: true,
          data: {
            user: {
              firstName: nameParts.firstName || rawName,
              lastName: nameParts.lastName,
              email: userDoc?.email || req.user?.email || "",
              phone: admissionDoc?.mobileNumber || userDoc?.phone || userDoc?.guardian_phone || "",
              role: roleUpper,
              designation,
              school_name: schoolDoc?.school_name || req.user?.school_name || "",
              school_image: schoolDoc?.school_image || "",
              image_url: admissionDoc?.photo || userDoc?.student_image || "",
              isTeacherRole: false,
              studentDetails: admissionDoc
                ? {
                    name: studentFullName,
                    admissionNo: admissionDoc.admissionNo || "",
                    className: classLabel,
                    rollNumber: admissionDoc.rollNumber || "",
                    fatherName: admissionDoc.fatherName || "",
                    studentStatus: admissionDoc.studentStatus || "",
                    session: admissionDoc.admissionSession || "",
                  }
                : null,
            },
          },
        });
      }

      if (!profile.firstName && !profile.lastName) {
        return res.status(404).json({
          success: false,
          message: "Staff member not found",
        });
      }

      res.status(200).json({
        success: true,
        data: { user: profile },
      });
    } catch (error) {
      console.error("Error in getStaffDashboard:", error);
      res.status(500).json({
        success: false,
        message: "Server Error in Getting Staff Dashboard. Try later",
      });
    }
  },

  /**
   * Get Consolidated Staff & Teacher Overview Data
   * Fetches classes, timetable, substitutions, student attendance, homework, exams, leaves, live classes, and birthdays
   */
  getStaffOverview: async (req, res) => {
    try {
      const identity = await resolveStaffIdentity(req);
      const {
        schoolId,
        roleUpper,
        candidateIds,
        candidateObjectIds,
        candidateNamesLower,
        isTeacherRole,
      } = identity;

      if (!schoolId) {
        return res.status(403).json({ success: false, message: "School context is required" });
      }

      const now = new Date();
      const todayDateKey = getTodayDateString();
      const todayDay = WEEKDAY_NAMES[now.getDay()];
      const todayStart = new Date(now);
      todayStart.setHours(0, 0, 0, 0);
      const tomorrowStart = new Date(todayStart);
      tomorrowStart.setDate(tomorrowStart.getDate() + 1);
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      const candidateIdSet = new Set(candidateIds);
      const candidateNameSet = new Set(candidateNamesLower);

      const parseMinutes = (timeStr = "") => {
        const m = String(timeStr || "").trim().match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
        if (!m) return 9999;
        let h = Number(m[1]);
        const min = Number(m[2]);
        const mer = (m[3] || "").toUpperCase();
        if (mer === "PM" && h < 12) h += 12;
        if (mer === "AM" && h === 12) h = 0;
        return h * 60 + min;
      };

      const isStudentOrParent = roleUpper === "STUDENT" || roleUpper === "PARENT";

      const [
        activeSessionDoc,
        timetableConfigDoc,
        generatedTimetableDoc,
        periods,
        classTeacherDocs,
        academicClassDocs,
        savedTimetableSlots,
        substitutionDocs,
        allSchoolClassesCount,
        allSchoolStudentsCount,
        rawUpcomingExamSchedules,
        legacyUpcomingExams,
        leaveResourceDocs,
        leavePolicyDocs,
        legacyLeaveDocs,
        onlineClassDocs,
        studyMaterialCount,
        academicContentCount,
        behaviourLogsThisMonth,
      ] = await Promise.all([
        MasterConfiguration.findOne({
          school: schoolId,
          module: { $in: ["session", "academic-session"] },
          active: { $ne: false },
        })
          .sort({ isDefault: -1, createdAt: -1 })
          .lean()
          .catch(() => null),
        TimetableResource.findOne({
          school: schoolId,
          resource: "configurations",
          status: "Active",
        })
          .sort({ createdAt: -1 })
          .lean()
          .catch(() => null),
        TimetableResource.findOne({
          school: schoolId,
          resource: "generate",
          status: "Active",
        })
          .sort({ createdAt: -1 })
          .lean()
          .catch(() => null),
        Period.find({ school: schoolId, status: "Active" })
          .sort({ createdAt: 1 })
          .lean()
          .catch(() => []),
        !isStudentOrParent && candidateObjectIds.length
          ? ClassTeacher.find({
              school: schoolId,
              teacher: { $in: candidateObjectIds },
              status: "Active",
            })
              .populate("class", "class_text class_num")
              .populate("sections", "name")
              .lean()
              .catch(() => [])
          : Promise.resolve([]),
        !isStudentOrParent && candidateObjectIds.length
          ? AcademicClass.find({
              school: schoolId,
              active: { $ne: false },
              $or: [
                { attendee: { $in: candidateObjectIds } },
                { "asignSubTeach.teacher": { $in: candidateObjectIds } },
              ],
            })
              .populate("section", "name")
              .populate("asignSubTeach.subject", "subject_name")
              .lean()
              .catch(() => [])
          : Promise.resolve([]),
        !isStudentOrParent && candidateObjectIds.length
          ? StudentTimetable.find({
              school: schoolId,
              teacher: { $in: candidateObjectIds },
            })
              .populate("period", "period startTime endTime")
              .populate("subject", "subject_name")
              .populate("class", "class_text class_num")
              .populate("section", "name")
              .lean()
              .catch(() => [])
          : Promise.resolve([]),
        !isStudentOrParent && candidateObjectIds.length
          ? ChangeArrangement.find({
              school: schoolId,
              date: todayDateKey,
              status: "Active",
              assignTeacher: { $in: candidateObjectIds },
            })
              .populate("class", "class_text")
              .populate("sections", "name")
              .populate("absentTeacher", "name")
              .lean()
              .catch(() => [])
          : Promise.resolve([]),
        AcademicClass.countDocuments({ school: schoolId, active: { $ne: false } }).catch(() => 0),
        StudentAdmission.countDocuments({
          school: schoolId,
          status: "Active",
          isDisabled: { $ne: true },
        }).catch(() => 0),
        fetchUpcomingExamSchedules(schoolId, 20).catch(() => []),
        Examination.find({ school: schoolId })
          .populate("class", "class_text")
          .populate("subject", "subject_name")
          .lean()
          .catch(() => []),
        !isStudentOrParent
          ? LeaveResource.find({
              school: schoolId,
              resource: { $in: ["apply-staff", "staff-requests"] },
            })
              .sort({ createdAt: -1 })
              .lean()
              .catch(() => [])
          : Promise.resolve([]),
        !isStudentOrParent
          ? LeaveResource.find({
              school: schoolId,
              resource: "define-policy",
              status: "Active",
            })
              .lean()
              .catch(() => [])
          : Promise.resolve([]),
        !isStudentOrParent && candidateObjectIds.length
          ? Leave.find({
              school: schoolId,
              applicant_type: "Teacher",
              applicant: { $in: candidateObjectIds },
            })
              .sort({ createdAt: -1 })
              .lean()
              .catch(() => [])
          : Promise.resolve([]),
        OnlineClassResource.find({
          school: schoolId,
          resource: "live-class",
          status: "Active",
        })
          .sort({ createdAt: -1 })
          .lean()
          .catch(() => []),
        !isStudentOrParent && candidateObjectIds.length
          ? StudyMaterial.countDocuments({
              school: schoolId,
              teacher: { $in: candidateObjectIds },
              status: "Active",
            }).catch(() => 0)
          : Promise.resolve(0),
        !isStudentOrParent && candidateObjectIds.length
          ? AcademicContentResource.countDocuments({
              school: schoolId,
              resource: "upload-content",
              createdBy: { $in: candidateObjectIds },
              status: "Active",
            }).catch(() => 0)
          : Promise.resolve(0),
        !isStudentOrParent && candidateObjectIds.length
          ? BehaviourResource.countDocuments({
              school: schoolId,
              resource: "quick-log",
              createdBy: { $in: candidateObjectIds },
              createdAt: { $gte: monthStart },
            }).catch(() => 0)
          : Promise.resolve(0),
      ]);

      const activeSession = String(
        activeSessionDoc?.data?.sessionName ||
          activeSessionDoc?.data?.name ||
          activeSessionDoc?.name ||
          ""
      ).trim();

      // Working days configuration
      const configuredDays = timetableConfigDoc?.data?.workingDays;
      const workingDays =
        Array.isArray(configuredDays) && configuredDays.length > 0
          ? configuredDays
          : DEFAULT_WORKING_DAYS;

      // Normalize timetable slots (saved + generated deduplicated)
      const normalizedSavedSlots = savedTimetableSlots.map((slot) => ({
        _id: String(slot._id),
        day: String(slot.day || "").trim(),
        periodId: String(slot.period?._id || slot.period || ""),
        periodLabel: String(slot.period?.period || "Period").trim(),
        startTime: String(slot.period?.startTime || "").trim(),
        endTime: String(slot.period?.endTime || "").trim(),
        subject: String(slot.subject?.subject_name || "Subject").trim(),
        classId: slot.class?._id ? String(slot.class._id) : "",
        className: String(slot.class?.class_text || "").trim(),
        sectionName: String(slot.section?.name || "").trim(),
        isSubstitution: false,
        coveringFor: "",
      }));

      const savedCellKeys = new Set(
        normalizedSavedSlots.map((s) => `${s.periodId}-${s.day.toLowerCase()}`)
      );

      const generatedSlots = (generatedTimetableDoc?.data?.schedule || []).flatMap((classSchedule) =>
        (classSchedule.slots || [])
          .filter((slot) => {
            const tId = String(slot.teacherId || "").trim();
            const tName = String(slot.teacherName || "").trim().toLowerCase();
            return (tId && candidateIdSet.has(tId)) || (tName && candidateNameSet.has(tName));
          })
          .map((slot) => {
            const period = periods[Number(slot.period) - 1] || null;
            const periodId = period ? String(period._id) : `gen-${slot.period}`;
            const day = String(slot.day || "").trim();
            if (savedCellKeys.has(`${periodId}-${day.toLowerCase()}`)) return null;
            return {
              _id: `${classSchedule.classId || "cls"}-${day}-${slot.period}`,
              day,
              periodId,
              periodLabel: period?.period || `Period ${slot.period}`,
              startTime: String(period?.startTime || slot.startTime || "").trim(),
              endTime: String(period?.endTime || slot.endTime || "").trim(),
              subject: String(slot.subjectName || "Subject").trim(),
              classId: classSchedule.classId ? String(classSchedule.classId) : "",
              className: String(slot.className || classSchedule.className || "").trim(),
              sectionName: String(slot.sectionName || classSchedule.sectionName || "").trim(),
              isSubstitution: false,
              coveringFor: "",
            };
          })
          .filter(Boolean)
      );

      const allSlots = [...normalizedSavedSlots, ...generatedSlots];
      const fullWeekSchedule = {};
      workingDays.forEach((day) => {
        const dayLower = String(day).toLowerCase();
        fullWeekSchedule[day] = allSlots
          .filter((slot) => slot.day.toLowerCase() === dayLower)
          .sort((a, b) => parseMinutes(a.startTime) - parseMinutes(b.startTime) || a.periodLabel.localeCompare(b.periodLabel));
      });

      const substitutionSlots = substitutionDocs.map((arr) => ({
        _id: `sub-${arr._id}`,
        day: todayDay,
        periodId: `sub-${arr._id}`,
        periodLabel: "Sub",
        startTime: "",
        endTime: "",
        subject: "Arrangement",
        classId: arr.class?._id ? String(arr.class._id) : "",
        className: String(arr.class?.class_text || "").trim(),
        sectionName: (arr.sections || []).map((sec) => sec?.name).filter(Boolean).join(", "),
        isSubstitution: true,
        coveringFor: String(arr.absentTeacher?.name || "Absent Teacher").trim(),
      }));

      const todayMatchingKey = Object.keys(fullWeekSchedule).find(
        (d) => d.toLowerCase() === todayDay.toLowerCase()
      );
      const todaySchedule = [
        ...(todayMatchingKey ? fullWeekSchedule[todayMatchingKey] : []),
        ...substitutionSlots,
      ];
      const weeklyPeriodsCount = allSlots.length;

      // Merge assigned classes across ClassTeacher, AcademicClass, and Timetable
      const classMap = new Map();
      const upsertAssignedClass = ({ classId, className, classNum = 999, sectionNames = [], isClassTeacher = false, subjects = [] }) => {
        const key = String(classId || "").trim();
        if (!key) return;
        const existing = classMap.get(key) || {
          classId: key,
          className: className || "Class",
          classNum,
          sections: new Set(),
          isClassTeacher: false,
          subjects: new Set(),
          studentCount: 0,
          presentToday: 0,
          absentToday: 0,
          lateToday: 0,
          halfDayToday: 0,
          markedToday: false,
          attendanceRate: 0,
        };
        if (className && existing.className === "Class") existing.className = className;
        if (Number.isFinite(classNum) && classNum < existing.classNum) existing.classNum = classNum;
        sectionNames.forEach((sec) => {
          const clean = String(sec || "").trim();
          if (clean) existing.sections.add(clean);
        });
        if (isClassTeacher) existing.isClassTeacher = true;
        subjects.forEach((subj) => {
          const clean = String(subj || "").trim();
          if (clean) existing.subjects.add(clean);
        });
        classMap.set(key, existing);
      };

      classTeacherDocs.forEach((ct) => {
        upsertAssignedClass({
          classId: ct.class?._id || ct.class,
          className: ct.class?.class_text || "",
          classNum: Number(ct.class?.class_num ?? 999),
          sectionNames: (ct.sections || []).map((s) => s?.name).filter(Boolean),
          isClassTeacher: true,
        });
      });

      academicClassDocs.forEach((cls) => {
        const isAttendee = cls.attendee && candidateIdSet.has(String(cls.attendee));
        const taughtSubjects = (cls.asignSubTeach || [])
          .filter((item) => item?.teacher && candidateIdSet.has(String(item.teacher)))
          .map((item) => item.subject?.subject_name)
          .filter(Boolean);
        upsertAssignedClass({
          classId: cls._id,
          className: cls.class_text || "",
          classNum: Number(cls.class_num ?? 999),
          sectionNames: cls.section?.name ? [cls.section.name] : [],
          isClassTeacher: Boolean(isAttendee),
          subjects: taughtSubjects,
        });
      });

      allSlots.forEach((slot) => {
        if (!slot.classId) return;
        upsertAssignedClass({
          classId: slot.classId,
          className: slot.className,
          sectionNames: slot.sectionName ? [slot.sectionName] : [],
          subjects: slot.subject && slot.subject !== "Subject" ? [slot.subject] : [],
        });
      });

      const assignedClassIds = toValidObjectIds([...classMap.keys()]);

      // Fetch students, today's student attendance, and homework in parallel
      const [myStudentsDocs, todayStudentAttendanceDocs, birthdayFallbackStudents, homeworkDocs] =
        await Promise.all([
          assignedClassIds.length
            ? StudentAdmission.find({
                school: schoolId,
                status: "Active",
                isDisabled: { $ne: true },
                class: { $in: assignedClassIds },
              })
                .select("_id firstName lastName rollNumber class section dateOfBirth photo")
                .populate("class", "class_text")
                .lean()
                .catch(() => [])
            : Promise.resolve([]),
          assignedClassIds.length
            ? Attendance.find({
                school: schoolId,
                class: { $in: assignedClassIds },
                date: { $gte: todayStart, $lt: tomorrowStart },
              })
                .select("class section status studentAdmission student")
                .lean()
                .catch(() => [])
            : Promise.resolve([]),
          assignedClassIds.length === 0
            ? StudentAdmission.find({
                school: schoolId,
                status: "Active",
                isDisabled: { $ne: true },
                dateOfBirth: { $ne: null },
              })
                .select("_id firstName lastName rollNumber class section dateOfBirth photo")
                .populate("class", "class_text")
                .limit(200)
                .lean()
                .catch(() => [])
            : Promise.resolve([]),
          !isStudentOrParent
            ? (() => {
                const orClauses = [];
                if (candidateObjectIds.length) orClauses.push({ teacher: { $in: candidateObjectIds } });
                if (assignedClassIds.length) orClauses.push({ class: { $in: assignedClassIds } });
                candidateNamesLower.forEach((n) => {
                  const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                  orClauses.push({ assignedByName: { $regex: `^${escaped}$`, $options: "i" } });
                });
                if (!orClauses.length) return Promise.resolve([]);
                return Homework.find({
                  school: schoolId,
                  $or: orClauses,
                })
                  .populate("class", "class_text")
                  .populate("section", "name")
                  .populate("subject", "subject_name")
                  .sort({ homework_date: -1, createdAt: -1 })
                  .limit(25)
                  .lean()
                  .catch(() => []);
              })()
            : Promise.resolve([]),
        ]);

      // Count students & attendance per assigned class (respecting section filter if assigned)
      myStudentsDocs.forEach((student) => {
        const cId = String(student.class?._id || student.class || "");
        const entry = classMap.get(cId);
        if (!entry) return;
        const secName = String(student.section || "").trim();
        if (entry.sections.size > 0 && secName) {
          const hasMatch = [...entry.sections].some((s) => s.toLowerCase() === secName.toLowerCase());
          if (!hasMatch) return;
        }
        entry.studentCount += 1;
      });

      let totalAttPresent = 0;
      let totalAttAbsent = 0;
      let totalAttLate = 0;
      let totalAttHalfDay = 0;

      todayStudentAttendanceDocs.forEach((att) => {
        const cId = String(att.class || "");
        const entry = classMap.get(cId);
        if (!entry) return;
        const secName = String(att.section || "").trim();
        if (entry.sections.size > 0 && secName) {
          const hasMatch = [...entry.sections].some((s) => s.toLowerCase() === secName.toLowerCase());
          if (!hasMatch) return;
        }
        const st = String(att.status || "").trim().toLowerCase();
        if (st === "holiday") return;
        entry.markedToday = true;
        if (st === "present") {
          entry.presentToday += 1;
          totalAttPresent += 1;
        } else if (st === "absent") {
          entry.absentToday += 1;
          totalAttAbsent += 1;
        } else if (st === "late") {
          entry.lateToday += 1;
          totalAttLate += 1;
        } else if (st.includes("half")) {
          entry.halfDayToday += 1;
          totalAttHalfDay += 1;
        }
      });

      const assignedClasses = [...classMap.values()]
        .sort((a, b) => Number(b.isClassTeacher) - Number(a.isClassTeacher) || a.classNum - b.classNum || a.className.localeCompare(b.className))
        .map((c) => {
          const totalMarked = c.presentToday + c.absentToday + c.lateToday + c.halfDayToday;
          return {
            classId: c.classId,
            className: c.className,
            sections: [...c.sections],
            isClassTeacher: c.isClassTeacher,
            subjects: [...c.subjects],
            studentCount: c.studentCount,
            presentToday: c.presentToday,
            absentToday: c.absentToday,
            lateToday: c.lateToday,
            halfDayToday: c.halfDayToday,
            totalMarkedToday: totalMarked,
            markedToday: c.markedToday,
            attendanceRate: totalMarked > 0 ? Math.round(((c.presentToday + c.lateToday + c.halfDayToday * 0.5) / totalMarked) * 100) : 0,
          };
        });

      const myStudentsCount = assignedClasses.reduce((sum, c) => sum + c.studentCount, 0);
      const totalAttMarked = totalAttPresent + totalAttAbsent + totalAttLate + totalAttHalfDay;
      const studentAttendanceToday = {
        present: totalAttPresent,
        absent: totalAttAbsent,
        late: totalAttLate,
        halfDay: totalAttHalfDay,
        totalMarked: totalAttMarked,
        totalStudents: myStudentsCount,
        attendanceMarkedToday: totalAttMarked > 0,
        rate: totalAttMarked > 0 ? Math.round(((totalAttPresent + totalAttLate + totalAttHalfDay * 0.5) / totalAttMarked) * 100) : 0,
      };

      const totalSubjectsSet = new Set();
      assignedClasses.forEach((c) => c.subjects.forEach((s) => totalSubjectsSet.add(s)));

      // Birthdays (prefer teacher's own classes, else school-wide)
      const birthdayPool = myStudentsDocs.length > 0 ? myStudentsDocs : birthdayFallbackStudents;
      const birthdayScope = myStudentsDocs.length > 0 ? "my_classes" : "school";
      const upcomingBirthdays = buildUpcomingBirthdays(
        birthdayPool.filter((s) => s.dateOfBirth),
        todayDateKey,
        5
      );

      // Homework stats & submissions aggregation
      const hwIds = homeworkDocs.map((hw) => hw._id);
      const submissionCountsRaw = hwIds.length
        ? await HomeworkSubmission.aggregate([
            { $match: { homework: { $in: hwIds } } },
            {
              $group: {
                _id: { homework: "$homework", status: "$status" },
                count: { $sum: 1 },
              },
            },
          ]).catch(() => [])
        : [];

      const hwSubMap = new Map();
      submissionCountsRaw.forEach((row) => {
        const hwId = String(row._id?.homework || "");
        const st = String(row._id?.status || "");
        const cur = hwSubMap.get(hwId) || { submitted: 0, evaluated: 0, pending: 0 };
        if (st === "Submitted") cur.submitted += row.count;
        else if (st === "Evaluated") cur.evaluated += row.count;
        else if (st === "Pending") cur.pending += row.count;
        hwSubMap.set(hwId, cur);
      });

      let hwTotalActive = 0;
      let hwDueToday = 0;
      let hwPendingEvaluation = 0;

      const enrichedHomework = homeworkDocs.map((hw) => {
        const subKey = toDateKey(hw.submission_date);
        const subs = hwSubMap.get(String(hw._id)) || { submitted: 0, evaluated: 0, pending: 0 };
        const isActive = String(hw.status || "Active") === "Active";
        if (isActive) hwTotalActive += 1;
        if (subKey === todayDateKey) hwDueToday += 1;
        hwPendingEvaluation += subs.submitted;
        return {
          _id: String(hw._id),
          title: hw.title || "Homework",
          className: hw.class?.class_text || "",
          sectionName: hw.section?.name || "",
          subjectName: hw.subject?.subject_name || "",
          homeworkDate: hw.homework_date || hw.createdAt,
          submissionDate: hw.submission_date || null,
          status: hw.status || "Active",
          isDueToday: subKey === todayDateKey,
          isOverdue: Boolean(subKey && subKey < todayDateKey && isActive),
          submittedCount: subs.submitted + subs.evaluated,
          evaluatedCount: subs.evaluated,
          pendingReviewCount: subs.submitted,
        };
      });

      const homeworkStats = {
        totalActive: hwTotalActive,
        dueToday: hwDueToday,
        pendingEvaluation: hwPendingEvaluation,
      };

      // Upcoming exams (ExamSchedule primary, Examination fallback)
      const assignedClassNameSet = new Set(
        assignedClasses.map((c) => String(c.className || "").trim().toLowerCase()).filter(Boolean)
      );

      let examItems = rawUpcomingExamSchedules.map((exam) => {
        const clsName = String(exam.class || "").trim();
        return {
          _id: `${exam.scheduleId}-${exam.subject || "all"}-${toDateKey(exam.date)}`,
          examName: exam.examName || exam.examType || "Exam",
          examType: exam.examType || "",
          className: clsName,
          section: exam.section || "",
          subject: exam.subject || "",
          date: exam.date,
          startTime: exam.startTime || "",
          endTime: exam.endTime || "",
          isMyClass: clsName ? assignedClassNameSet.has(clsName.toLowerCase()) : false,
        };
      });

      if (examItems.length === 0 && legacyUpcomingExams.length > 0) {
        examItems = legacyUpcomingExams
          .filter((ex) => {
            const dk = toDateKey(ex.examDate);
            return dk && dk >= todayDateKey;
          })
          .map((ex) => {
            const clsName = String(ex.class?.class_text || "").trim();
            return {
              _id: String(ex._id),
              examName: ex.examType || "Exam",
              examType: ex.examType || "",
              className: clsName,
              section: "",
              subject: ex.subject?.subject_name || "",
              date: new Date(`${toDateKey(ex.examDate)}T00:00:00.000Z`),
              startTime: "",
              endTime: "",
              isMyClass: clsName ? assignedClassNameSet.has(clsName.toLowerCase()) : false,
            };
          });
      }

      const upcomingExams = examItems
        .sort(
          (a, b) =>
            Number(b.isMyClass) - Number(a.isMyClass) ||
            new Date(a.date).getTime() - new Date(b.date).getTime()
        )
        .slice(0, 6);

      // Leave summary (LeaveResource + legacy Leave)
      const myLeaveRes = leaveResourceDocs
        .filter((doc) => {
          const d = doc.data || {};
          const appId = String(d.applicantId || d.staffId || "").trim();
          const createdBy = String(doc.createdBy || "").trim();
          const appName = String(d.applicantName || d.staffName || "").trim().toLowerCase();
          if (appId && candidateIdSet.has(appId)) return true;
          if (createdBy && candidateIdSet.has(createdBy)) return true;
          if (appName && candidateNameSet.has(appName)) return true;
          return false;
        })
        .map((doc) => {
          const d = doc.data || {};
          return {
            _id: String(doc._id),
            leaveType: d.leaveTypeName || d.leaveType || "Leave",
            fromDate: d.fromDate || "",
            toDate: d.toDate || "",
            days: Number(d.totalDays || d.days || 1) || 1,
            status: String(doc.status || d.status || "Pending"),
            reason: d.reason || "",
            createdAt: doc.createdAt,
          };
        });

      const myLegacyLeaves = legacyLeaveDocs.map((doc) => ({
        _id: String(doc._id),
        leaveType: doc.leave_type || "Leave",
        fromDate: toDateKey(doc.from_date),
        toDate: toDateKey(doc.to_date),
        days: Number(doc.days || 1) || 1,
        status: String(doc.status || "Pending"),
        reason: doc.reason || "",
        createdAt: doc.createdAt,
      }));

      const allMyLeaves = [...myLeaveRes, ...myLegacyLeaves].sort(
        (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
      );
      const roleLower = String(identity.profile.role || "").toLowerCase();
      const allowedDays = leavePolicyDocs.reduce((sum, pol) => {
        const d = pol.data || {};
        const roles = Array.isArray(d.roles) ? d.roles.map((r) => String(r || "").toLowerCase()) : [];
        const applies =
          roles.length === 0 ||
          roles.some((r) => r === "all" || r === roleLower || (isTeacherRole && r.includes("teacher")));
        return applies ? sum + (Number(d.totalDaysAllowed) || 0) : sum;
      }, 0);

      const leaveSummary = {
        pending: allMyLeaves.filter((l) => l.status.toLowerCase() === "pending").length,
        approved: allMyLeaves.filter((l) => l.status.toLowerCase() === "approved").length,
        rejected: allMyLeaves.filter((l) => l.status.toLowerCase() === "rejected").length,
        usedDays: allMyLeaves
          .filter((l) => l.status.toLowerCase() === "approved")
          .reduce((sum, l) => sum + l.days, 0),
        allowedDays,
        recentLeaves: allMyLeaves.slice(0, 4),
      };

      // Live / upcoming virtual classes
      const nowMs = Date.now();
      const liveClasses = onlineClassDocs
        .filter((doc) => {
          const d = doc.data || {};
          if (d.isActive === false) return false;
          const endMs = d.endDateTime ? new Date(d.endDateTime).getTime() : 0;
          if (endMs && endMs < nowMs) return false;
          if (roleUpper === "SCHOOL") return true;
          const coordIds = Array.isArray(d.coordinatorIds) ? d.coordinatorIds.map(String) : [];
          const coordNames = Array.isArray(d.coordinatorNames)
            ? d.coordinatorNames.map((n) => String(n || "").trim().toLowerCase())
            : [];
          const matchesTeacher =
            (doc.createdBy && candidateIdSet.has(String(doc.createdBy))) ||
            coordIds.some((id) => candidateIdSet.has(id)) ||
            coordNames.some((n) => candidateNameSet.has(n));
          const matchesClass = d.classId && assignedClassIds.some((id) => String(id) === String(d.classId));
          return matchesTeacher || matchesClass;
        })
        .map((doc) => {
          const d = doc.data || {};
          const startMs = d.startDateTime ? new Date(d.startDateTime).getTime() : 0;
          const endMs = d.endDateTime ? new Date(d.endDateTime).getTime() : 0;
          const isLiveNow = Boolean(startMs && endMs && startMs <= nowMs && endMs >= nowMs);
          return {
            _id: String(doc._id),
            meetingName: d.meetingName || "Live Class",
            className: d.className || "",
            sectionName: Array.isArray(d.sectionNames) ? d.sectionNames.join(", ") : "",
            subjectName: d.subjectName || "",
            startDateTime: d.startDateTime || "",
            endDateTime: d.endDateTime || "",
            meetingLink: d.meetingLink || "",
            classType: d.classType || "",
            isLiveNow,
          };
        })
        .sort((a, b) => Number(b.isLiveNow) - Number(a.isLiveNow) || new Date(a.startDateTime || 0) - new Date(b.startDateTime || 0))
        .slice(0, 4);

      const effectiveTeacherView =
        isTeacherRole || assignedClasses.length > 0 || weeklyPeriodsCount > 0;

      return res.status(200).json({
        success: true,
        data: {
          isTeacherRole: effectiveTeacherView,
          activeSession,
          todayDay,
          workingDays,
          kpis: {
            todayClassesCount: todaySchedule.length,
            weeklyPeriodsCount,
            assignedClassesCount: assignedClasses.length,
            subjectsCount: totalSubjectsSet.size,
            myStudentsCount,
            activeHomeworkCount: homeworkStats.totalActive,
            pendingEvaluationCount: homeworkStats.pendingEvaluation,
            upcomingExamsCount: upcomingExams.length,
            pendingLeavesCount: leaveSummary.pending,
            liveClassesCount: liveClasses.length,
            learningResourcesCount: (Number(studyMaterialCount) || 0) + (Number(academicContentCount) || 0),
            behaviourLogsThisMonth: Number(behaviourLogsThisMonth) || 0,
          },
          assignedClasses,
          studentAttendanceToday,
          todaySchedule,
          fullWeekSchedule,
          weeklyPeriodsCount,
          homeworkStats,
          recentHomework: enrichedHomework.slice(0, 6),
          upcomingExams,
          leaveSummary,
          liveClasses,
          upcomingBirthdays,
          birthdayScope,
          schoolSummary: {
            totalClasses: Number(allSchoolClassesCount) || 0,
            totalStudents: Number(allSchoolStudentsCount) || 0,
          },
        },
      });
    } catch (error) {
      console.error("Error in getStaffOverview:", error);
      return res.status(500).json({
        success: false,
        message: "Server Error in Getting Staff Overview. Try later",
      });
    }
  },

  getStudentDashboard: async (req, res) => {
    try {
      const schoolId = req.user?.schoolId || req.user?.school || req.user?.id || null;
      const userId = req.user?.id || req.user?._id || null;
      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();

      const admissionFilter =
        roleUpper === "PARENT"
          ? { school: schoolId, parentUser: userId }
          : { school: schoolId, studentUser: userId };

      const [schoolDoc, userDoc, initialAdmissionDoc] = await Promise.all([
        schoolId ? School.findById(schoolId).select("school_name school_image address phone").lean().catch(() => null) : null,
        userId
          ? (roleUpper === "PARENT"
              ? Parent.findById(userId).select("-password").lean()
              : Student.findById(userId).select("-password").populate("student_class", "class_text class_num").lean()
            ).catch(() => null)
          : null,
        schoolId && userId
          ? StudentAdmission.findOne(admissionFilter).populate("class", "class_text class_num").lean().catch(() => null)
          : null,
      ]);

      let admissionDoc = initialAdmissionDoc;
      if (!admissionDoc && schoolId && userDoc) {
        const fallbackOr = [];
        if (userDoc.email) fallbackOr.push({ email: userDoc.email });
        if (userDoc.roll_number) fallbackOr.push({ rollNumber: userDoc.roll_number });
        if (fallbackOr.length > 0) {
          admissionDoc = await StudentAdmission.findOne({ school: schoolId, $or: fallbackOr })
            .populate("class", "class_text class_num")
            .lean()
            .catch(() => null);
        }
      }

      const studentClassId = admissionDoc?.class?._id || userDoc?.student_class?._id || userDoc?.student_class || null;
      const studentClassName = admissionDoc?.class?.class_text || userDoc?.student_class?.class_text || "";

      // Real Fee Summary from FeeCollection & StudentFeeReceipt
      let totalFeeDue = 0;
      let totalFeePaid = 0;
      if (admissionDoc?._id && schoolId) {
        const [feeCollections, feeReceipts] = await Promise.all([
          FeeCollection.find({ school: schoolId, student: admissionDoc._id })
            .select("balanceAmount dueAmount amount paidAmount netAmount")
            .lean()
            .catch(() => []),
          StudentFeeReceipt.find({ school: schoolId, student: admissionDoc._id, status: { $ne: "Cancelled" } })
            .select("paidAmount totalPaid amount")
            .lean()
            .catch(() => []),
        ]);

        totalFeeDue = feeCollections.reduce((sum, item) => {
          if (typeof item.balanceAmount === "number") return sum + Math.max(0, item.balanceAmount);
          if (typeof item.dueAmount === "number") return sum + Math.max(0, item.dueAmount);
          const net = Number(item.netAmount ?? item.amount ?? 0);
          const paid = Number(item.paidAmount || 0);
          return sum + Math.max(0, net - paid);
        }, 0);

        totalFeePaid = feeReceipts.reduce((sum, r) => sum + Math.max(0, Number(r.paidAmount ?? r.totalPaid ?? r.amount ?? 0)), 0);
        if (totalFeePaid === 0 && feeCollections.length > 0) {
          totalFeePaid = feeCollections.reduce((sum, item) => sum + Math.max(0, Number(item.paidAmount || 0)), 0);
        }
      }

      // Real Monthly Attendance Summary
      const now = new Date();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
      const candidateStudentIds = [...new Set([admissionDoc?._id, userId].filter(Boolean).map((id) => String(id)))]
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
        .map((id) => new mongoose.Types.ObjectId(id));

      let attendance = { present: 0, absent: 0, leave: 0, total: 0, percentage: 0 };
      if (schoolId && candidateStudentIds.length > 0) {
        const attRows = await Attendance.find({
          school: schoolId,
          student: { $in: candidateStudentIds },
          date: { $gte: monthStart, $lte: monthEnd },
        })
          .select("status")
          .lean()
          .catch(() => []);
        const present = attRows.filter((r) => /present|p/i.test(String(r.status || ""))).length;
        const absent = attRows.filter((r) => /absent|a/i.test(String(r.status || ""))).length;
        const leave = attRows.filter((r) => /leave|l/i.test(String(r.status || ""))).length;
        const total = attRows.length;
        const percentage = total > 0 ? Math.round((present / total) * 100) : 0;
        attendance = { present, absent, leave, total, percentage };
      }

      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const todayKey = getTodayDateString();

      const hwFilter = { school: schoolId };
      if (studentClassId) hwFilter.class = studentClassId;

      const scheduleFilter = { school: schoolId };
      if (studentClassName) {
        scheduleFilter.className = new RegExp(`^${String(studentClassName).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
      }

      const [hwDocs, commHwDocs, eventDocs, commEventDocs, commHolidayDocs, noticeDocs, commCircularDocs, examSchedules] =
        await Promise.all([
          schoolId
            ? Homework.find(hwFilter).sort({ createdAt: -1 }).limit(5).select("title subject dueDate createdAt").lean().catch(() => [])
            : [],
          schoolId
            ? Communication.find({ school: schoolId, resource: "homework" }).sort({ createdAt: -1 }).limit(5).lean().catch(() => [])
            : [],
          schoolId
            ? Event.find({ school: schoolId, status: { $nin: ["cancelled", "Cancelled"] }, date: { $gte: todayStart } })
                .sort({ date: 1 })
                .limit(5)
                .select("title date location category")
                .lean()
                .catch(() => [])
            : [],
          schoolId
            ? Communication.find({ school: schoolId, resource: "events" }).sort({ createdAt: -1 }).limit(20).lean().catch(() => [])
            : [],
          schoolId
            ? Communication.find({ school: schoolId, resource: "holidays" }).sort({ createdAt: -1 }).limit(20).lean().catch(() => [])
            : [],
          schoolId
            ? Notice.find({ school: schoolId }).sort({ createdAt: -1 }).limit(5).select("title message audience createdAt").lean().catch(() => [])
            : [],
          schoolId
            ? Communication.find({ school: schoolId, resource: "circular" }).sort({ createdAt: -1 }).limit(5).lean().catch(() => [])
            : [],
          schoolId
            ? ExamSchedule.find(scheduleFilter).sort({ createdAt: -1 }).limit(20).lean().catch(() => [])
            : [],
        ]);

      const recentHomework = [
        ...hwDocs.map((h) => ({
          _id: String(h._id),
          title: h.title || h.subject || "Homework",
          subject: h.subject || "",
          dueDate: h.dueDate || null,
          createdAt: h.createdAt || null,
        })),
        ...commHwDocs.map((rec) => {
          const d = rec.data || {};
          return {
            _id: String(rec._id),
            title: d.title || d.subject || d.homeworkTitle || "Homework",
            subject: d.subject || "",
            dueDate: d.submissionDate || d.dueDate || null,
            createdAt: rec.createdAt || null,
          };
        }),
      ]
        .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
        .slice(0, 5);

      const upcomingEvents = [
        ...eventDocs.map((ev) => ({
          _id: String(ev._id),
          title: ev.title || "School Event",
          startDate: ev.date || null,
          location: ev.location || "",
          eventType: ev.category || "event",
        })),
        ...commEventDocs
          .map((rec) => {
            const d = rec.data || {};
            const dateText = String(d.fromDate || d.date || "").trim();
            if (!dateText) return null;
            const dt = new Date(`${dateText.slice(0, 10)}T00:00:00.000Z`);
            if (Number.isNaN(dt.getTime()) || dt < todayStart) return null;
            return {
              _id: String(rec._id),
              title: d.eventName || d.title || "School Event",
              startDate: dt,
              location: d.location || "",
              eventType: "event",
            };
          })
          .filter(Boolean),
      ]
        .sort((a, b) => new Date(a.startDate || 0) - new Date(b.startDate || 0))
        .slice(0, 5);

      const upcomingHolidays = commHolidayDocs
        .map((rec) => {
          const d = rec.data || {};
          const fromText = String(d.fromDate || d.date || d.startDate || "").trim();
          if (!fromText) return null;
          const dt = new Date(`${fromText.slice(0, 10)}T00:00:00.000Z`);
          if (Number.isNaN(dt.getTime()) || dt < todayStart) return null;
          return {
            _id: String(rec._id),
            title: d.holidayName || d.title || d.name || "Holiday",
            startDate: dt,
            endDate: d.toDate || d.endDate || null,
          };
        })
        .filter(Boolean)
        .sort((a, b) => new Date(a.startDate || 0) - new Date(b.startDate || 0))
        .slice(0, 5);

      const notices = [
        ...noticeDocs.map((n) => ({
          _id: String(n._id),
          title: n.title || "Notice",
          message: n.message || "",
          createdAt: n.createdAt || null,
        })),
        ...commCircularDocs.map((rec) => {
          const d = rec.data || {};
          return {
            _id: String(rec._id),
            title: d.title || d.subject || "Circular",
            message: d.message || d.description || "",
            createdAt: rec.createdAt || null,
          };
        }),
      ]
        .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
        .slice(0, 5);

      const upcomingExams = buildUpcomingExamsFromSchedules(examSchedules, todayKey, 5);

      const studentName = admissionDoc
        ? `${admissionDoc.firstName || ""} ${admissionDoc.lastName || ""}`.trim()
        : userDoc?.name || req.user?.name || req.user?.username || "Student";
      const classLabel = studentClassName
        ? `${studentClassName}${admissionDoc?.section ? ` - ${admissionDoc.section}` : ""}`
        : "";

      return res.status(200).json({
        success: true,
        data: {
          student: {
            id: admissionDoc?._id || userId,
            name: studentName,
            admissionNo: admissionDoc?.admissionNo || "",
            className: classLabel,
            rollNumber: admissionDoc?.rollNumber || userDoc?.roll_number || "",
            fatherName: admissionDoc?.fatherName || userDoc?.guardian || "",
            photo: admissionDoc?.photo || userDoc?.student_image || "",
            email: userDoc?.email || req.user?.email || "",
            role: roleUpper || "STUDENT",
          },
          school: {
            name: schoolDoc?.school_name || req.user?.school_name || "",
            image: schoolDoc?.school_image || "",
          },
          totalFeeDue,
          totalFeePaid,
          attendance,
          recentHomework,
          upcomingEvents,
          upcomingHolidays,
          notices,
          upcomingExams,
        },
      });
    } catch (error) {
      console.error("Error in getStudentDashboard:", error);
      return res.status(500).json({
        success: false,
        message: "Server Error in Getting Student Dashboard",
      });
    }
  },

  /**
   * Get Staff's Monthly Attendance
   * Returns current month attendance data for logged-in staff member
   */
  getStaffAttendance: async (req, res) => {
    try {
      const staffId = req.user.id || req.user._id;
      const schoolId = req.user.schoolId;
      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();

      // Get first and last day of current month (UTC-safe for both local and UTC-stored attendance dates)
      const now = new Date();
      const firstDay = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0));
      const lastDay = new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999));
      const monthLabel = now.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
      const todayDateKey = getTodayDateString();

      let attendanceRecords = [];
      if (roleUpper === "STUDENT" || roleUpper === "PARENT") {
        const StudentAdmissionModel = require("../../model/studentInformation/studentAdmission.model");
        const admissionFilter =
          roleUpper === "PARENT"
            ? { school: schoolId, parentUser: staffId }
            : { school: schoolId, studentUser: staffId };
        const admission = schoolId && staffId
          ? await StudentAdmissionModel.findOne(admissionFilter).select("_id studentUser").lean()
          : null;
        const idCandidates = [staffId, admission?._id, admission?.studentUser].filter(Boolean);
        if (idCandidates.length) {
          attendanceRecords = await Attendance.find({
            school: schoolId,
            date: { $gte: firstDay, $lte: lastDay },
            $or: [{ student: { $in: idCandidates } }, { studentAdmission: { $in: idCandidates } }],
          })
            .select("status date")
            .lean();
        }
      } else {
        const identity = await resolveStaffIdentity(req);
        const monthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-`;
        const candidateIdSet = new Set(identity.candidateIds);
        const candidateNameSet = new Set(identity.candidateNamesLower);

        const hrAttAll = await HumanResource.find({
          school: identity.schoolId || schoolId,
          resource: "staff-attendance",
        })
          .select("data createdAt")
          .lean()
          .catch(() => []);

        const hrAttDocs = hrAttAll.filter((doc) => {
          const d = doc.data || {};
          const rawDate = String(d.date || "").trim();
          let inMonth = false;
          if (rawDate.startsWith(monthPrefix)) {
            inMonth = true;
          } else {
            const parsed = new Date(rawDate || doc.createdAt);
            if (!Number.isNaN(parsed.getTime())) {
              inMonth = parsed.getFullYear() === now.getFullYear() && parsed.getMonth() === now.getMonth();
            }
          }
          if (!inMonth) return false;
          const sid = String(d.staffId || "").trim();
          const sname = String(d.staffName || d.name || "").trim().toLowerCase();
          if (sid && candidateIdSet.has(sid)) return true;
          if (sname && candidateNameSet.has(sname)) return true;
          return false;
        });

        if (hrAttDocs.length > 0) {
          attendanceRecords = hrAttDocs.map((doc) => ({
            status: doc.data?.status || "",
            date: toDateKey(doc.data?.date || doc.createdAt),
            checkIn: doc.data?.checkIn || "",
            checkOut: doc.data?.checkOut || "",
          }));
        } else if (identity.candidateObjectIds.length) {
          // Fallback to legacy Attendance collection if present
          const legacyRecords = await Attendance.find({
            school: identity.schoolId || schoolId,
            userId: { $in: identity.candidateObjectIds },
            userType: { $in: ["Teacher", "Staff"] },
            date: { $gte: firstDay, $lte: lastDay },
          })
            .select("status date")
            .lean()
            .catch(() => []);
          attendanceRecords = legacyRecords.map((r) => ({
            status: r.status || "",
            date: toDateKey(r.date),
            checkIn: "",
            checkOut: "",
          }));
        }
      }

      // Deduplicate by date (latest record wins)
      const byDate = new Map();
      attendanceRecords.forEach((r) => {
        const dk = toDateKey(r.date) || String(r.date || "");
        if (dk) byDate.set(dk, r);
      });
      const normalizedRecords = [...byDate.values()].sort((a, b) =>
        String(b.date || "").localeCompare(String(a.date || ""))
      );

      // Calculate stats (case-insensitive)
      const norm = (s) => String(s || "").trim().toLowerCase();
      const present = normalizedRecords.filter((r) => norm(r.status) === "present").length;
      const absent = normalizedRecords.filter((r) => norm(r.status) === "absent").length;
      const leave = normalizedRecords.filter(
        (r) => norm(r.status) === "leave" || norm(r.status) === "on leave"
      ).length;
      const halfDay = normalizedRecords.filter(
        (r) => norm(r.status) === "half day" || norm(r.status) === "halfday"
      ).length;
      const late = normalizedRecords.filter((r) => norm(r.status) === "late").length;
      const total = present + absent + leave + halfDay + late;

      const percentage =
        total > 0 ? Math.round(((present + late + halfDay * 0.5) / total) * 100) : 0;

      const todayRec = byDate.get(todayDateKey);
      const todayStatus = todayRec?.status || "";
      const todayCheckIn = todayRec?.checkIn || "";
      const todayCheckOut = todayRec?.checkOut || "";
      const recentRecords = normalizedRecords.slice(0, 7).map((r) => ({
        date: r.date,
        status: r.status,
        checkIn: r.checkIn || "",
        checkOut: r.checkOut || "",
      }));

      res.status(200).json({
        success: true,
        data: {
          percentage,
          present,
          absent,
          leave,
          halfDay,
          late,
          total,
          monthLabel,
          todayStatus,
          todayCheckIn,
          todayCheckOut,
          recentRecords,
        },
      });
    } catch (error) {
      console.error("Error in getStaffAttendance:", error);
      res.status(500).json({
        success: false,
        message: "Server Error in Getting Staff Attendance. Try later",
      });
    }
  },

  /**
   * Get Upcoming Events
   * Returns upcoming events from database
   */
  getUpcomingEvents: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const todayDate = getTodayDateString();
      const [schoolEvents, communicationEvents] = await Promise.all([
        Event.find({
          school: schoolId,
          $or: [{ date: { $gte: today } }, { endDate: { $gte: today } }],
          status: { $nin: ["cancelled", "Cancelled"] },
          category: { $ne: "holiday" },
        })
          .select("title date endDate time location category description")
          .sort({ date: 1 })
          .limit(6)
          .lean()
          .catch(() => []),
        Communication.find({
          school: schoolId,
          resource: "events",
          status: "Active",
          "data.status": { $ne: "Inactive" },
          $or: [
            { "data.fromDate": { $gte: todayDate } },
            { "data.toDate": { $gte: todayDate } },
            { "data.date": { $gte: todayDate } },
          ],
        })
          .select("data")
          .sort({ "data.fromDate": 1 })
          .limit(6)
          .lean()
          .catch(() => []),
      ]);
      const events = [
        ...schoolEvents.map((ev) => ({
          _id: String(ev._id),
          title: ev.title || "Event",
          date: ev.date,
          endDate: ev.endDate || ev.date,
          time: ev.time || "",
          location: ev.location || "",
          category: ev.category || "Event",
          description: ev.description || "",
        })),
        ...communicationEvents.map((record) => ({
          _id: String(record._id),
          title: record.data?.eventName || record.data?.title || "Event",
          date: record.data?.fromDate || record.data?.date || record.data?.toDate,
          endDate: record.data?.toDate || record.data?.fromDate || record.data?.date,
          time: record.data?.startTime || "",
          location: record.data?.location || record.data?.venue || "",
          category: record.data?.eventType || record.data?.category || "Event",
          description: record.data?.description || "",
        })),
      ]
        .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
        .slice(0, 6);

      res.status(200).json({
        success: true,
        data: { events },
      });
    } catch (error) {
      console.error("Error in getUpcomingEvents:", error);
      res.status(500).json({
        success: false,
        message: "Unable to load upcoming events",
      });
    }
  },

  /**
   * Get Upcoming Holidays
   * Returns upcoming holidays from database
   */
  getUpcomingHolidays: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const todayDate = getTodayDateString();
      const [communicationHolidays, eventHolidays] = await Promise.all([
        Communication.find({
          school: schoolId,
          resource: "holidays",
          status: "Active",
          "data.status": { $ne: "Inactive" },
          $or: [
            { "data.fromDate": { $gte: todayDate } },
            { "data.toDate": { $gte: todayDate } },
            { "data.date": { $gte: todayDate } },
          ],
        })
          .select("data")
          .sort({ "data.fromDate": 1 })
          .limit(6)
          .lean()
          .catch(() => []),
        Event.find({
          school: schoolId,
          category: "holiday",
          status: { $nin: ["cancelled", "Cancelled"] },
          $or: [{ date: { $gte: today } }, { endDate: { $gte: today } }],
        })
          .select("title date endDate description")
          .sort({ date: 1 })
          .limit(6)
          .lean()
          .catch(() => []),
      ]);

      const merged = [
        ...communicationHolidays.map((record) => ({
          _id: String(record._id),
          title: record.data?.holidayName || record.data?.title || "Holiday",
          date: record.data?.fromDate || record.data?.date || record.data?.toDate,
          endDate: record.data?.toDate || record.data?.fromDate || record.data?.date,
          description: record.data?.description || "",
        })),
        ...eventHolidays.map((ev) => ({
          _id: String(ev._id),
          title: ev.title || "Holiday",
          date: toDateKey(ev.date),
          endDate: toDateKey(ev.endDate || ev.date),
          description: ev.description || "",
        })),
      ];

      const seen = new Set();
      const holidays = merged
        .filter((h) => {
          const key = `${String(h.title || "").trim().toLowerCase()}|${toDateKey(h.date)}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
        .slice(0, 6);

      res.status(200).json({
        success: true,
        data: { holidays },
      });
    } catch (error) {
      console.error("Error in getUpcomingHolidays:", error);
      res.status(500).json({
        success: false,
        message: "Unable to load upcoming holidays",
      });
    }
  },

  /**
   * Get Recent Notices
   * Returns recent notices/circulars
   */
  getRecentNotices: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const limit = parseInt(req.query.limit, 10) || 6;
      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
      const isStudentOrParent = roleUpper === "STUDENT" || roleUpper === "PARENT";

      const allowedNoticeAudiences = isStudentOrParent
        ? new Set(["student", "parent", "all", "both", ""])
        : new Set(["teacher", "staff", "teachers", "all", "both", ""]);
      const allowedCircularAudiences = isStudentOrParent
        ? new Set(["student", "students", "parent", "parents", "all", "both", ""])
        : new Set(["staff", "teacher", "teachers", "all", "both", ""]);

      const [legacyNotices, circularRecords] = await Promise.all([
        Notice.find({ school: schoolId })
          .select("title message audience date createdAt")
          .sort({ date: -1, createdAt: -1 })
          .limit(30)
          .lean()
          .catch(() => []),
        Communication.find({
          school: schoolId,
          resource: "circular",
        })
          .sort({ createdAt: -1 })
          .limit(30)
          .lean()
          .catch(() => []),
      ]);

      const legacyItems = legacyNotices
        .filter((notice) => allowedNoticeAudiences.has(String(notice.audience || "").trim().toLowerCase()))
        .map((notice) => ({
          _id: String(notice._id),
          title: notice.title || "Notice",
          description: notice.message || "",
          createdAt: notice.date || notice.createdAt,
          type: "notice",
        }));

      const circularItems = circularRecords
        .filter((record) => {
          const data = record.data || {};
          const aud = String(data.audience || "").trim().toLowerCase();
          if (!allowedCircularAudiences.has(aud)) return false;
          if ((data.status || record.status || "Active") !== "Active") return false;
          return true;
        })
        .map((record) => {
          const data = record.data || {};
          return {
            _id: String(record._id),
            title: data.title || data.subject || (isStudentOrParent ? "School Circular" : "Staff Circular"),
            description: data.message || "",
            createdAt: record.createdAt,
            type: "circular",
          };
        });

      const notices = [...legacyItems, ...circularItems]
        .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
        .slice(0, limit);

      res.status(200).json({
        success: true,
        data: { notices },
      });
    } catch (error) {
      console.error("Error in getRecentNotices:", error);
      // Return empty array if error
      res.status(200).json({
        success: true,
        data: { notices: [] },
      });
    }
  },

  /**
   * Get Accounts Dashboard Data
   * Returns financial overview including income, expense, balance
   */
  getAccountsDashboard: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);

      // Last 7 days
      const last7Days = new Date(today);
      last7Days.setDate(today.getDate() - 7);

      // This month
      const thisMonthStart = new Date(today.getFullYear(), today.getMonth(), 1);

      // Last 6 months
      const last6MonthsStart = new Date(today);
      last6MonthsStart.setMonth(today.getMonth() - 6);

      // This session (assuming session starts from April)
      const currentYear = today.getFullYear();
      const sessionStart = new Date(today.getMonth() >= 3 ? currentYear : currentYear - 1, 3, 1);

      // Fetch fee collections for different periods
      const [
        todayFees,
        thisWeekFees,
        thisMonthFees,
        pendingFees,
        quarterlyFees,
        yearlyFees,
      ] = await Promise.all([
        // Today's collection
        FeePayment.aggregate([
          {
            $match: {
              school: new mongoose.Types.ObjectId(schoolId),
              paymentDate: { $gte: today, $lt: tomorrow },
              isReverted: false,
            },
          },
          {
            $group: {
              _id: null,
              total: { $sum: "$amount" },
            },
          },
        ]),

        // This week's collection
        FeePayment.aggregate([
          {
            $match: {
              school: new mongoose.Types.ObjectId(schoolId),
              paymentDate: { $gte: last7Days, $lt: tomorrow },
              isReverted: false,
            },
          },
          {
            $group: {
              _id: null,
              total: { $sum: "$amount" },
            },
          },
        ]),

        // This month's collection
        FeePayment.aggregate([
          {
            $match: {
              school: new mongoose.Types.ObjectId(schoolId),
              paymentDate: { $gte: thisMonthStart, $lt: tomorrow },
              isReverted: false,
            },
          },
          {
            $group: {
              _id: null,
              total: { $sum: "$amount" },
            },
          },
        ]),

        // Total pending fees
        FeeCollection.aggregate([
          {
            $match: {
              school: new mongoose.Types.ObjectId(schoolId),
              status: { $in: ["Pending", "Partial"] },
            },
          },
          {
            $group: {
              _id: null,
              total: { $sum: { $subtract: ["$amount", "$paidAmount"] } },
              students: { $sum: 1 },
            },
          },
        ]),

        // Quarterly collection (last 3 months)
        FeePayment.aggregate([
          {
            $match: {
              school: new mongoose.Types.ObjectId(schoolId),
              paymentDate: {
                $gte: new Date(today.getFullYear(), today.getMonth() - 3, 1),
                $lt: tomorrow,
              },
              isReverted: false,
            },
          },
          {
            $group: {
              _id: null,
              total: { $sum: "$amount" },
            },
          },
        ]),

        // Yearly collection (this session)
        FeePayment.aggregate([
          {
            $match: {
              school: new mongoose.Types.ObjectId(schoolId),
              paymentDate: { $gte: sessionStart, $lt: tomorrow },
              isReverted: false,
            },
          },
          {
            $group: {
              _id: null,
              total: { $sum: "$amount" },
            },
          },
        ]),
      ]);

      const todayCollection = todayFees[0]?.total || 0;
      const thisWeekCollection = thisWeekFees[0]?.total || 0;
      const thisMonthCollection = thisMonthFees[0]?.total || 0;
      const totalPending = pendingFees[0]?.total || 0;
      const pendingStudents = pendingFees[0]?.students || 0;
      const quarterlyCollection = quarterlyFees[0]?.total || 0;
      const yearlyCollection = yearlyFees[0]?.total || 0;

      // Calculate collection rate
      const totalExpected = yearlyCollection + totalPending;
      const collectionRate = totalExpected > 0 ? (yearlyCollection / totalExpected) * 100 : 0;

      res.status(200).json({
        success: true,
        data: {
          todayCollection,
          thisWeekCollection,
          thisMonthCollection,
          totalPending,
          collectionSummary: {
            quarterlyCollection,
            yearlyCollection,
            pendingFees: totalPending,
            pendingStudents,
            collectionRate: parseFloat(collectionRate.toFixed(2)),
          },
        },
      });
    } catch (error) {
      console.error("Error in getAccountsDashboard:", error);
      res.status(500).json({
        success: false,
        message: "Server Error in Getting Accounts Dashboard. Try later",
      });
    }
  },

  /**
   * Get Fee Collection Trends
   * Returns monthly collection data for chart
   */
  getFeeCollectionTrends: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const months = parseInt(req.query.months) || 12;

      const startDate = new Date();
      startDate.setMonth(startDate.getMonth() - months);
      startDate.setDate(1);
      startDate.setHours(0, 0, 0, 0);

      const trends = await FeePayment.aggregate([
        {
          $match: {
            school: new mongoose.Types.ObjectId(schoolId),
            paymentDate: { $gte: startDate },
            isReverted: false,
          },
        },
        {
          $group: {
            _id: {
              year: { $year: "$paymentDate" },
              month: { $month: "$paymentDate" },
            },
            collected: { $sum: "$amount" },
          },
        },
        {
          $sort: { "_id.year": 1, "_id.month": 1 },
        },
        {
          $project: {
            _id: 0,
            month: {
              $arrayElemAt: [
                ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
                { $subtract: ["$_id.month", 1] },
              ],
            },
            collected: 1,
            pending: 0, // Can be calculated if needed
          },
        },
      ]);

      res.status(200).json({
        success: true,
        data: { trends },
      });
    } catch (error) {
      console.error("Error in getFeeCollectionTrends:", error);
      res.status(500).json({
        success: false,
        message: "Server Error in Getting Fee Collection Trends. Try later",
      });
    }
  },

  /**
   * Get Recent Transactions
   * Returns recent fee payments
   */
  getRecentTransactions: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const limit = parseInt(req.query.limit) || 5;

      const transactions = await FeePayment.find({
        school: schoolId,
        isReverted: false,
      })
        .populate("student", "firstName lastName class")
        .populate("feeType", "name")
        .sort({ paymentDate: -1 })
        .limit(limit)
        .select("student feeType amount paymentDate paymentMode");

      const formattedTransactions = transactions.map((t) => ({
        studentName: t.student
          ? `${t.student.firstName} ${t.student.lastName}`
          : "Unknown",
        feeType: t.feeType?.name || "Fee",
        amount: t.amount,
        date: t.paymentDate,
        paymentMode: t.paymentMode,
      }));

      res.status(200).json({
        success: true,
        data: { transactions: formattedTransactions },
      });
    } catch (error) {
      console.error("Error in getRecentTransactions:", error);
      res.status(200).json({
        success: true,
        data: { transactions: [] },
      });
    }
  },

  /**
   * Get Bank Balances
   * Returns petty cash and bank account balances from database
   */
  getBankBalances: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;

      // Import Account model
      const Account = require("../../model/account.model");

      // Fetch account heads from database
      const accountHeads = await Account.find({
        school: schoolId,
        resource: "account-head",
        status: "Active",
      })
        .select("data")
        .lean();

      // Separate petty cash and bank accounts
      const pettyCash = [];
      const banks = [];
      let totalBalance = 0;

      accountHeads.forEach((acc) => {
        const accountData = acc.data || {};
        const balance = parseFloat(accountData.opening_balance || accountData.balance || 0);
        
        const accountInfo = {
          name: accountData.name || accountData.account_name || "Unknown",
          balance,
        };

        totalBalance += balance;

        // Check if it's cash or bank
        const accountType = (accountData.type || accountData.account_type || "").toLowerCase();
        const accountName = (accountData.name || "").toLowerCase();

        if (accountType.includes("cash") || accountName.includes("cash") || accountName.includes("petty")) {
          pettyCash.push(accountInfo);
        } else if (accountType.includes("bank") || accountName.includes("bank") || accountData.account_number) {
          banks.push({
            ...accountInfo,
            accountNumber: accountData.account_number || accountData.bank_account_number || "",
          });
        } else {
          // Default to bank if type is unclear
          banks.push(accountInfo);
        }
      });

      // If no accounts found, return default structure
      const responseData = {
        pettyCash: pettyCash.length > 0 ? pettyCash : [],
        banks: banks.length > 0 ? banks : [],
        totalBalance: Math.round(totalBalance),
      };

      res.status(200).json({
        success: true,
        data: responseData,
      });
    } catch (error) {
      console.error("Error in getBankBalances:", error);
      // Return empty structure on error
      res.status(200).json({
        success: true,
        data: {
          pettyCash: [],
          banks: [],
          totalBalance: 0,
        },
      });
    }
  },

  /**
   * Get Income and Expense Data
   * Returns income and expense breakdown by time periods
   */
  getIncomeExpenseData: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const Account = require("../../model/account.model");

      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);

      // Last 7 days
      const last7Days = new Date(today);
      last7Days.setDate(today.getDate() - 7);

      // This month
      const thisMonthStart = new Date(today.getFullYear(), today.getMonth(), 1);

      // Last 6 months
      const last6MonthsStart = new Date(today);
      last6MonthsStart.setMonth(today.getMonth() - 6);

      // This session (April to March)
      const currentYear = today.getFullYear();
      const sessionStart = new Date(today.getMonth() >= 3 ? currentYear : currentYear - 1, 3, 1);

      // Fetch Income records
      const incomeRecords = await Account.find({
        school: schoolId,
        resource: "income",
        status: { $in: ["Active", "Completed"] },
      })
        .select("data createdAt")
        .lean();

      // Fetch Expense records
      const expenseRecords = await Account.find({
        school: schoolId,
        resource: "expenses",
        status: { $in: ["Active", "Completed"] },
      })
        .select("data createdAt")
        .lean();

      // Helper function to calculate totals for a date range
      const calculateTotals = (records, startDate, endDate) => {
        return records
          .filter((r) => {
            const date = new Date(r.createdAt || r.data?.date);
            return date >= startDate && date < endDate;
          })
          .reduce((sum, r) => {
            const amount = parseFloat(r.data?.amount || r.data?.total_amount || 0);
            const cashAmount = parseFloat(r.data?.cash_amount || 0);
            const bankAmount = parseFloat(r.data?.bank_amount || 0);
            return {
              total: sum.total + amount,
              cash: sum.cash + cashAmount,
              bank: sum.bank + bankAmount,
            };
          }, { total: 0, cash: 0, bank: 0 });
      };

      // Calculate income
      const income = {
        today: calculateTotals(incomeRecords, today, tomorrow),
        last7Days: calculateTotals(incomeRecords, last7Days, tomorrow),
        thisMonth: calculateTotals(incomeRecords, thisMonthStart, tomorrow),
        last6Months: calculateTotals(incomeRecords, last6MonthsStart, tomorrow),
        thisSession: calculateTotals(incomeRecords, sessionStart, tomorrow),
      };

      // Calculate expense
      const expense = {
        today: calculateTotals(expenseRecords, today, tomorrow),
        last7Days: calculateTotals(expenseRecords, last7Days, tomorrow),
        thisMonth: calculateTotals(expenseRecords, thisMonthStart, tomorrow),
        last6Months: calculateTotals(expenseRecords, last6MonthsStart, tomorrow),
        thisSession: calculateTotals(expenseRecords, sessionStart, tomorrow),
      };

      // Calculate balance (income - expense)
      const balance = {
        today: {
          total: income.today.total - expense.today.total,
          cash: income.today.cash - expense.today.cash,
          bank: income.today.bank - expense.today.bank,
        },
        last7Days: {
          total: income.last7Days.total - expense.last7Days.total,
          cash: income.last7Days.cash - expense.last7Days.cash,
          bank: income.last7Days.bank - expense.last7Days.bank,
        },
        thisMonth: {
          total: income.thisMonth.total - expense.thisMonth.total,
          cash: income.thisMonth.cash - expense.thisMonth.cash,
          bank: income.thisMonth.bank - expense.thisMonth.bank,
        },
        last6Months: {
          total: income.last6Months.total - expense.last6Months.total,
          cash: income.last6Months.cash - expense.last6Months.cash,
          bank: income.last6Months.bank - expense.last6Months.bank,
        },
        thisSession: {
          total: income.thisSession.total - expense.thisSession.total,
          cash: income.thisSession.cash - expense.thisSession.cash,
          bank: income.thisSession.bank - expense.thisSession.bank,
        },
      };

      res.status(200).json({
        success: true,
        data: {
          income,
          expense,
          balance,
        },
      });
    } catch (error) {
      console.error("Error in getIncomeExpenseData:", error);
      res.status(200).json({
        success: true,
        data: {
          income: {
            today: { total: 0, cash: 0, bank: 0 },
            last7Days: { total: 0, cash: 0, bank: 0 },
            thisMonth: { total: 0, cash: 0, bank: 0 },
            last6Months: { total: 0, cash: 0, bank: 0 },
            thisSession: { total: 0, cash: 0, bank: 0 },
          },
          expense: {
            today: { total: 0, cash: 0, bank: 0 },
            last7Days: { total: 0, cash: 0, bank: 0 },
            thisMonth: { total: 0, cash: 0, bank: 0 },
            last6Months: { total: 0, cash: 0, bank: 0 },
            thisSession: { total: 0, cash: 0, bank: 0 },
          },
          balance: {
            today: { total: 0, cash: 0, bank: 0 },
            last7Days: { total: 0, cash: 0, bank: 0 },
            thisMonth: { total: 0, cash: 0, bank: 0 },
            last6Months: { total: 0, cash: 0, bank: 0 },
            thisSession: { total: 0, cash: 0, bank: 0 },
          },
        },
      });
    }
  },
};

/**
 * Helper function to compute dashboard statistics
 * Aggregates data from various models
 */
async function computeDashboardStats(schoolId) {
  // Get today's date range
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const todayDate = getTodayDateString();
  const dashboardTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

  // Last 7 days for weekly attendance
  const last7Days = new Date(today);
  last7Days.setDate(today.getDate() - 6);
  const studentAttendanceFilter = {
    $or: [
      { studentAdmission: { $exists: true, $ne: null } },
      { student: { $exists: true, $ne: null } },
    ],
  };

  // Parallel data fetching for better performance
  const [
    totalStudents,
    staffRecords,
    teacherRecords,
    todayAttendance,
    todayAbsent,
    totalAttendanceRecords,
    todayLegacyPayments,
    todayReceipts,
    feeDueStudentIds,
    newAdmissions,
    complaints,
    openComplaints,
    legacyLibraryBooks,
    resourceLibraryBooks,
    legacyIssuedBooks,
    resourceIssuedBooks,
    transportRoutes,
    studentsWithTransport,
    genderCounts,
    staffLeaves,
    birthdaysToday,
    birthdayStudents,
    totalFeeData,
    totalReceiptsData,
    weeklyAttendanceData,
    upcomingExamSchedules,
    schoolEvents,
    communicationEvents,
    upcomingHolidays,
    complaintsByStatus,
    complaintsByPriority,
  ] = await Promise.all([
    // Total students
    StudentAdmission.countDocuments({ school: schoolId, status: "Active" }),

    // Staff can be stored in either of these HR resources
    HumanResource.find({
      school: schoolId,
      resource: { $in: ["add-staff", "manage-staff"] },
      status: { $ne: "Inactive" },
    }).select("data status").lean(),

    // Legacy teacher accounts are still included in the staff totals
    Teacher.find({ school: schoolId }).select("email name").lean(),

    // Today's attendance (present)
    Attendance.countDocuments({
      ...studentAttendanceFilter,
      school: schoolId,
      date: { $gte: today, $lt: tomorrow },
      status: "Present",
    }),

    // Today's absent students
    Attendance.countDocuments({
      ...studentAttendanceFilter,
      school: schoolId,
      date: { $gte: today, $lt: tomorrow },
      status: "Absent",
    }),

    // Total attendance records for today
    Attendance.countDocuments({
      ...studentAttendanceFilter,
      school: schoolId,
      date: { $gte: today, $lt: tomorrow },
    }),

    // Today's legacy fee payments
    FeePayment.find({
      school: schoolId,
      paymentDate: { $gte: today, $lt: tomorrow },
      isReverted: false,
    })
      .select("amount receiptNumber")
      .lean(),

    // Today's StudentFeeReceipt payments (new Fee Collection module)
    StudentFeeReceipt.find({
      school: schoolId,
      status: "Active",
      $or: [
        { datePaid: { $gte: today, $lt: tomorrow } },
        {
          datePaid: {
            $gte: new Date(`${todayDate}T00:00:00.000Z`),
            $lte: new Date(`${todayDate}T23:59:59.999Z`),
          },
        },
      ],
    })
      .select("amountPaid receiptNo")
      .lean(),

    // Distinct students with pending/partial fees
    FeeCollection.distinct("student", {
      school: schoolId,
      status: { $in: ["Pending", "Partial"] },
    }),

    // New admissions (last 30 days)
    StudentAdmission.countDocuments({
      school: schoolId,
      admissionDate: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
    }),

    // Total complaints
    Complaint.countDocuments({ school: schoolId }),

    // Open complaints
    Complaint.countDocuments({
      school: schoolId,
      status: { $in: ["Open", "In Progress"] },
    }),

    // Legacy library books count
    LibraryBook.countDocuments({ school: schoolId }),

    // Library Catalogue books count (LibraryResource -> book-list)
    LibraryResource.countDocuments({
      school: schoolId,
      resource: "book-list",
      status: { $ne: "Inactive" },
    }),

    // Legacy issued books count
    BookIssue.countDocuments({
      school: schoolId,
      status: "Issued",
    }),

    // Library Issue Logs issued books count (LibraryResource -> issue-logs)
    LibraryResource.countDocuments({
      school: schoolId,
      resource: "issue-logs",
      $or: [
        { "data.action": "ISSUED" },
        { "data.action": { $exists: false }, status: "ISSUED" },
      ],
    }),

    // Transport routes count
    TransportRoute.countDocuments({ school: schoolId, status: "Active" }),

    // Students using transport
    StudentAdmission.countDocuments({
      school: schoolId,
      transportEnabled: true,
    }),

    // Gender distribution
    StudentAdmission.aggregate([
      {
        $match: {
          school: new mongoose.Types.ObjectId(schoolId),
          status: "Active",
        },
      },
      {
        $group: {
          _id: "$gender",
          count: { $sum: 1 },
        },
      },
    ]),

    // Staff leaves for today
    Leave.countDocuments({
      school: schoolId,
      applicant_type: "Teacher",
      status: "Approved",
      from_date: { $lte: today },
      to_date: { $gte: today },
    }),

    // Birthdays today
    StudentAdmission.countDocuments({
      school: schoolId,
      status: "Active",
      $expr: {
        $and: [
          { $eq: [{ $dayOfMonth: "$dateOfBirth" }, today.getDate()] },
          { $eq: [{ $month: "$dateOfBirth" }, today.getMonth() + 1] },
        ],
      },
    }),

    // Students with DOB for upcoming birthdays list
    StudentAdmission.find({
      school: schoolId,
      status: "Active",
      isDisabled: { $ne: true },
      dateOfBirth: { $ne: null },
    })
      .populate("class", "class_text")
      .select("firstName lastName rollNumber dateOfBirth class section photo")
      .lean(),

    // Total fee data (FeeCollection)
    FeeCollection.aggregate([
      { $match: { school: new mongoose.Types.ObjectId(schoolId) } },
      {
        $group: {
          _id: null,
          totalAmount: { $sum: "$amount" },
          paidAmount: { $sum: "$paidAmount" },
        },
      },
    ]),

    // Total collected receipts (StudentFeeReceipt)
    StudentFeeReceipt.aggregate([
      {
        $match: {
          school: new mongoose.Types.ObjectId(schoolId),
          status: "Active",
        },
      },
      {
        $group: {
          _id: null,
          totalPaid: { $sum: "$amountPaid" },
        },
      },
    ]),

    // Weekly attendance data
    Attendance.aggregate([
      {
        $match: {
          ...studentAttendanceFilter,
          school: new mongoose.Types.ObjectId(schoolId),
          date: { $gte: last7Days, $lt: tomorrow },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$date", timezone: dashboardTimeZone } },
          total: { $sum: 1 },
          present: {
            $sum: { $cond: [{ $eq: ["$status", "Present"] }, 1, 0] },
          },
          absent: {
            $sum: { $cond: [{ $eq: ["$status", "Absent"] }, 1, 0] },
          },
          halfDay: {
            $sum: { $cond: [{ $eq: ["$status", "Half Day"] }, 1, 0] },
          },
          late: {
            $sum: { $cond: [{ $eq: ["$status", "Late"] }, 1, 0] },
          },
          holiday: {
            $sum: { $cond: [{ $eq: ["$status", "Holiday"] }, 1, 0] },
          },
          leave: { $sum: 0 }, // Can be enhanced with leave tracking
        },
      },
      { $sort: { _id: 1 } },
    ]),

    // Upcoming exams from ExamSchedule
    ExamSchedule.find({
      school: schoolId,
      status: { $nin: ["Inactive", "Completed", "Draft"] },
    })
      .select("_id examName examType className section startDate endDate subjects status")
      .lean(),

    Event.find({
      school: schoolId,
      status: { $nin: ["cancelled", "Cancelled"] },
      $or: [
        { date: { $gte: today } },
        { endDate: { $gte: today } },
      ],
    })
      .select("_id title date endDate time location category status")
      .lean(),

    Communication.find({
      school: schoolId,
      resource: "events",
      status: "Active",
      "data.status": { $ne: "Inactive" },
      $or: [
        { "data.fromDate": { $gte: todayDate } },
        { "data.toDate": { $gte: todayDate } },
      ],
    })
      .select("_id data status")
      .lean(),

    Communication.countDocuments({
      school: schoolId,
      resource: "holidays",
      status: "Active",
      "data.status": { $ne: "Inactive" },
      $or: [
        { "data.fromDate": { $gte: todayDate } },
        { "data.toDate": { $gte: todayDate } },
      ],
    }),

    // Complaints by status
    Complaint.aggregate([
      { $match: { school: new mongoose.Types.ObjectId(schoolId) } },
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
        },
      },
    ]),

    // Complaints by priority
    Complaint.aggregate([
      { $match: { school: new mongoose.Types.ObjectId(schoolId) } },
      {
        $group: {
          _id: "$priority",
          count: { $sum: 1 },
        },
      },
    ]),
  ]);

  const staffByIdentity = new Map();
  staffRecords.forEach((record) => {
    const data = record.data || {};
    if (String(data.status || "").toLowerCase() === "inactive") return;
    const identity = String(
      data.email || data.username || data.contactNumber || data.name || record._id
    ).trim().toLowerCase();
    const role = String(data.staffRole || data.role || data.designation || "");
    const existing = staffByIdentity.get(identity);
    staffByIdentity.set(identity, {
      isTeacher: Boolean(existing?.isTeacher || /(teacher|teaching|tgt|pgt|prt|principal)/i.test(role)),
    });
  });
  teacherRecords.forEach((record) => {
    const identity = String(record.email || record.name || record._id).trim().toLowerCase();
    if (!staffByIdentity.has(identity)) {
      staffByIdentity.set(identity, { isTeacher: true });
    } else {
      staffByIdentity.get(identity).isTeacher = true;
    }
  });
  const totalStaff = staffByIdentity.size;
  const totalTeachers = [...staffByIdentity.values()].filter((record) => record.isTeacher).length;
  const upcomingEventsList = buildUpcomingEvents(schoolEvents, communicationEvents, todayDate, 10);
  const upcomingBirthdaysList = buildUpcomingBirthdays(birthdayStudents, todayDate, 10);
  const upcomingExamsList = buildUpcomingExamsFromSchedules(upcomingExamSchedules, todayDate, 10);

  // Calculate derived values
  const todayAttendancePercentage =
    totalAttendanceRecords > 0
      ? parseFloat(
          ((todayAttendance / totalAttendanceRecords) * 100).toFixed(2)
        )
      : 0;

  // Combine StudentFeeReceipt + non-duplicate legacy FeePayment for today's collection
  const seenReceiptNos = new Set(
    todayReceipts.map((r) => String(r.receiptNo || "").trim()).filter(Boolean)
  );
  const receiptTodayTotal = todayReceipts.reduce((sum, r) => sum + (Number(r.amountPaid) || 0), 0);
  const legacyTodayTotal = todayLegacyPayments.reduce((sum, p) => {
    const rNo = String(p.receiptNumber || "").trim();
    if (rNo && seenReceiptNos.has(rNo)) return sum;
    return sum + (Number(p.amount) || 0);
  }, 0);
  const todayCollection = Number((receiptTodayTotal + legacyTodayTotal).toFixed(2));
  const feeDueStudents = Array.isArray(feeDueStudentIds) ? feeDueStudentIds.length : 0;
  const libraryBooks = (Number(resourceLibraryBooks) || 0) + (Number(legacyLibraryBooks) || 0);
  const issuedBooks = (Number(resourceIssuedBooks) || 0) + (Number(legacyIssuedBooks) || 0);

  // Process gender ratio
  const genderRatio = { boys: 0, girls: 0, other: 0 };
  genderCounts.forEach((item) => {
    if (item._id && item._id.toLowerCase() === "male") {
      genderRatio.boys = item.count;
    } else if (item._id && item._id.toLowerCase() === "female") {
      genderRatio.girls = item.count;
    } else if (item._id) {
      genderRatio.other = item.count;
    }
  });

  // Staff calculations
  const staffPresent = totalTeachers - staffLeaves;
  const staffAbsent = 0; // Can be enhanced with teacher attendance tracking
  const staffLeave = staffLeaves;

  // Fee totals & percentages (combine FeeCollection with StudentFeeReceipt fallback)
  const feeColTotal = totalFeeData.length > 0 ? Number(totalFeeData[0].totalAmount) || 0 : 0;
  const feeColPaid = totalFeeData.length > 0 ? Number(totalFeeData[0].paidAmount) || 0 : 0;
  const receiptTotalPaid = totalReceiptsData.length > 0 ? Number(totalReceiptsData[0].totalPaid) || 0 : 0;
  const totalPaidAmount = Math.max(feeColPaid, receiptTotalPaid);
  const totalFeeAmount = Math.max(feeColTotal, totalPaidAmount);

  const feeCollectedPercentage =
    totalFeeAmount > 0
      ? Math.min(100, parseFloat(((totalPaidAmount / totalFeeAmount) * 100).toFixed(2)))
      : 0;
  const feePendingPercentage =
    totalFeeAmount > 0
      ? Math.max(0, parseFloat((((totalFeeAmount - totalPaidAmount) / totalFeeAmount) * 100).toFixed(2)))
      : 0;

  // Process complaint breakdown
  const complaintBreakdown = {
    total: complaints,
    inProgress: 0,
    resolved: 0,
    low: 0,
    medium: 0,
    high: 0,
    critical: 0,
  };

  complaintsByStatus.forEach((item) => {
    if (item._id === "In Progress") complaintBreakdown.inProgress = item.count;
    if (item._id === "Resolved") complaintBreakdown.resolved = item.count;
  });

  complaintsByPriority.forEach((item) => {
    if (item._id === "Low") complaintBreakdown.low = item.count;
    if (item._id === "Medium") complaintBreakdown.medium = item.count;
    if (item._id === "High") complaintBreakdown.high = item.count;
    if (item._id === "Critical") complaintBreakdown.critical = item.count;
  });

  const weeklyAttendanceByDate = new Map(weeklyAttendanceData.map((day) => [day._id, day]));
  const weeklyAttendance = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(last7Days);
    date.setDate(last7Days.getDate() + index);
    const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const day = weeklyAttendanceByDate.get(dateKey);
    const present = Number(day?.present) || 0;
    const total = Number(day?.total) || 0;
    return {
      date: dateKey,
      day: date.toLocaleDateString("en-US", { weekday: "short" }),
      total,
      present,
      absent: Number(day?.absent) || 0,
      halfDay: Number(day?.halfDay) || 0,
      late: Number(day?.late) || 0,
      holiday: Number(day?.holiday) || 0,
      leave: Number(day?.leave) || 0,
      percentage: total ? Number(((present / total) * 100).toFixed(2)) : 0,
    };
  });

  return {
    school: schoolId,
    totalStudents,
    activeStudents: totalStudents,
    totalTeachers,
    totalStaff,
    todayAttendancePercentage,
    todayPresent: todayAttendance,
    todayAbsent,
    totalAttendanceRecords,
    todayCollection,
    totalFeeAmount,
    totalPaidAmount,
    feeCollectedPercentage,
    feePendingPercentage,
    feeDueStudents,
    newAdmissions,
    complaints,
    openComplaints,
    birthdays: birthdaysToday,
    libraryBooks,
    issuedBooks,
    vehicles: {
      routes: transportRoutes,
      students: studentsWithTransport,
    },
    genderRatio,
    staffPresent,
    staffAbsent,
    staffLeave,
    pendingItems: {
      feeDues: feeDueStudents,
      complaints: openComplaints,
      overdueDocs: 0, // Can be enhanced with document tracking
    },
    upcomingHolidays,
    upcomingEventCount: upcomingEventsList.length,
    upcomingEvents: upcomingEventsList,
    todayBirthdays: upcomingBirthdaysList,
    weeklyAttendance,
    upcomingExams: upcomingExamsList,
    complaintBreakdown,
  };
}

/**
 * Helper function to format dashboard response
 * Converts model data to API response format
 */
function formatDashboardResponse(data) {
  const upcomingExamsList = (Array.isArray(data.upcomingExams) ? data.upcomingExams : []).slice(0, 10);
  const upcomingEventsList = (Array.isArray(data.upcomingEvents) ? data.upcomingEvents : []).slice(0, 10);
  const upcomingBirthdaysList = (Array.isArray(data.todayBirthdays) ? data.todayBirthdays : []).slice(0, 10);
  const nextExam = upcomingExamsList[0];

  return {
    totalStudents: data.totalStudents,
    totalTeachers: data.totalTeachers,
    totalStaff: data.totalStaff,
    todayAttendancePercentage: data.todayAttendancePercentage,
    todayPresent: data.todayPresent,
    todayCollection: data.todayCollection,
    absentToday: data.todayAbsent,
    feeDueStudents: data.feeDueStudents,
    newAdmissions: data.newAdmissions,
    complaints: data.openComplaints,
    birthdays: data.birthdays,
    libraryBooks: data.libraryBooks || 0,
    issuedBooks: data.issuedBooks || 0,
    libraryIssued: data.issuedBooks || 0,
    vehicles: data.vehicles,
    upcomingHolidays: data.upcomingHolidays,
    upcomingEvents: upcomingEventsList.length,
    upcomingEventsList,
    genderRatio: data.genderRatio,
    staffPresent: data.staffPresent,
    staffAbsent: data.staffAbsent,
    staffLeave: data.staffLeave,
    totalFeeAmount: data.totalFeeAmount || 0,
    totalPaidAmount: data.totalPaidAmount || 0,
    feeCollected: data.feeCollectedPercentage,
    feePending: data.feePendingPercentage,
    pendingItems: data.pendingItems,
    weeklyAttendance: data.weeklyAttendance || [],
    upcomingExams: upcomingExamsList.length,
    upcomingExamsList,
    upcomingExamTitle: nextExam
      ? [nextExam.examName, nextExam.subject].filter(Boolean).join(" - ")
      : "No upcoming exams",
    upcomingBirthdays: upcomingBirthdaysList.length,
    upcomingBirthdaysList,
    todayBirthdays: upcomingBirthdaysList,
    complaintBreakdown: data.complaintBreakdown || {
      total: 0,
      inProgress: 0,
      resolved: 0,
      low: 0,
      medium: 0,
      high: 0,
      critical: 0,
    },
  };
}
