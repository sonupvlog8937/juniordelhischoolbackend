const mongoose = require("mongoose");
const AdmissionEnquiry = require("../../model/frontOffice/admissionEnquiry.model");
const PhoneCallLog = require("../../model/frontOffice/phoneCallLog.model");
const Complaint = require("../../model/frontOffice/complaint.model");
const VisitorBook = require("../../model/frontOffice/visitorBook.model");
const ChatTicket = require("../../model/chatTicket.model");
const UserActivity = require("../../model/userActivity.model");
const Teacher = require("../../model/role/teacher.model");
const Student = require("../../model/role/student.model");
const Parent = require("../../model/role/parent.model");
const { sortByRollAsc } = require("../../utils/studentRollSort");
const Accountant = require("../../model/role/accountant.model");
const Librarian = require("../../model/role/librarian.model");
const Receptionist = require("../../model/role/receptionist.model");
const ViceAdmin = require("../../model/role/viceAdmin.model");
const StudentAdmission = require("../../model/studentInformation/studentAdmission.model");
const AcademicClass = require("../../model/class.model");
const Section = require("../../model/section.model");
const Attendance = require("../../model/attendance.model");
const FeePayment = require("../../model/feeCollections/feePayment.model");
const FeeCollection = require("../../model/feeCollections/feeCollection.model");
const Examination = require("../../model/examination.model");
const Event = require("../../model/event.model");
const Communication = require("../../model/communication.model");
const LibraryBook = require("../../model/library.model");
const BookIssue = require("../../model/bookIssue.model");
const InventoryItem = require("../../model/inventory/inventoryItem.model");
const TransportRoute = require("../../model/transport.model");
const Leave = require("../../model/leave.model");
const Homework = require("../../model/homework.model");
const Notice = require("../../model/notice.model");

const schoolObjectId = (id) => new mongoose.Types.ObjectId(id);
const dateRange = (days) => {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - days);
  return { start, end };
};

const getFollowUpDashboard = async (req, res) => {
  try {
    const school = schoolObjectId(req.user.schoolId);
    const { start, end } = dateRange(30);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const nextWeek = new Date(today);
    nextWeek.setDate(nextWeek.getDate() + 7);

    const [enquiries, calls, upcoming, overdue, active, converted, unassigned, todayFollowUps] = await Promise.all([
      AdmissionEnquiry.countDocuments({ school }),
      PhoneCallLog.countDocuments({ school }),
      AdmissionEnquiry.countDocuments({ school, followUpDate: { $gte: today, $lte: nextWeek }, status: { $nin: ["Converted", "Closed"] } }),
      AdmissionEnquiry.countDocuments({ school, followUpDate: { $lt: today }, status: { $nin: ["Converted", "Closed"] } }),
      AdmissionEnquiry.countDocuments({ school, status: { $in: ["New", "Follow-up", "In Progress", "Interested"] } }),
      AdmissionEnquiry.countDocuments({ school, status: "Converted" }),
      AdmissionEnquiry.countDocuments({ school, $or: [{ assignedTo: { $exists: false } }, { assignedTo: null }, { assignedTo: "" }] }),
      AdmissionEnquiry.countDocuments({ school, followUpDate: { $gte: today, $lt: tomorrow } }),
    ]);

    // Class-wise breakdown aggregation
    const classWiseBreakdown = await AdmissionEnquiry.aggregate([
      { $match: { school } },
      {
        $group: {
          _id: "$classInterested",
          total: { $sum: 1 },
          converted: { $sum: { $cond: [{ $eq: ["$status", "Converted"] }, 1, 0] } },
          active: { $sum: { $cond: [{ $in: ["$status", ["New", "Follow-up", "In Progress", "Interested"]] }, 1, 0] } },
        },
      },
      { $sort: { total: -1 } },
      { $limit: 10 },
    ]);

    // PRM-wise performance aggregation
    const prmWisePerformance = await AdmissionEnquiry.aggregate([
      { $match: { school, assignedTo: { $exists: true, $ne: null } } },
      {
        $group: {
          _id: "$assignedTo",
          prmName: { $first: "$assignedTo" },
          assigned: { $sum: 1 },
          converted: { $sum: { $cond: [{ $eq: ["$status", "Converted"] }, 1, 0] } },
        },
      },
      { $sort: { assigned: -1 } },
      { $limit: 10 },
    ]);

    const [recentEnquiries, recentCalls] = await Promise.all([
      AdmissionEnquiry.find({ school })
        .select("studentName guardianName contactNumber classInterested followUpDate status priority assignedTo")
        .sort({ followUpDate: 1, createdAt: -1 })
        .limit(10)
        .lean(),
      PhoneCallLog.find({ school, $or: [{ followUpDate: { $gte: start, $lte: end } }, { followUpDate: { $exists: false } }] })
        .select("name phone followUpDate callType")
        .sort({ followUpDate: 1 })
        .limit(10)
        .lean(),
    ]);

    return res.json({
      success: true,
      data: {
        total: enquiries + calls,
        active,
        converted,
        upcoming,
        pending: upcoming,
        todayFollowUps,
        unassigned,
        overdue,
        completed: converted,
        enquiries: recentEnquiries,
        calls: recentCalls,
        classWiseBreakdown,
        prmWisePerformance,
      },
    });
  } catch (error) {
    console.error("❌ Follow-up Dashboard Error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to fetch follow-up dashboard",
      error: error.message,
    });
  }
};

