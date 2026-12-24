const mongoose = require("mongoose");
const moment = require("moment");
const Attendance = require("../model/attendance.model");
const Communication = require("../model/communication.model");
const HumanResource = require("../model/humanResource.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");

const getDateBounds = (value) => {
  const date = moment.utc(String(value || ""), "YYYY-MM-DD", true);
  if (!date.isValid()) return null;
  const start = date.startOf("day").toDate();
  return {
    start,
    endExclusive: moment.utc(start).add(1, "day").toDate(),
  };
};

const queueAttendanceMessage = async ({ req, schoolId, userType, date, recipients }) => {
  if (!recipients.length) {
    return { queuedCount: 0, warning: "No contact numbers are available for messaging." };
  }
  const createdBy = mongoose.Types.ObjectId.isValid(req.user?.id) ? req.user.id : null;
  if (!createdBy) {
    return { queuedCount: 0, warning: "Attendance was marked, but the message could not be queued." };
  }

  const isStudent = userType === "student";
  const message = isStudent
    ? `Attendance update: your child was marked absent on ${date}.`
    : `Attendance update: you were marked absent on ${date}.`;

  try {
    await Communication.create({
      school: schoolId,
      resource: isStudent ? "particular-student" : "particular-staff",
      data: {
        channel: "sms",
        messageType: "bulk",
        title: isStudent ? "Student absence notification" : "Staff absence notification",
        message,
        recipients,
        recipientCount: recipients.length,
        scheduleType: "now",
        status: "Sent",
        sentAt: new Date().toISOString(),
      },
      createdBy,
    });
    return { queuedCount: recipients.length };
  } catch (error) {
    console.error("Unable to queue absent status message:", error);
    return { queuedCount: 0, warning: "Attendance was marked, but the message could not be queued." };
  }
};

const markStudentsAbsent = async ({ schoolId, bounds, date, sendMessage, req }) => {
  const students = await StudentAdmission.find({
    school: schoolId,
    isDisabled: { $ne: true },
    status: { $ne: "Inactive" },
    studentStatus: {
      $nin: ["PASSOUT", "DROPOUT", "Passout", "Dropout", "passout", "dropout"],
    },
  })
    .select("_id studentUser class section firstName lastName smsNumber mobileNumber whatsappNumber")
    .lean();

  if (!students.length) {
    return {
      markedCount: 0,
      unchangedCount: 0,
      messageQueuedCount: 0,
      messageWarning: sendMessage ? "No active students are available to notify." : undefined,
    };
  }

  const admissionIds = students.map((student) => student._id);
  const linkedStudentIds = students.map((student) => student.studentUser || student._id);
  const existingRecords = await Attendance.find({
    school: schoolId,
    date: { $gte: bounds.start, $lt: bounds.endExclusive },
    $or: [
      { studentAdmission: { $in: admissionIds } },
      { student: { $in: [...admissionIds, ...linkedStudentIds] } },
    ],
  })
    .sort({ createdAt: -1 })
    .select("student studentAdmission status")
    .lean();

  const attendanceByStudentId = new Map();
  existingRecords.forEach((record) => {
    if (record.studentAdmission && !attendanceByStudentId.has(String(record.studentAdmission))) {
      attendanceByStudentId.set(String(record.studentAdmission), record);
    }
    if (record.student) {
      const key = String(record.student);
      if (!attendanceByStudentId.has(key)) attendanceByStudentId.set(key, record);
    }
  });

  const operations = [];
  const absentStudents = [];
  students.forEach((student) => {
    const linkedStudentId = student.studentUser || student._id;
    const existing =
      attendanceByStudentId.get(String(student._id)) ||
      attendanceByStudentId.get(String(linkedStudentId));

    if (existing) {
      if (existing.status === "Absent") absentStudents.push(student);
      return;
    }

    operations.push({
      updateOne: {
        filter: {
          school: schoolId,
          studentAdmission: student._id,
          date: { $gte: bounds.start, $lt: bounds.endExclusive },
        },
        update: {
          $setOnInsert: {
            school: schoolId,
            studentAdmission: student._id,
            student: linkedStudentId,
            class: student.class,
            section: student.section || "",
            date: bounds.start,
            status: "Absent",
          },
        },
        upsert: true,
      },
    });
    absentStudents.push(student);
  });

  if (operations.length) await Attendance.bulkWrite(operations, { ordered: false });

  let messageQueuedCount = 0;
  let messageWarning;
  if (sendMessage) {
    const recipients = absentStudents
      .map((student) => student.smsNumber || student.mobileNumber || student.whatsappNumber)
      .map((number) => String(number || "").trim())
      .filter(Boolean);
    const uniqueRecipients = [...new Set(recipients)];
    const messageResult = await queueAttendanceMessage({
      req,
      schoolId,
      userType: "student",
      date,
      recipients: uniqueRecipients,
    });
    messageQueuedCount = messageResult.queuedCount;
    messageWarning = messageResult.warning;
  }

  return {
    markedCount: operations.length,
    unchangedCount: students.length - operations.length,
    messageQueuedCount,
    messageWarning,
  };
};

