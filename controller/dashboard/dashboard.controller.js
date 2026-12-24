const mongoose = require("mongoose");

// Import Models
const Dashboard = require("../../model/dashboard/dashboard.model");
const StudentAdmission = require("../../model/studentInformation/studentAdmission.model");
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
      class: className,
      section,
      photo: String(student.photo || "").trim(),
      date: new Date(`${dateKey}T00:00:00.000Z`),
      isToday: nextUtc === todayUtc,
      daysAway: Math.round((nextUtc - todayUtc) / 86400000),
    });
  });

  items.sort((a, b) => a.daysAway - b.daysAway || a.name.localeCompare(b.name));
  return items.slice(0, limit).map(({ daysAway, ...rest }) => rest);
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
        .select("firstName lastName photo class")
        .limit(10);

      res.status(200).json({
        success: true,
        data: birthdays,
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
      // Helper functions (same as myProfile.controller.js)
      const HumanResource = require("../../model/humanResource.model");
      const School = require("../../model/role/school.model");
      const ViceAdmin = require("../../model/role/viceAdmin.model");
      const Accountant = require("../../model/role/accountant.model");
      const Receptionist = require("../../model/role/receptionist.model");
      const Librarian = require("../../model/role/librarian.model");
      const Student = require("../../model/role/student.model");
      const Parent = require("../../model/role/parent.model");
      const StudentAdmission = require("../../model/studentInformation/studentAdmission.model");
      
      const getSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id || null;
      const getUserId = (req) => req.user?.id || req.user?._id || null;
      
      const splitName = (n) => {
        const parts = String(n || "").trim().split(/\s+/);
        return { firstName: parts[0] || "", lastName: parts.slice(1).join(" ") || "" };
      };
      
      const resolveRoleModel = (role = "") => {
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
      
      const resolveLoggedInUserDoc = async (req) => {
        const userId = getUserId(req);
        const school = getSchoolId(req);
        const Model = resolveRoleModel(req.user?.role);

        const [userDoc, schoolDoc] = await Promise.all([
          Model && userId ? Model.findById(userId).select("-password").lean() : null,
          school ? School.findById(school).select("school_name owner_name email phone address city state school_image").lean() : null,
        ]);

        return { userDoc, schoolDoc };
      };
      
      const findStaffRecordForUser = async (req, userDoc) => {
        const school = getSchoolId(req);
        const userId = getUserId(req);
        const userEmail = String(userDoc?.email || req.user?.email || "").trim().toLowerCase();
        const userUsername = String(userDoc?.username || req.user?.username || "").trim().toLowerCase();
        const userName = String(
          userDoc?.owner_name || userDoc?.name || req.user?.owner_name || req.user?.name || req.user?.username || ""
        )
          .trim()
          .toLowerCase();

        const staffRecords = await HumanResource.find({
          school,
          resource: { $in: ["add-staff", "manage-staff"] },
        }).lean();

        const matched = staffRecords.find((s) => {
          const d = s.data || {};
          if (userId && String(s._id) === String(userId)) return true;
          const sEmail = String(d.email || "").trim().toLowerCase();
          const sUsername = String(d.username || "").trim().toLowerCase();
          const sName = String(
            d.name || `${d.firstName || ""} ${d.lastName || ""}`.trim() || ""
          )
            .trim()
            .toLowerCase();
          if (userEmail && sEmail && sEmail === userEmail) return true;
          if (userUsername && sUsername && sUsername === userUsername) return true;
          if (userName && sName && sName === userName) return true;
          return false;
        });

        return matched || null;
      };
      
      // Get profile data (same as My Profile page)
      const school = getSchoolId(req);
      const userId = getUserId(req);
      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
      const { userDoc, schoolDoc } = await resolveLoggedInUserDoc(req);

      if (roleUpper === "STUDENT" || roleUpper === "PARENT") {
        const admissionFilter =
          roleUpper === "STUDENT"
            ? { school, studentUser: userId }
            : { school, parentUser: userId };
        const admissionDoc = await StudentAdmission.findOne(admissionFilter)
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
        const nameParts = splitName(rawName);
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
              image_url: admissionDoc?.photo || userDoc?.student_image || "",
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

      const staffDoc = await findStaffRecordForUser(req, userDoc);
      
      // Build profile data exactly like My Profile does
      const staffData = staffDoc?.data || {};
      const displayName =
        userDoc?.owner_name ||
        userDoc?.name ||
        staffData.name ||
        req.user?.owner_name ||
        req.user?.name ||
        req.user?.username ||
        "";
      
      const fallbackName = splitName(displayName);
      
      const firstName = staffData.firstName ||
        (staffData.name ? splitName(staffData.name).firstName : fallbackName.firstName) ||
        "";
      const lastName = staffData.lastName ||
        (staffData.name ? splitName(staffData.name).lastName : fallbackName.lastName) ||
        "";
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
        req.user?.staffRole ||
        (firstRbacRole ? firstRbacRole.replace(/_/g, " ") : "") ||
        req.user?.role ||
        "";
      
      const email = userDoc?.email || staffData.email || req.user?.email || "";
      const image = userDoc?.school_image || 
        userDoc?.teacher_image || 
        userDoc?.accountant_image || 
        userDoc?.librarian_image || 
        userDoc?.receptionist_image || 
        staffData.image || 
        "";
      const schoolName = schoolDoc?.school_name || req.user?.school_name || "";

      if (!firstName && !lastName) {
        return res.status(404).json({
          success: false,
          message: "Staff member not found",
        });
      }

      // Build response with proper fields
      const responseData = {
        firstName,
        lastName,
        email,
        phone: staffData.phone || staffData.contactNumber || userDoc?.phone || "",
        role: String(resolvedRole).replace(/_/g, " ").toUpperCase(),
        designation,
        school_name: schoolName,
        image_url: image,
      };

      res.status(200).json({
        success: true,
        data: { user: responseData },
      });
    } catch (error) {
      console.error("Error in getStaffDashboard:", error);
      res.status(500).json({
        success: false,
        message: "Server Error in Getting Staff Dashboard. Try later",
      });
    }
  },

  getStudentDashboard: async (req, res) => {
    try {
      const School = require("../../model/role/school.model");
      const Student = require("../../model/role/student.model");
      const Parent = require("../../model/role/parent.model");
      const StudentAdmission = require("../../model/studentInformation/studentAdmission.model");
      const StudentFeeAssignment = require("../../model/studentFee/studentFeeAssignment.model");
      const Homework = require("../../model/homework.model");
      const Notice = require("../../model/notice.model");

      const schoolId = req.user?.schoolId || req.user?.school || req.user?.id || null;
      const userId = req.user?.id || req.user?._id || null;
      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();

      const admissionFilter =
        roleUpper === "PARENT"
          ? { school: schoolId, parentUser: userId }
          : { school: schoolId, studentUser: userId };

      const [schoolDoc, userDoc, admissionDoc] = await Promise.all([
        schoolId ? School.findById(schoolId).select("school_name school_image address phone").lean() : null,
        userId
          ? (roleUpper === "PARENT" ? Parent : Student).findById(userId).select("-password").lean()
          : null,
        schoolId && userId
          ? StudentAdmission.findOne(admissionFilter).populate("class", "class_text").lean()
          : null,
      ]);

      let totalFeeDue = 0;
      if (admissionDoc?._id && schoolId) {
        try {
          const feeDocs = await StudentFeeAssignment.find({
            school: schoolId,
            student: admissionDoc._id,
          })
            .select("balanceAmount dueAmount netAmount paidAmount")
            .lean();
          totalFeeDue = feeDocs.reduce((sum, item) => {
            if (typeof item.balanceAmount === "number") return sum + Math.max(0, item.balanceAmount);
            if (typeof item.dueAmount === "number") return sum + Math.max(0, item.dueAmount);
            const net = Number(item.netAmount || 0);
            const paid = Number(item.paidAmount || 0);
            return sum + Math.max(0, net - paid);
          }, 0);
        } catch {
          totalFeeDue = 0;
        }
      }

      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);

      const hwFilter = { school: schoolId };
      if (admissionDoc?.class?._id) hwFilter.class = admissionDoc.class._id;

      const [recentHomework, upcomingEvents, upcomingHolidays, notices] = await Promise.all([
        schoolId
          ? Homework.find(hwFilter).sort({ createdAt: -1 }).limit(5).select("title subject dueDate createdAt").lean().catch(() => [])
          : [],
        schoolId
          ? Event.find({ school: schoolId, startDate: { $gte: todayStart } }).sort({ startDate: 1 }).limit(5).select("title startDate eventType").lean().catch(() => [])
          : [],
        schoolId
          ? Holiday.find({ school: schoolId, startDate: { $gte: todayStart } }).sort({ startDate: 1 }).limit(5).select("title startDate endDate").lean().catch(() => [])
          : [],
        schoolId
          ? Notice.find({ school: schoolId }).sort({ createdAt: -1 }).limit(5).select("title message audience createdAt").lean().catch(() => [])
          : [],
      ]);

      const studentName = admissionDoc
        ? `${admissionDoc.firstName || ""} ${admissionDoc.lastName || ""}`.trim()
        : userDoc?.name || req.user?.name || "Student";
      const classLabel = admissionDoc?.class?.class_text
        ? `${admissionDoc.class.class_text}${admissionDoc.section ? ` - ${admissionDoc.section}` : ""}`
        : "";

      return res.status(200).json({
        success: true,
        data: {
          student: {
            id: admissionDoc?._id || userId,
            name: studentName,
            admissionNo: admissionDoc?.admissionNo || "",
            className: classLabel,
            rollNumber: admissionDoc?.rollNumber || "",
            fatherName: admissionDoc?.fatherName || "",
            photo: admissionDoc?.photo || userDoc?.student_image || "",
            email: userDoc?.email || req.user?.email || "",
            role: roleUpper || "STUDENT",
          },
          school: {
            name: schoolDoc?.school_name || req.user?.school_name || "",
            image: schoolDoc?.school_image || "",
          },
          totalFeeDue,
          recentHomework,
          upcomingEvents,
          upcomingHolidays,
          notices,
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

      let attendanceRecords = [];
      if (roleUpper === "STUDENT" || roleUpper === "PARENT") {
        const StudentAdmission = require("../../model/studentInformation/studentAdmission.model");
        const admissionFilter =
          roleUpper === "PARENT"
            ? { school: schoolId, parentUser: staffId }
            : { school: schoolId, studentUser: staffId };
        const admission = schoolId && staffId
          ? await StudentAdmission.findOne(admissionFilter).select("_id studentUser").lean()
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
        const HumanResource = require("../../model/humanResource.model");
        const monthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-`;

        // Resolve matching HumanResource staff record(s) for this logged-in user
        const userEmail = String(req.user?.email || "").trim().toLowerCase();
        const userUsername = String(req.user?.username || "").trim().toLowerCase();
        const userName = String(req.user?.name || req.user?.owner_name || "").trim().toLowerCase();

        const staffRecords = await HumanResource.find({
          school: schoolId,
          resource: { $in: ["add-staff", "manage-staff"] },
        })
          .select("_id data.email data.username data.name data.firstName data.lastName")
          .lean();

        const matchedStaffIds = staffRecords
          .filter((s) => {
            const d = s.data || {};
            if (staffId && String(s._id) === String(staffId)) return true;
            const sEmail = String(d.email || "").trim().toLowerCase();
            const sUsername = String(d.username || "").trim().toLowerCase();
            const sName = String(d.name || `${d.firstName || ""} ${d.lastName || ""}`.trim()).trim().toLowerCase();
            if (userEmail && sEmail && sEmail === userEmail) return true;
            if (userUsername && sUsername && sUsername === userUsername) return true;
            if (userName && sName && sName === userName) return true;
            return false;
          })
          .map((s) => String(s._id));

        const staffIdCandidates = [...new Set([String(staffId || ""), ...matchedStaffIds].filter(Boolean))];

        const hrAttDocs = staffIdCandidates.length
          ? await HumanResource.find({
              school: schoolId,
              resource: "staff-attendance",
              "data.date": { $regex: `^${monthPrefix}` },
              "data.staffId": { $in: staffIdCandidates },
            })
              .select("data.status data.date")
              .lean()
          : [];

        if (hrAttDocs.length > 0) {
          attendanceRecords = hrAttDocs.map((doc) => ({
            status: doc.data?.status || "",
            date: doc.data?.date || "",
          }));
        } else {
          // Fallback to legacy Attendance collection if present
          attendanceRecords = await Attendance.find({
            school: schoolId,
            userId: staffId,
            userType: { $in: ["Teacher", "Staff"] },
            date: { $gte: firstDay, $lte: lastDay },
          })
            .select("status date")
            .lean();
        }
      }

      // Calculate stats (case-insensitive)
      const norm = (s) => String(s || "").trim().toLowerCase();
      const present = attendanceRecords.filter((r) => norm(r.status) === "present").length;
      const absent = attendanceRecords.filter((r) => norm(r.status) === "absent").length;
      const leave = attendanceRecords.filter(
        (r) => norm(r.status) === "leave" || norm(r.status) === "on leave"
      ).length;
      const total = attendanceRecords.length;

      const percentage = total > 0 ? Math.round((present / total) * 100) : 0;

      res.status(200).json({
        success: true,
        data: {
          percentage,
          present,
          absent,
          leave,
          total,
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
          date: { $gte: today },
          status: { $nin: ["cancelled", "Cancelled"] },
        })
          .select("title date description")
          .sort({ date: 1 })
          .limit(5)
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
          .select("data")
          .sort({ "data.fromDate": 1 })
          .limit(5)
          .lean(),
      ]);
      const events = [
        ...schoolEvents,
        ...communicationEvents.map((record) => ({
          _id: record._id,
          title: record.data?.eventName || record.data?.title || "Event",
          date: record.data?.fromDate || record.data?.toDate,
          description: record.data?.description || "",
        })),
      ]
        .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
        .slice(0, 5);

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
      const todayDate = getTodayDateString();
      const communicationHolidays = await Communication.find({
        school: schoolId,
        resource: "holidays",
        status: "Active",
        "data.status": { $ne: "Inactive" },
        $or: [
          { "data.fromDate": { $gte: todayDate } },
          { "data.toDate": { $gte: todayDate } },
        ],
      })
        .select("data")
        .sort({ "data.fromDate": 1 })
        .limit(5)
        .lean();
      const holidays = communicationHolidays.map((record) => ({
        _id: record._id,
        title: record.data?.holidayName || record.data?.title || "Holiday",
        date: record.data?.fromDate || record.data?.toDate,
        description: record.data?.description || "",
      }));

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
      const limit = parseInt(req.query.limit) || 5;
      const [legacyNotices, circularRecords] = await Promise.all([
        (async () => {
          try {
            const Notice = require("../../model/notice.model");
            return await Notice.find({ school: schoolId, audience: "teacher" })
              .select("title message date createdAt")
              .sort({ date: -1, createdAt: -1 })
              .lean();
          } catch (error) {
            return [];
          }
        })(),
        Communication.find({
          school: schoolId,
          resource: "circular",
        }).sort({ createdAt: -1 }).lean(),
      ]);

      const legacyItems = legacyNotices.map((notice) => ({
        _id: String(notice._id),
        title: notice.title || "Notice",
        description: notice.message || "",
        createdAt: notice.date || notice.createdAt,
        type: "notice",
      }));

      const circularItems = circularRecords
        .filter((record) => {
          const data = record.data || {};
          if ((data.audience || "student") !== "staff") return false;
          if ((data.status || record.status || "Active") !== "Active") return false;
          return true;
        })
        .map((record) => {
          const data = record.data || {};
          return {
            _id: String(record._id),
            title: "Staff Circular",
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
      .select("firstName lastName dateOfBirth class section photo")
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