const getComplaintDashboard = async (req, res) => {
  try {
    const school = schoolObjectId(req.user.schoolId);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const page = Math.max(parseInt(req.query.page || "1", 10), 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit || "10", 10), 1), 100);
    const complaintFilter = { school };
    if (req.query.status && req.query.status !== "all") complaintFilter.status = req.query.status;
    if (req.query.priority && req.query.priority !== "all") complaintFilter.priority = req.query.priority;
    if (req.query.from || req.query.to) {
      complaintFilter.date = {};
      if (req.query.from) complaintFilter.date.$gte = new Date(req.query.from);
      if (req.query.to) {
        const to = new Date(req.query.to);
        to.setHours(23, 59, 59, 999);
        complaintFilter.date.$lte = to;
      }
    }

    const [
      total,
      pending,
      inProgress,
      resolved,
      unresolved,
      todays,
      priorities,
      statusBreakdown,
      complaints,
      complaintCount,
      statusOptions,
      priorityOptions,
    ] = await Promise.all([
      Complaint.countDocuments({ school }),
      Complaint.countDocuments({ school, status: "Open" }),
      Complaint.countDocuments({ school, status: "In Progress" }),
      Complaint.countDocuments({ school, status: { $in: ["Resolved", "Closed"] } }),
      Complaint.countDocuments({ school, status: { $in: ["Open", "In Progress"] } }),
      Complaint.countDocuments({ school, date: { $gte: today } }),
      Complaint.aggregate([{ $match: { school } }, { $group: { _id: "$priority", count: { $sum: 1 } } }]),
      Complaint.aggregate([{ $match: { school } }, { $group: { _id: "$status", count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
      Complaint.find(complaintFilter).sort({ date: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Complaint.countDocuments(complaintFilter),
      Complaint.distinct("status", { school }).then((values) => values.sort((a, b) => a.localeCompare(b))),
      Complaint.distinct("priority", { school }).then((values) => values.sort((a, b) => a.localeCompare(b))),
    ]);

    const priority = {};
    priorities.forEach((item) => {
      if (item._id) {
        priority[item._id] = item.count;
      }
    });

    const actionBreakdown = statusBreakdown.map((item) => ({
      label: item._id || 'Unknown',
      value: item.count,
    }));

    return res.json({
      success: true,
      data: {
        total,
        pending,
        inProgress,
        resolved,
        unresolved,
        todays,
        priority,
        complaints: complaints.map((complaint) => ({
          ...complaint,
          complaint: complaint.description || "",
          grade: complaint.grade || "",
          section: complaint.section || "",
          complaintType: complaint.complaintType || complaint.type || "",
          actionTaken: complaint.actionTaken || complaint.status || "",
          user: complaint.assignedTo || "",
        })),
        statusOptions,
        priorityOptions,
        actionBreakdown,
        pagination: {
          page,
          limit,
          total: complaintCount,
          totalPages: Math.max(Math.ceil(complaintCount / limit), 1),
        },
      },
    });
  } catch (error) { return res.status(500).json({ success: false, message: "Unable to fetch complaint dashboard", error: error.message }); }
};

const getVisitorDashboard = async (req, res) => {
  try {
    const school = schoolObjectId(req.user.schoolId);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const weekStart = new Date(today); weekStart.setDate(today.getDate() - 6);
    const [total, todaysVisitors, currentlyInside, checkedOutToday, thisWeek, thisMonth, dailyVisitors, visitors, visitorTypes] = await Promise.all([
      VisitorBook.countDocuments({ school }),
      VisitorBook.countDocuments({ school, date: { $gte: today } }),
      VisitorBook.countDocuments({ school, status: "In" }),
      VisitorBook.countDocuments({ school, status: "Out", outTime: { $gte: today } }),
      VisitorBook.countDocuments({ school, date: { $gte: weekStart } }),
      VisitorBook.countDocuments({ school, date: { $gte: monthStart } }),
      VisitorBook.aggregate([{ $match: { school, date: { $gte: weekStart } } }, { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$date" } }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
      VisitorBook.find({ school }).sort({ date: -1 }).limit(20).lean(),
      VisitorBook.distinct("meetingWith", { school, meetingWith: { $nin: ["", null] } }),
    ]);
    const normalizedVisitors = visitors.map((visitor) => ({
      ...visitor,
      visitorName: visitor.visitorName || "",
      visitorType: visitor.visitorType || visitor.meetingWith || "Other",
      meetingWith: visitor.meetingPersonName || visitor.meetingWith || "",
      purpose: visitor.purpose || "",
      status: visitor.status || "In",
    }));
    const types = [...new Set([...(visitorTypes || []), "Parent", "Vendor", "Guest", "Interview Candidate", "Staff", "Other"].filter(Boolean))];
    return res.json({
      success: true,
      data: {
        total,
        todaysVisitors,
        currentlyInside,
        checkedOutToday,
        thisWeek,
        thisMonth,
        dailyVisitors,
        visitors: normalizedVisitors,
        visitorTypes: types,
      },
    });
  } catch (error) { return res.status(500).json({ success: false, message: "Unable to fetch visitor dashboard", error: error.message }); }
};

const getChatDashboard = async (req, res) => {
  try {
    const school = schoolObjectId(req.user.schoolId);
    const page = Math.max(parseInt(req.query.page || "1", 10), 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit || "10", 10), 1), 100);
    const status = req.query.status && req.query.status !== "All" ? req.query.status : null;
    const search = String(req.query.search || "").trim();
    const filter = { school };
    if (status) filter.status = status;
    if (search) {
      const rx = { $regex: search, $options: "i" };
      filter.$or = [
        { ticketNumber: rx },
        { subject: rx },
        { category: rx },
        { student: rx },
        { assignedTo: rx },
      ];
    }
    const [total, open, inProgress, resolved, closed, reopened, tickets, filteredCount, statusBreakdown] = await Promise.all([
      ChatTicket.countDocuments({ school }),
      ChatTicket.countDocuments({ school, status: "Open" }),
      ChatTicket.countDocuments({ school, status: "In Progress" }),
      ChatTicket.countDocuments({ school, status: { $in: ["Resolved", "Closed"] } }),
      ChatTicket.countDocuments({ school, status: "Closed" }),
      ChatTicket.countDocuments({ school, reopened: true }),
      ChatTicket.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      ChatTicket.countDocuments(filter),
      ChatTicket.aggregate([
        { $match: { school } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
    ]);
    const statusCounts = {};
    statusBreakdown.forEach((item) => { if (item._id) statusCounts[item._id] = item.count; });
    return res.json({
      success: true,
      data: {
        total,
        open,
        inProgress,
        resolved,
        closed,
        reopened,
        tickets,
        statusCounts,
        pagination: { page, limit, total: filteredCount, totalPages: Math.max(Math.ceil(filteredCount / limit), 1) },
      },
    });
  } catch (error) { return res.status(500).json({ success: false, message: "Unable to fetch chat dashboard", error: error.message }); }
};

const getUserActivityDashboard = async (req, res) => {
  try {
    const school = schoolObjectId(req.user.schoolId);
    const requestedDays = Math.max(Number.parseInt(req.query.days, 10) || 7, 1);
    const requestedPage = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
    const requestedLimit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 10, 1), 100);
    const requestedSearch = String(req.query.search || "").trim().toLowerCase();
    const requestedRole = String(req.query.role || "all");
    const requestedStatus = String(req.query.status || "all");
    const { start, end } = dateRange(requestedDays);
    
    console.log('📊 User Activity Dashboard Request:');
    console.log('  - School ID:', school);
    console.log('  - Days:', requestedDays);
    console.log('  - Date Range:', start, 'to', end);
    
    const userModels = [["Teacher", Teacher], ["Student", Student], ["Parent", Parent], ["Accountant", Accountant], ["Librarian", Librarian], ["Receptionist", Receptionist], ["Principal", ViceAdmin]];
    const [registeredUsers, activeNames, activeTodayNames, failed, dailyActivity, activityRows, roleActivity] = await Promise.all([
      Promise.all(userModels.map(async ([role, Model]) => (await Model.find({ school }).select("name email status").lean()).map((row) => ({ _id: row._id, user: row.name || row.email, email: row.email || "", role, registeredStatus: row.status || "Active" })))).then((groups) => groups.flat()),
      UserActivity.distinct("user", { school, createdAt: { $gte: start, $lte: end }, status: "Success" }),
      UserActivity.distinct("user", { school, createdAt: { $gte: new Date(new Date().setHours(0, 0, 0, 0)) }, status: "Success" }),
      UserActivity.countDocuments({ school, status: "Failed", createdAt: { $gte: start } }),
      UserActivity.aggregate([{ $match: { school, createdAt: { $gte: start, $lte: end } } }, { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
      UserActivity.aggregate([{ $match: { school } }, { $sort: { createdAt: -1 } }, { $group: { _id: "$user", user: { $first: "$user" }, status: { $first: "$status" }, action: { $first: "$action" }, createdAt: { $first: "$createdAt" } } }]),
      UserActivity.aggregate([{ $match: { school, createdAt: { $gte: start, $lte: end }, status: "Success" } }, { $group: { _id: { role: "$role", user: "$user" } } }, { $group: { _id: "$_id.role", active: { $sum: 1 } } }, { $project: { _id: 0, role: "$_id", active: 1 } }]),
    ]);
    
    console.log('  - Registered Users:', registeredUsers.length);
    console.log('  - Active Names (period):', activeNames.length);
    console.log('  - Active Today:', activeTodayNames.length);
    console.log('  - UserActivity Records:', activityRows.length);
    console.log('  - Role Activity:', roleActivity);
    
    const activityByUser = new Map(activityRows.map((row) => [String(row.user || "").trim().toLowerCase(), row]));
    const users = registeredUsers.map((registered) => {
      const activity = activityByUser.get(String(registered.user || "").trim().toLowerCase()) || activityByUser.get(String(registered.email || "").trim().toLowerCase());
      const registeredStatus = String(registered.registeredStatus || "").toLowerCase();
      const explicitlyInactive = ["inactive", "disabled", "rejected"].includes(registeredStatus);
      const status = explicitlyInactive
        ? "Inactive"
        : activity
          ? (activity.status === "Success" ? "Active" : "Inactive")
          : "Never";
      return { ...registered, action: activity?.action || "", createdAt: activity?.createdAt || null, status };
    });
    const names = (rows) => new Set(rows.map((name) => String(name).trim().toLowerCase()));
    const activeNameSet = names(activeNames);
    const activeTodaySet = names(activeTodayNames);
    const active = users.filter((user) => user.status === "Active").length;
    const inactive = users.filter((user) => user.status === "Inactive").length;
    const activeToday = users.filter((user) => activeTodaySet.has(String(user.user).trim().toLowerCase())).length;
    const roleTotals = users.reduce((map, user) => { map[user.role] = (map[user.role] || 0) + 1; return map; }, {});
    const roleActive = roleActivity.reduce((map, item) => { map[String(item.role || "").trim().toLowerCase()] = item.active; return map; }, {});
    const activeUserNames = names(activeNames);
    const roleWiseUtilization = Object.entries(roleTotals).map(([role, total]) => {
      const aggregationActive = roleActive[String(role).trim().toLowerCase()] || 0;
      const reconciledActive = users.filter((user) =>
        user.role === role && activeUserNames.has(String(user.user || "").trim().toLowerCase())
      ).length;
      return {
        role,
        total,
        active: Math.max(aggregationActive, reconciledActive),
        activeToday: 0,
      };
    });
    const totalUsers = users.length;
    const neverLoggedIn = users.filter((user) => user.status === "Never").length;
    
    const roleOptions = [...new Set(users.map((user) => user.role).filter(Boolean))];
    console.log('  - Role Options:', roleOptions);
    console.log('  - Total Users:', totalUsers);
    console.log('  - Active:', active);
    console.log('  - Inactive:', inactive);
    console.log('  - Never Logged In:', neverLoggedIn);
    
    const filteredUsers = users.filter((user) => {
      const text = `${user.user} ${user.email} ${user.role}`.toLowerCase();
      return (!requestedSearch || text.includes(requestedSearch)) && (requestedRole === "all" || user.role === requestedRole) && (requestedStatus === "all" || user.status === requestedStatus);
    });
    const totalRecords = filteredUsers.length;
    const pageCount = Math.max(Math.ceil(totalRecords / requestedLimit), 1);
    const safePage = Math.min(requestedPage, pageCount);
    const pagedUsers = filteredUsers.slice((safePage - 1) * requestedLimit, safePage * requestedLimit);
    return res.json({ success: true, data: { totalUsers, active, inactive, activeToday, neverLoggedIn, failed, dailyActivity, users: pagedUsers, roleOptions, roleWiseUtilization, days: requestedDays, statusOptions: ["Active", "Inactive", "Never"], pagination: { page: safePage, limit: requestedLimit, totalRecords, totalPages: pageCount } } });
  } catch (error) {
    console.error('❌ Error in getUserActivityDashboard:', error);
    return res.status(500).json({ success: false, message: "Unable to fetch user activity dashboard", error: error.message });
  }
};

// ─── ANALYTICS DASHBOARD (GRS-style cross-module analytics) ──────────────────
const getAnalyticsDashboard = async (req, res) => {
  try {
    const school = schoolObjectId(req.user.schoolId);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000);
    const weekStart = new Date(today); weekStart.setDate(today.getDate() - 6);

    const [
      totalStudents, maleStudents, femaleStudents, newAdmissions,
      totalTeachers, totalClasses, totalSections,
      todayPresent, todayAbsent, todayTotalAttendance,
      attendanceWeek, feeToday, feeMonth, feeSession, feePending,
      feeMonthly, examTotal, examByType, upcomingEvents, eventsList, examsList,
      complaintsTotal, complaintsOpen, complaintsByPriority,
      visitorsToday, visitorsInside, libraryBooks, booksIssued,
      inventoryItems, lowStockItems, transportRoutes, transportStudents,
      pendingLeaves, pendingEnquiries, activeHomework, birthdaysToday, recentNoticesCount,
    ] = await Promise.all([
      StudentAdmission.countDocuments({ school, status: "Active" }),
      StudentAdmission.countDocuments({ school, status: "Active", gender: /male/i }),
      StudentAdmission.countDocuments({ school, status: "Active", gender: /female/i }),
      StudentAdmission.countDocuments({ school, admissionDate: { $gte: thirtyDaysAgo } }),
      Teacher.countDocuments({ school }),
      AcademicClass.countDocuments({ school }),
      Section.countDocuments({ school }),
      Attendance.countDocuments({ school, date: { $gte: today, $lt: tomorrow }, status: "Present" }),
      Attendance.countDocuments({ school, date: { $gte: today, $lt: tomorrow }, status: "Absent" }),
      Attendance.countDocuments({ school, date: { $gte: today, $lt: tomorrow } }),
      Attendance.aggregate([
        { $match: { school, date: { $gte: weekStart } } },
        { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$date" } }, present: { $sum: { $cond: [{ $eq: ["$status", "Present"] }, 1, 0] } }, absent: { $sum: { $cond: [{ $eq: ["$status", "Absent"] }, 1, 0] } } } },
        { $sort: { _id: 1 } },
      ]),
      FeePayment.aggregate([{ $match: { school, paymentDate: { $gte: today, $lt: tomorrow }, isReverted: false } }, { $group: { _id: null, total: { $sum: "$amount" } } }]),
      FeePayment.aggregate([{ $match: { school, paymentDate: { $gte: monthStart, $lt: tomorrow }, isReverted: false } }, { $group: { _id: null, total: { $sum: "$amount" } } }]),
      FeePayment.aggregate([{ $match: { school, isReverted: false } }, { $group: { _id: null, total: { $sum: "$amount" } } }]),
      FeeCollection.aggregate([{ $match: { school, status: { $in: ["Pending", "Partial"] } } }, { $group: { _id: null, total: { $sum: { $subtract: ["$amount", "$paidAmount"] } }, students: { $sum: 1 } } }]),
      FeePayment.aggregate([
        { $match: { school, paymentDate: { $gte: new Date(today.getFullYear(), today.getMonth() - 5, 1), isReverted: false } } },
        { $group: { _id: { $dateToString: { format: "%b %Y", date: "$paymentDate" } }, total: { $sum: "$amount" } } },
        { $sort: { _id: 1 } },
      ]),
      Examination.countDocuments({ school }),
      Examination.aggregate([{ $match: { school } }, { $group: { _id: "$examType", count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
      Event.countDocuments({ school, date: { $gte: new Date() } }),
      Event.find({ school, date: { $gte: new Date() } }).select("title date").sort({ date: 1 }).limit(5).lean(),
      Examination.find({ school }).select("examType examDate status class subject").sort({ examDate: 1 }).limit(5).lean(),
      Complaint.countDocuments({ school }),
      Complaint.countDocuments({ school, status: { $in: ["Open", "In Progress"] } }),
      Complaint.aggregate([{ $match: { school } }, { $group: { _id: "$priority", count: { $sum: 1 } } }]),
      VisitorBook.countDocuments({ school, date: { $gte: today, $lt: tomorrow } }),
      VisitorBook.countDocuments({ school, status: "In" }),
      LibraryBook.countDocuments({ school }),
      BookIssue.countDocuments({ school, status: "Issued" }),
      InventoryItem.countDocuments({ school, isActive: { $ne: false } }),
      InventoryItem.countDocuments({ school, isActive: { $ne: false }, $expr: { $lte: ["$currentStock", "$minStockLevel"] } }),
      TransportRoute.countDocuments({ school, status: "Active" }),
      StudentAdmission.countDocuments({ school, status: "Active", transportEnabled: true }),
      Leave.countDocuments({ school, status: "Pending" }),
      AdmissionEnquiry.countDocuments({ school, status: { $in: ["New", "Follow-up", "In Progress", "Interested"] } }),
      Homework.countDocuments({ school, status: "Active" }),
      StudentAdmission.countDocuments({ school, status: "Active", $expr: { $and: [{ $eq: [{ $dayOfMonth: "$dateOfBirth" }, today.getDate()] }, { $eq: [{ $month: "$dateOfBirth" }, today.getMonth() + 1] }] } }),
      Notice.countDocuments({ school, status: "Active" }),
    ]);

    const feeCollectedSession = feeSession[0]?.total || 0;
    const feePendingTotal = feePending[0]?.total || 0;
    const collectionRate = feeCollectedSession + feePendingTotal > 0 ? Math.round((feeCollectedSession / (feeCollectedSession + feePendingTotal)) * 100) : 0;
    const attendanceRate = todayTotalAttendance > 0 ? Math.round((todayPresent / todayTotalAttendance) * 100) : 0;

    const priorityMap = {};
    complaintsByPriority.forEach((p) => { if (p._id) priorityMap[p._id] = p.count; });

    return res.json({
      success: true,
      data: {
        academics: {
          totalStudents, maleStudents, femaleStudents, newAdmissions,
          totalTeachers, totalClasses, totalSections, birthdaysToday,
        },
        attendance: {
          todayPresent, todayAbsent, todayTotal: todayTotalAttendance, rate: attendanceRate,
          weekly: attendanceWeek,
        },
        fees: {
          today: feeToday[0]?.total || 0,
          month: feeMonth[0]?.total || 0,
          session: feeCollectedSession,
          pendingAmount: feePendingTotal,
          pendingStudents: feePending[0]?.students || 0,
          collectionRate,
          monthlyTrend: feeMonthly,
        },
        examinations: {
          total: examTotal,
          byType: examByType,
          upcomingEvents,
          eventsList,
          examsList: (examsList || []).map((exam) => ({
            title: exam.examType || "Exam",
            date: exam.examDate || null,
            status: exam.status || "pending",
          })),
        },
        operations: {
          complaintsTotal, complaintsOpen, complaintsByPriority: priorityMap,
          visitorsToday, visitorsInside,
          libraryBooks, booksIssued,
          inventoryItems, lowStockItems,
          transportRoutes, transportStudents,
          pendingLeaves, pendingEnquiries, activeHomework, recentNotices: recentNoticesCount,
        },
      },
    });
  } catch (error) {
    console.error("Analytics Dashboard Error:", error);
    return res.status(500).json({ success: false, message: "Unable to fetch analytics dashboard", error: error.message });
  }
};

// ─── COMMON DASHBOARD (today's snapshot + pending actions) ───────────────────
const getCommonDashboard = async (req, res) => {
  try {
    const school = schoolObjectId(req.user.schoolId);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
    const todayDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

    const [
      studentsPresent, studentsAbsent, studentsTotal,
      staffPresent, staffAbsent, staffLeave, feeTodayCount, feeTodayTotal,
      visitorsInside, visitorsToday,
      pendingLeaves, pendingEnquiries, openComplaints,
      birthdays, schoolEvents, communicationEvents, noticesToday, homeworkActive,
      pendingFeeStudents, transportStudents, examsToday,
    ] = await Promise.all([
      Attendance.countDocuments({ school, date: { $gte: today, $lt: tomorrow }, status: "Present" }),
      Attendance.countDocuments({ school, date: { $gte: today, $lt: tomorrow }, status: "Absent" }),
      Attendance.countDocuments({ school, date: { $gte: today, $lt: tomorrow } }),
      Attendance.countDocuments({ school, date: { $gte: today, $lt: tomorrow }, userType: "Teacher", status: "Present" }),
      Attendance.countDocuments({ school, date: { $gte: today, $lt: tomorrow }, userType: "Teacher", status: "Absent" }),
      Attendance.countDocuments({ school, date: { $gte: today, $lt: tomorrow }, userType: "Teacher", status: "Leave" }),
      FeePayment.countDocuments({ school, paymentDate: { $gte: today, $lt: tomorrow }, isReverted: false }),
      FeePayment.aggregate([{ $match: { school, paymentDate: { $gte: today, $lt: tomorrow }, isReverted: false } }, { $group: { _id: null, total: { $sum: "$amount" } } }]),
      VisitorBook.countDocuments({ school, status: "In" }),
      VisitorBook.countDocuments({ school, date: { $gte: today, $lt: tomorrow } }),
      Leave.countDocuments({ school, status: "Pending" }),
      AdmissionEnquiry.countDocuments({ school, status: { $in: ["New", "Follow-up", "In Progress", "Interested"] } }),
      Complaint.countDocuments({ school, status: { $in: ["Open", "In Progress"] } }),
      StudentAdmission.find({ school, status: "Active", $expr: { $and: [{ $eq: [{ $dayOfMonth: "$dateOfBirth" }, today.getDate()] }, { $eq: [{ $month: "$dateOfBirth" }, today.getMonth() + 1] }] } })
        .select("firstName lastName name rollNumber dateOfBirth class").lean(),
      Event.find({ school, date: { $gte: today }, status: { $nin: ["cancelled", "Cancelled"] } })
        .select("title date time location").sort({ date: 1 }).limit(10).lean(),
      Communication.find({
        school,
        resource: "events",
        status: "Active",
        "data.status": { $ne: "Inactive" },
        $or: [
          { "data.fromDate": { $gte: todayDate } },
          { "data.toDate": { $gte: todayDate } },
        ],
      }).select("data").sort({ "data.fromDate": 1 }).limit(10).lean(),
      Notice.countDocuments({ school, createdAt: { $gte: today } }),
      Homework.countDocuments({ school, status: "Active" }),
      FeeCollection.countDocuments({ school, status: { $in: ["Pending", "Partial"] } }),
      StudentAdmission.countDocuments({ school, status: "Active", transportEnabled: true }),
      Examination.countDocuments({ school, status: "pending" }),
    ]);

    const eventsToday = [
      ...schoolEvents,
      ...communicationEvents.map((record) => ({
        _id: record._id,
        title: record.data?.eventName || record.data?.title || "Event",
        date: record.data?.fromDate || record.data?.date,
      })),
    ]
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
      .slice(0, 10);

    const attendanceRate = studentsTotal > 0 ? Math.round((studentsPresent / studentsTotal) * 100) : 0;

    return res.json({
      success: true,
      data: {
        today: {
          date: today,
          studentsPresent, studentsAbsent, studentsTotal, attendanceRate,
          staffPresent, staffAbsent, staffLeave,
          feeCollections: feeTodayCount, feeCollected: feeTodayTotal[0]?.total || 0,
          visitorsInside, visitorsToday,
          birthdays: sortByRollAsc(birthdays).slice(0, 10), eventsToday, noticesToday,
        },
        pending: {
          leaves: pendingLeaves,
          enquiries: pendingEnquiries,
          complaints: openComplaints,
          feeStudents: pendingFeeStudents,
          homework: homeworkActive,
          exams: examsToday,
        },
        transportStudents,
      },
    });
  } catch (error) {
    console.error("Common Dashboard Error:", error);
    return res.status(500).json({ success: false, message: "Unable to fetch common dashboard", error: error.message });
  }
};

module.exports = { getFollowUpDashboard, getComplaintDashboard, getVisitorDashboard, getChatDashboard, getUserActivityDashboard, getAnalyticsDashboard, getCommonDashboard };