const markStaffAbsent = async ({ schoolId, date, sendMessage, req }) => {
  const staff = await HumanResource.find({
    school: schoolId,
    resource: { $in: ["add-staff", "manage-staff"] },
    status: { $ne: "Inactive" },
  })
    .select("_id data")
    .lean();

  if (!staff.length) {
    return {
      markedCount: 0,
      unchangedCount: 0,
      messageQueuedCount: 0,
      messageWarning: sendMessage ? "No active staff members are available to notify." : undefined,
    };
  }

  const staffIds = staff.map((member) => String(member._id));
  const existingRecords = await HumanResource.find({
    school: schoolId,
    resource: "staff-attendance",
    "data.date": date,
    "data.staffId": { $in: staffIds },
  })
    .sort({ createdAt: -1 })
    .select("data")
    .lean();
  const attendanceByStaffId = new Map();
  existingRecords.forEach((record) => {
    const staffId = String(record.data?.staffId || "");
    if (staffId && !attendanceByStaffId.has(staffId)) {
      attendanceByStaffId.set(staffId, record.data);
    }
  });

  const markedBy = req.user?.name || req.user?.username || req.user?.email || "Admin";
  const createdBy = mongoose.Types.ObjectId.isValid(req.user?.id) ? req.user.id : null;
  const operations = [];
  const absentStaff = [];
  staff.forEach((member) => {
    const memberData = member.data || {};
    const staffId = String(member._id);
    const existing = attendanceByStaffId.get(staffId);
    if (existing) {
      if (existing.status === "Absent") absentStaff.push(memberData);
      return;
    }

    operations.push({
      updateOne: {
        filter: {
          school: schoolId,
          resource: "staff-attendance",
          "data.staffId": staffId,
          "data.date": date,
        },
        update: {
          $setOnInsert: {
            school: schoolId,
            resource: "staff-attendance",
            data: {
              staffId,
              date,
              status: "Absent",
              checkIn: "",
              checkOut: "",
              markedBy,
            },
            status: "Active",
            createdBy,
          },
        },
        upsert: true,
      },
    });
    absentStaff.push(memberData);
  });

  if (operations.length) await HumanResource.bulkWrite(operations, { ordered: false });

  let messageQueuedCount = 0;
  let messageWarning;
  if (sendMessage) {
    const recipients = absentStaff
      .map((member) => member.contactNumber || member.mobileNumber || member.phone)
      .map((number) => String(number || "").trim())
      .filter(Boolean);
    const uniqueRecipients = [...new Set(recipients)];
    const messageResult = await queueAttendanceMessage({
      req,
      schoolId,
      userType: "staff",
      date,
      recipients: uniqueRecipients,
    });
    messageQueuedCount = messageResult.queuedCount;
    messageWarning = messageResult.warning;
  }

  return {
    markedCount: operations.length,
    unchangedCount: staff.length - operations.length,
    messageQueuedCount,
    messageWarning,
  };
};

module.exports = {
  markAbsentUserStatus: async (req, res) => {
    const schoolId = mongoose.Types.ObjectId.isValid(req.user?.schoolId)
      ? new mongoose.Types.ObjectId(req.user.schoolId)
      : null;
    const { userType, date, sendMessage = false } = req.body || {};
    const bounds = getDateBounds(date);

    if (!schoolId) {
      return res.status(401).json({ success: false, message: "Invalid school context." });
    }
    if (!["student", "staff"].includes(userType)) {
      return res.status(400).json({ success: false, message: "User type must be student or staff." });
    }
    if (!bounds) {
      return res.status(400).json({ success: false, message: "Please provide a valid date." });
    }
    if (typeof sendMessage !== "boolean") {
      return res.status(400).json({ success: false, message: "Send Message must be true or false." });
    }

    try {
      const result = userType === "student"
        ? await markStudentsAbsent({ schoolId, bounds, date, sendMessage, req })
        : await markStaffAbsent({ schoolId, date, sendMessage, req });

      const userLabel = userType === "student" ? "student(s)" : "staff member(s)";
      return res.status(200).json({
        success: true,
        data: { userType, date, ...result },
        message: `Marked ${result.markedCount} ${userLabel} absent. ${result.unchangedCount} existing attendance record(s) were left unchanged.`,
      });
    } catch (error) {
      console.error("Unable to mark absent user status:", error);
      return res.status(500).json({ success: false, message: "Unable to mark absent user status." });
    }
  },
};
