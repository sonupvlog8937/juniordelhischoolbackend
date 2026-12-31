const mongoose = require("mongoose");
const StudentInfoActivity = require("../model/studentInfoActivity.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Class = require("../model/class.model");
const Attendance = require("../model/attendance.model");
const Leave = require("../model/leave.model");
const School = require("../model/role/school.model");
const Student = require("../model/role/student.model");
const { ExamSystem, ExamType, ExamMarks } = require("../model/exam/exam.models");
const LeavingCertificate = require("../model/leavingCertificate.model");
const Section = require("../model/section.model");
const LeaveResource = require("../model/leaveResource.model");
const MasterConfiguration = require("../model/masterConfiguration.model");

const buildSchoolShortCode = (school) => {
  const cleanShort = String(school?.shortName || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (cleanShort) return cleanShort;
  const words = String(school?.school_name || "")
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z0-9]/g, ""))
    .filter(Boolean);
  if (!words.length) return "SCH";
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words.map((w) => w[0]).join("").toUpperCase().slice(0, 5);
};

const formatSchoolBranding = (school) => ({
  name: school?.school_name || school?.name || "",
  shortCode: buildSchoolShortCode(school),
  address: [school?.address, school?.city, school?.state, school?.pincode].filter(Boolean).join(", "),
  schoolInfoAddress: school?.address || "",
  email: school?.email || "",
  phone: school?.phone || school?.officeNo || school?.helpNo || "",
  logo: school?.school_image || "",
  affiliationNo: school?.affiliationNo || "",
  registrationNo: school?.registrationNo || "",
  principalSignature: school?.principalSignature || "",
  ownerName: school?.owner_name || "",
});

const resources = new Set([
  "passout", "leaving-certificate", "dropout", "dropout-passout",
  "promote", "attendance-message", "remarks", "performance",
  "leave-quota", "additional-subjects",
]);
const schoolId = (req) => req.user?.schoolId || req.user?.school;
const sid = (req) => new mongoose.Types.ObjectId(schoolId(req));

const STUDENT_POPULATE = {
  path: "student",
  select: "admissionNo rollNumber firstName lastName photo class section fatherName mobileNumber gender dateOfBirth admissionDate status",
  populate: { path: "class", select: "class_text" },
};

const studentName = (s) =>
  s ? `${s.firstName || ""} ${s.lastName || ""}`.trim() : "";

const fullName = (a) =>
  a ? `${a.firstName || ""} ${a.lastName || ""}`.trim() : "";

module.exports = {
  /* ---------- Dropdown helpers (dynamic, DB-driven) ---------- */

  studentDropdown: async (req, res) => {
    try {
      const { search = "", status = "Active", limit = 50, classId = "", section = "" } = req.query;
      const filter = { school: sid(req) };
      if (status && status !== "all") filter.status = status;
      if (classId) filter.class = classId;
      if (section) filter.section = section;
      if (search.trim()) {
        const rx = { $regex: search.trim(), $options: "i" };
        filter.$or = [
          { firstName: rx }, { lastName: rx }, { admissionNo: rx },
          { rollNumber: rx }, { fatherName: rx }, { mobileNumber: rx },
        ];
      }
      const students = await StudentAdmission.find(filter)
        .populate("class", "class_text")
        .select("admissionNo rollNumber firstName lastName class section fatherName mobileNumber status photo")
        .sort({ firstName: 1 })
        .limit(Math.min(Number(limit) || 50, 200))
        .lean();
      res.json({ success: true, data: students });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to load students" });
    }
  },

  classDropdown: async (req, res) => {
    try {
      const classes = await Class.find({ school: sid(req) })
        .select("class_text class_num")
        .sort({ class_num: 1 })
        .lean();
      console.log("Class dropdown - Found classes:", classes.length);
      const list = classes.map((c) => ({ id: c._id, name: c.class_text || "" }));
      res.json({ success: true, data: list });
    } catch (e) {
      console.error("Error in classDropdown:", e);
      res.status(500).json({ success: false, message: "Unable to load classes" });
    }
  },

  /* ---------- Generic resource CRUD (student-linked) ---------- */

  list: async (req, res) => {
    try {
      if (!resources.has(req.params.resource))
        return res.status(400).json({ success: false, message: "Invalid student info resource" });
      let records = await StudentInfoActivity.find({
        school: sid(req),
        resource: req.params.resource,
      })
        .populate(STUDENT_POPULATE)
        .sort({ createdAt: -1 })
        .limit(500)
        .lean();

      // Flatten student fields onto each record for easy table rendering
      records = records.map((r) => ({
        ...r,
        studentName: studentName(r.student),
        admissionNo: r.student?.admissionNo || "",
        rollNo: r.student?.rollNumber || "",
        className: r.student?.class?.class_text || r.data?.className || "",
        section: r.student?.section || r.data?.section || "",
        fatherName: r.student?.fatherName || r.data?.fatherName || "",
        contactNo: r.student?.mobileNumber || r.data?.contactNo || "",
      }));

      res.json({ success: true, data: records });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to load student info records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      if (!resources.has(req.params.resource))
        return res.status(400).json({ success: false, message: "Invalid student info resource" });
      if (!req.body || typeof req.body !== "object")
        return res.status(400).json({ success: false, message: "Student info data is required" });

      const { student, ...data } = req.body;
      const record = await StudentInfoActivity.create({
        school: sid(req),
        resource: req.params.resource,
        student: student || null,
        data,
        status: req.body.status || "Active",
        createdBy: req.user.id || req.user._id,
      });
      const populated = await StudentInfoActivity.findById(record._id).populate(STUDENT_POPULATE).lean();
      res.status(201).json({ success: true, data: populated, message: "Student info record created" });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to create student info record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const record = await StudentInfoActivity.findOneAndUpdate(
        { _id: req.params.id, school: sid(req), resource: req.params.resource },
        { data: req.body, status: req.body.status, student: req.body.student },
        { new: true }
      ).populate(STUDENT_POPULATE);
      if (!record) return res.status(404).json({ success: false, message: "Student info record not found" });
      res.json({ success: true, data: record });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to update student info record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const record = await StudentInfoActivity.findOneAndDelete({
        _id: req.params.id, school: sid(req), resource: req.params.resource,
      });
      if (!record) return res.status(404).json({ success: false, message: "Student info record not found" });
      res.json({ success: true, data: record._id });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to remove student info record", error: error.message });
    }
  },

  /* ---------- Attendance message (P/A/L/HD/HE) ---------- */

  attendanceMessage: async (req, res) => {
    try {
      const { date, classId, section, attendanceStatus, metaOnly } = req.query;
      const statusEnum = Attendance.schema.path("status")?.enumValues || ["Present", "Absent", "Late", "Half Day", "Holiday"];
      const codeMap = { Present: "P", Absent: "A", Late: "L", "Half Day": "HD", Holiday: "H" };
      const attendanceStatuses = statusEnum.map((s) => ({
        value: s,
        code: codeMap[s] || s.slice(0, 2).toUpperCase(),
        label: `${s} (${codeMap[s] || s.slice(0, 2).toUpperCase()})`,
      }));

      const sectionDocs = await Section.find({ school: sid(req), active: { $ne: false } }).sort({ name: 1 }).lean();
      let sections = sectionDocs.map((s) => s.name).filter(Boolean);
      if (sections.length === 0) {
        sections = (await StudentAdmission.distinct("section", { school: sid(req), section: { $nin: ["", null] } })).sort();
      }

      if (metaOnly === "1" || !date) {
        return res.json({
          success: true,
          data: {
            date: date || null,
            className: "",
            section: section || "",
            sections,
            attendanceStatuses,
            total: 0,
            present: 0,
            absent: 0,
            message: "",
            students: [],
          },
        });
      }

      const day = new Date(date);
      day.setHours(0, 0, 0, 0);
      const next = new Date(day);
      next.setDate(next.getDate() + 1);

      const attQuery = {
        school: sid(req),
        date: { $gte: day, $lt: next },
        ...(classId ? { class: new mongoose.Types.ObjectId(classId) } : {}),
        ...(section ? { section } : {}),
      };
      const attendances = await Attendance.find(attQuery).lean();

      const studentUserIds = [...new Set(attendances.map((a) => a.student).filter(Boolean).map(String))];
      const admissionIds = [...new Set(attendances.map((a) => a.studentAdmission).filter(Boolean).map(String))];

      const statusByKey = {};
      attendances.forEach((a) => {
        if (a.studentAdmission) statusByKey[`adm:${String(a.studentAdmission)}`] = a.status;
        if (a.student) statusByKey[`usr:${String(a.student)}`] = a.status;
      });

      const admOr = [];
      if (admissionIds.length) admOr.push({ _id: { $in: admissionIds } });
      if (studentUserIds.length) admOr.push({ studentUser: { $in: studentUserIds } });

      let admissions = [];
      if (admOr.length) {
        admissions = await StudentAdmission.find({
          school: sid(req),
          $or: admOr,
          ...(classId ? { class: new mongoose.Types.ObjectId(classId) } : {}),
          ...(section ? { section } : {}),
        })
          .populate("class", "class_text")
          .populate("studentUser", "username email")
          .lean();
      }

      const normalizeFilterStatus = (val) => {
        if (!val) return "";
        const found = attendanceStatuses.find(
          (st) => st.value.toLowerCase() === String(val).toLowerCase() || st.code.toLowerCase() === String(val).toLowerCase()
        );
        return found ? found.value : val;
      };
      const targetStatus = normalizeFilterStatus(attendanceStatus);

      let students = admissions.map((a) => {
        const st = statusByKey[`adm:${String(a._id)}`] || statusByKey[`usr:${String(a.studentUser?._id || a.studentUser)}`] || "Not Marked";
        return {
          id: a._id,
          username: a.username || a.studentUser?.username || a.studentUser?.email?.split("@")[0] || "",
          name: fullName(a),
          admissionNo: a.admissionNo || "",
          rollNumber: a.rollNumber || "",
          contact: a.mobileNumber || a.mobile || a.phone || a.fatherMobile || "",
          className: a.class?.class_text || "",
          section: a.section || "",
          status: st,
          statusCode: codeMap[st] || st,
        };
      });

      if (targetStatus) {
        students = students.filter((s) => s.status === targetStatus);
      }

      const lines = students.map((s) => `${s.name}(${s.statusCode})`);
      const className = admissions[0]?.class?.class_text || "";
      const message =
        `STUDENT ATTENDANCE MESSAGE ( P: PRESENT, A: ABSENT, L: LATE, HD: HALF DAY, H: HOLIDAY )\n` +
        `Date: ${day.toDateString()}${className ? ` | Class: ${className}` : ""}${section ? ` - ${section}` : ""}\n\n` +
        lines.join("\n");

      res.json({
        success: true,
        data: {
          date: day,
          className,
          section: section || "",
          sections,
          attendanceStatuses,
          total: students.length,
          present: students.filter((s) => s.status === "Present").length,
          absent: students.filter((s) => s.status === "Absent").length,
          message,
          students,
        },
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to generate attendance message", error: e.message });
    }
  },

  sendAttendanceMessage: async (req, res) => {
    try {
      const { date, studentIds = [], message = "" } = req.body || {};
      if (!Array.isArray(studentIds) || studentIds.length === 0) {
        return res.status(400).json({ success: false, message: "Please select at least one student" });
      }
      const students = await StudentAdmission.find({
        school: sid(req),
        _id: { $in: studentIds },
      })
        .select("firstName middleName lastName mobileNumber mobile phone admissionNo")
        .lean();

      await StudentInfoActivity.create({
        school: sid(req),
        resource: "attendance-message",
        action: "send",
        details: {
          date: date || new Date().toISOString().slice(0, 10),
          sentCount: students.length,
          studentIds: students.map((s) => s._id),
          messagePreview: String(message || "").slice(0, 300),
        },
        createdBy: req.user?.id || null,
      }).catch(() => null);

      res.json({
        success: true,
        message: `Attendance message queued for ${students.length} student(s)`,
        data: {
          sentCount: students.length,
          date: date || new Date().toISOString().slice(0, 10),
        },
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to send attendance message", error: e.message });
    }
  },

  applyStudentLeave: async (req, res) => {
    try {
      let { studentId, from_date, to_date, reason, leave_type } = req.body || {};
      let ownAdmission = null;
      let ownStudentDoc = null;
      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
      if (roleUpper === "STUDENT" || roleUpper === "PARENT") {
        ownAdmission = await StudentAdmission.findOne({
          school: sid(req),
          ...(roleUpper === "PARENT" ? { parentUser: req.user.id } : { studentUser: req.user.id }),
        }).lean();
        if (!ownAdmission && roleUpper !== "PARENT") {
          ownStudentDoc = await Student.findById(req.user.id).select("_id name email roll_number").lean().catch(() => null);
          if (ownStudentDoc) {
            const fallbackOr = [];
            if (ownStudentDoc.email) fallbackOr.push({ email: ownStudentDoc.email });
            if (ownStudentDoc.roll_number) fallbackOr.push({ rollNumber: ownStudentDoc.roll_number });
            if (fallbackOr.length > 0) {
              ownAdmission = await StudentAdmission.findOne({ school: sid(req), $or: fallbackOr }).lean().catch(() => null);
            }
          }
        }
        studentId = ownAdmission?._id || ownStudentDoc?._id || req.user.id;
      }
      if (!studentId || !from_date || !to_date || !String(reason || "").trim()) {
        return res.status(400).json({
          success: false,
          message: "Student, From Date, To Date, and Reason are required",
        });
      }

      const fromDate = new Date(from_date);
      const toDate = new Date(to_date);
      if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
        return res.status(400).json({ success: false, message: "Invalid From Date or To Date" });
      }
      if (toDate < fromDate) {
        return res.status(400).json({ success: false, message: "To Date must be on or after From Date" });
      }

      const isSelf = roleUpper === "STUDENT" || roleUpper === "PARENT";
      const admission = ownAdmission || (isSelf
        ? null
        : await StudentAdmission.findOne({
            school: sid(req),
            $or: [{ _id: studentId }, { studentUser: studentId }],
          }).lean());

      if (!admission && !isSelf) {
        return res.status(404).json({ success: false, message: "Selected student not found" });
      }

      const days = Math.max(1, Math.ceil((toDate - fromDate) / (1000 * 60 * 60 * 24)) + 1);
      const applicantId = admission?.studentUser || admission?._id || ownStudentDoc?._id || req.user.id;
      const displayName = admission ? fullName(admission) : ownStudentDoc?.name || req.user?.name || "Student";
      const leave = await Leave.create({
        school: sid(req),
        applicant_type: "Student",
        applicant: applicantId,
        leave_type: leave_type || "General",
        from_date: fromDate,
        to_date: toDate,
        days,
        reason: String(reason).trim(),
        status: "Pending",
      });

      res.status(201).json({
        success: true,
        message: `Leave applied for ${displayName} (${days} day${days > 1 ? "s" : ""})`,
        data: leave,
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to submit student leave", error: e.message });
    }
  },

  cancelStudentLeave: async (req, res) => {
    try {
      const leaveId = req.params.id;
      if (!mongoose.Types.ObjectId.isValid(leaveId)) {
        return res.status(400).json({ success: false, message: "Invalid leave application id." });
      }
      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
      const filter = { _id: leaveId, school: sid(req), applicant_type: "Student" };

      if (roleUpper === "STUDENT" || roleUpper === "PARENT") {
        let admission = await StudentAdmission.findOne({
          school: sid(req),
          ...(roleUpper === "PARENT" ? { parentUser: req.user.id } : { studentUser: req.user.id }),
        }).select("_id studentUser").lean().catch(() => null);
        if (!admission && roleUpper !== "PARENT") {
          const stuDoc = await Student.findById(req.user.id).select("email roll_number").lean().catch(() => null);
          if (stuDoc) {
            const fallbackOr = [];
            if (stuDoc.email) fallbackOr.push({ email: stuDoc.email });
            if (stuDoc.roll_number) fallbackOr.push({ rollNumber: stuDoc.roll_number });
            if (fallbackOr.length > 0) {
              admission = await StudentAdmission.findOne({ school: sid(req), $or: fallbackOr }).select("_id studentUser").lean().catch(() => null);
            }
          }
        }
        const applicantIds = [...new Set([req.user.id, admission?._id, admission?.studentUser].filter(Boolean).map(String))];
        filter.applicant = { $in: applicantIds };
      }

      const leave = await Leave.findOne(filter);
      if (!leave) {
        return res.status(404).json({ success: false, message: "Leave application not found." });
      }
      if (String(leave.status || "Pending") !== "Pending") {
        return res.status(400).json({ success: false, message: "Only pending leave applications can be cancelled." });
      }
      await leave.deleteOne();
      return res.json({ success: true, data: { _id: leave._id }, message: "Leave application cancelled." });
    } catch (e) {
      return res.status(500).json({ success: false, message: "Unable to cancel leave application", error: e.message });
    }
  },

  listStudentLeaves: async (req, res) => {
    try {
      const { classId = "", fromDate = "", toDate = "", search = "", status = "", page = 1, limit = 20 } = req.query;
      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 20));

      const filter = { school: sid(req), applicant_type: "Student" };
      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
      if (roleUpper === "STUDENT" || roleUpper === "PARENT") {
        let admission = await StudentAdmission.findOne({
          school: sid(req),
          ...(roleUpper === "PARENT" ? { parentUser: req.user.id } : { studentUser: req.user.id }),
        }).select("_id studentUser").lean().catch(() => null);
        if (!admission && roleUpper !== "PARENT") {
          const stuDoc = await Student.findById(req.user.id).select("email roll_number").lean().catch(() => null);
          if (stuDoc) {
            const fallbackOr = [];
            if (stuDoc.email) fallbackOr.push({ email: stuDoc.email });
            if (stuDoc.roll_number) fallbackOr.push({ rollNumber: stuDoc.roll_number });
            if (fallbackOr.length > 0) {
              admission = await StudentAdmission.findOne({ school: sid(req), $or: fallbackOr }).select("_id studentUser").lean().catch(() => null);
            }
          }
        }
        filter.applicant = { $in: [...new Set([req.user.id, admission?._id, admission?.studentUser].filter(Boolean).map(String))] };
      }
      if (status) filter.status = status;
      if (fromDate) {
        const fd = new Date(fromDate);
        if (!Number.isNaN(fd.getTime())) filter.to_date = { ...(filter.to_date || {}), $gte: fd };
      }
      if (toDate) {
        const td = new Date(toDate);
        td.setHours(23, 59, 59, 999);
        if (!Number.isNaN(td.getTime())) filter.from_date = { ...(filter.from_date || {}), $lte: td };
      }

      const leaves = await Leave.find(filter).sort({ createdAt: -1 }).lean();
      const applicantIds = [...new Set(leaves.map((l) => l.applicant).filter(Boolean).map(String))];

      const [admissions, studentUsers] = await Promise.all([
        applicantIds.length
          ? StudentAdmission.find({
              school: sid(req),
              $or: [{ studentUser: { $in: applicantIds } }, { _id: { $in: applicantIds } }],
            })
              .populate("class", "class_text")
              .populate("studentUser", "username email")
              .lean()
          : [],
        applicantIds.length
          ? Student.find({ _id: { $in: applicantIds } }).populate("student_class", "class_text").lean()
          : [],
      ]);

      const admByKey = {};
      admissions.forEach((a) => {
        admByKey[String(a._id)] = a;
        if (a.studentUser?._id) admByKey[String(a.studentUser._id)] = a;
        else if (a.studentUser) admByKey[String(a.studentUser)] = a;
      });
      const stuById = {};
      studentUsers.forEach((s) => { stuById[String(s._id)] = s; });

      let enriched = leaves.map((l) => {
        const key = String(l.applicant || "");
        const adm = admByKey[key];
        const stu = stuById[key];
        const studentName = adm ? fullName(adm) : stu?.name || "Student";
        const username = adm?.studentUser?.username || adm?.admissionNo || stu?.username || stu?.roll_number || "";
        const stuClassId = String(adm?.class?._id || stu?.student_class?._id || "");
        const className = adm?.class?.class_text || stu?.student_class?.class_text || "-";
        return {
          _id: l._id,
          studentName,
          username,
          classId: stuClassId,
          className,
          from_date: l.from_date,
          to_date: l.to_date,
          days: l.days || 1,
          appliedOn: l.createdAt,
          reason: l.reason || "",
          status: l.status || "Pending",
          leave_type: l.leave_type || "General",
          remarks: l.remarks || "",
        };
      });

      if (classId) {
        enriched = enriched.filter((r) => r.classId === String(classId));
      }
      if (search && search.trim()) {
        const q = search.trim().toLowerCase();
        enriched = enriched.filter(
          (r) =>
            r.studentName.toLowerCase().includes(q) ||
            r.username.toLowerCase().includes(q) ||
            r.reason.toLowerCase().includes(q)
        );
      }

      const total = enriched.length;
      const totalPages = Math.max(1, Math.ceil(total / limitNum));
      const safePage = Math.min(pageNum, totalPages);
      const start = (safePage - 1) * limitNum;
      const records = enriched.slice(start, start + limitNum);

      res.json({
        success: true,
        data: {
          records,
          pagination: {
            page: safePage,
            limit: limitNum,
            total,
            totalPages,
          },
        },
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to load student leave records", error: e.message });
    }
  },

  updateStudentLeaveStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status, remarks = "" } = req.body || {};
      if (!["Approved", "Rejected", "Pending"].includes(status)) {
        return res.status(400).json({ success: false, message: "Invalid leave status" });
      }
      const updated = await Leave.findOneAndUpdate(
        { _id: id, school: sid(req), applicant_type: "Student" },
        { status, remarks, approval_date: new Date() },
        { new: true }
      ).lean();
      if (!updated) {
        return res.status(404).json({ success: false, message: "Leave record not found" });
      }
      res.json({
        success: true,
        message: `Leave ${status.toLowerCase()} successfully`,
        data: updated,
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to update leave status", error: e.message });
    }
  },

  listLeaveQuotas: async (req, res) => {
    try {
      const [records, typeDocs] = await Promise.all([
        StudentInfoActivity.find({ school: sid(req), resource: "leave-quota" })
          .sort({ createdAt: -1 })
          .lean(),
        LeaveResource.find({ school: sid(req), resource: "type", status: { $ne: "Inactive" } })
          .sort({ createdAt: -1 })
          .lean(),
      ]);

      const leaveTypes = [
        ...new Set(
          typeDocs
            .map((t) => String(t.data?.name || t.data?.leaveType || t.data?.title || "").trim())
            .filter(Boolean)
        ),
      ];

      res.json({
        success: true,
        data: {
          records: records.map((r) => ({
            _id: r._id,
            leaveType: r.data?.leaveType || "",
            totalAllowed: Number(r.data?.totalAllowed ?? r.data?.totalDays ?? 0),
          })),
          leaveTypes,
        },
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to load student leave quotas", error: e.message });
    }
  },

  saveLeaveQuota: async (req, res) => {
    try {
      const { id, leaveType, totalAllowed } = req.body || {};
      const cleanType = String(leaveType || "").trim();
      const numAllowed = Number(totalAllowed);
      if (!cleanType || Number.isNaN(numAllowed) || numAllowed < 0) {
        return res.status(400).json({
          success: false,
          message: "Leave Type and a valid Total Allowed (days per session) are required",
        });
      }

      let saved;
      if (id) {
        saved = await StudentInfoActivity.findOneAndUpdate(
          { _id: id, school: sid(req), resource: "leave-quota" },
          { data: { leaveType: cleanType, totalAllowed: numAllowed } },
          { new: true }
        ).lean();
      } else {
        saved = await StudentInfoActivity.findOneAndUpdate(
          { school: sid(req), resource: "leave-quota", "data.leaveType": cleanType },
          {
            school: sid(req),
            resource: "leave-quota",
            data: { leaveType: cleanType, totalAllowed: numAllowed },
            createdBy: req.user?.id || null,
          },
          { upsert: true, new: true }
        ).lean();
      }

      res.json({
        success: true,
        message: "Leave quota saved successfully",
        data: {
          _id: saved._id,
          leaveType: saved.data?.leaveType || cleanType,
          totalAllowed: Number(saved.data?.totalAllowed ?? numAllowed),
        },
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to save student leave quota", error: e.message });
    }
  },

  deleteLeaveQuota: async (req, res) => {
    try {
      const { id } = req.params;
      const deleted = await StudentInfoActivity.findOneAndDelete({
        _id: id,
        school: sid(req),
        resource: "leave-quota",
      }).lean();
      if (!deleted) {
        return res.status(404).json({ success: false, message: "Leave quota not found" });
      }
      res.json({ success: true, message: "Leave quota deleted", data: { id } });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to delete student leave quota", error: e.message });
    }
  },

  listStudentRemarks: async (req, res) => {
    try {
      const { classId = "", section = "", studentId = "" } = req.query;
      const [sectionDocs, docs] = await Promise.all([
        Section.find({ school: sid(req), active: { $ne: false } }).sort({ name: 1 }).lean(),
        StudentInfoActivity.find({
          school: sid(req),
          resource: "remarks",
          ...(studentId ? { student: studentId } : {}),
        })
          .populate({
            path: "student",
            select: "firstName middleName lastName admissionNo rollNumber class section",
            populate: { path: "class", select: "class_text" },
          })
          .populate("createdBy", "username email name role")
          .sort({ createdAt: -1 })
          .lean(),
      ]);

      let sections = sectionDocs.map((s) => s.name).filter(Boolean);
      if (sections.length === 0) {
        sections = (await StudentAdmission.distinct("section", { school: sid(req), section: { $nin: ["", null] } })).sort();
      }

      let records = docs.map((d) => {
        const stu = d.student || {};
        const stuClassId = String(d.data?.classId || stu.class?._id || stu.class || "");
        const stuSection = String(d.data?.section || stu.section || "");
        const stuName = stu.firstName || stu.lastName ? fullName(stu) : d.data?.studentName || "Student";
        const admNo = stu.admissionNo || "";
        return {
          _id: d._id,
          studentId: String(stu._id || d.student || ""),
          studentName: admNo ? `${stuName} (${admNo})` : stuName,
          classId: stuClassId,
          className: stu.class?.class_text || "",
          section: stuSection,
          remark: d.data?.remark || "",
          addedBy: d.createdBy?.name || d.createdBy?.username || d.createdBy?.email || "Admin",
          date: d.data?.remarkDate || d.createdAt,
        };
      });

      if (classId) records = records.filter((r) => r.classId === String(classId));
      if (section) records = records.filter((r) => r.section === String(section));
      if (studentId) records = records.filter((r) => r.studentId === String(studentId));

      res.json({ success: true, data: { records, sections } });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to load student remarks", error: e.message });
    }
  },

  saveStudentRemark: async (req, res) => {
    try {
      const { id, classId = "", section = "", studentId, remark } = req.body || {};
      if (!studentId || !String(remark || "").trim()) {
        return res.status(400).json({ success: false, message: "Student and Remark are required" });
      }
      const adm = await StudentAdmission.findOne({ _id: studentId, school: sid(req) }).lean();
      if (!adm) {
        return res.status(404).json({ success: false, message: "Selected student not found" });
      }

      const payloadData = {
        classId: classId || String(adm.class || ""),
        section: section || adm.section || "",
        studentName: fullName(adm),
        remark: String(remark).trim(),
        remarkDate: new Date().toISOString(),
      };

      let saved;
      if (id) {
        saved = await StudentInfoActivity.findOneAndUpdate(
          { _id: id, school: sid(req), resource: "remarks" },
          { student: adm._id, data: payloadData },
          { new: true }
        ).lean();
      } else {
        saved = await StudentInfoActivity.create({
          school: sid(req),
          resource: "remarks",
          student: adm._id,
          data: payloadData,
          createdBy: req.user?.id || null,
        });
      }

      res.status(id ? 200 : 201).json({
        success: true,
        message: id ? "Remark updated successfully" : "Remark added successfully",
        data: saved,
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to save student remark", error: e.message });
    }
  },

  deleteStudentRemark: async (req, res) => {
    try {
      const { id } = req.params;
      const deleted = await StudentInfoActivity.findOneAndDelete({
        _id: id,
        school: sid(req),
        resource: "remarks",
      }).lean();
      if (!deleted) {
        return res.status(404).json({ success: false, message: "Remark not found" });
      }
      res.json({ success: true, message: "Remark deleted", data: { id } });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to delete student remark", error: e.message });
    }
  },

  getStudentPerformance: async (req, res) => {
    try {
      const { studentId = "" } = req.query;
      const [sectionDocs, examTypeDocs] = await Promise.all([
        Section.find({ school: sid(req), active: { $ne: false } }).sort({ name: 1 }).lean(),
        ExamType.find({ school: sid(req) }).sort({ createdAt: 1 }).lean(),
      ]);

      let sections = sectionDocs.map((s) => s.name).filter(Boolean);
      if (sections.length === 0) {
        sections = (await StudentAdmission.distinct("section", { school: sid(req), section: { $nin: ["", null] } })).sort();
      }
      const examTypes = [...new Set(examTypeDocs.map((e) => String(e.name || "").trim()).filter(Boolean))];

      if (!studentId) {
        return res.json({
          success: true,
          data: { sections, examTypes, student: null, series: [] },
        });
      }

      const adm = await StudentAdmission.findOne({ _id: studentId, school: sid(req) })
        .populate("class", "class_text")
        .lean();
      if (!adm) {
        return res.status(404).json({ success: false, message: "Selected student not found" });
      }

      const [manualDocs, examMarkDocs] = await Promise.all([
        StudentInfoActivity.find({
          school: sid(req),
          resource: "performance",
          student: adm._id,
        }).lean(),
        ExamMarks.find({
          school: sid(req),
          $or: [
            { student: adm._id },
            ...(adm.admissionNo ? [{ admissionNo: adm.admissionNo }] : []),
          ],
        }).lean(),
      ]);

      const byExamType = {};
      examMarkDocs.forEach((m) => {
        const et = String(m.examType || m.examName || "").trim();
        if (!et) return;
        if (!byExamType[et]) byExamType[et] = { obtained: 0, max: 0, gpa: "" };
        byExamType[et].obtained += Number(m.obtainedMarks || 0);
        byExamType[et].max += Number(m.maxMarks || 100);
      });

      const seriesMap = {};
      Object.entries(byExamType).forEach(([et, agg]) => {
        const pct = agg.max > 0 ? Math.round((agg.obtained / agg.max) * 100) : 0;
        seriesMap[et] = { examType: et, percentage: Math.min(100, Math.max(0, pct)), totalMarks: agg.obtained, gpa: "" };
      });

      // Manual entries from Performance Graph modal override/fill examType points
      manualDocs.forEach((d) => {
        const et = String(d.data?.examType || d.data?.examName || "").trim();
        if (!et) return;
        const pct = Number(d.data?.percentage ?? d.data?.totalMarks ?? 0);
        seriesMap[et] = {
          examType: et,
          percentage: Math.min(100, Math.max(0, Math.round(pct))),
          totalMarks: Number(d.data?.totalMarks ?? pct),
          gpa: d.data?.gpa || "",
        };
      });

      const orderedKeys = [...examTypes, ...Object.keys(seriesMap).filter((k) => !examTypes.includes(k))];
      const series = orderedKeys.filter((k) => seriesMap[k]).map((k) => seriesMap[k]);

      const sessionLabel =
        adm.academicYear ||
        manualDocs.find((d) => d.data?.session)?.data?.session ||
        examMarkDocs.find((m) => m.session)?.session ||
        `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`;

      res.json({
        success: true,
        data: {
          sections,
          examTypes,
          student: {
            _id: adm._id,
            name: fullName(adm),
            admissionNo: adm.admissionNo || "",
            className: adm.class?.class_text || "",
            section: adm.section || "",
            session: sessionLabel,
          },
          series,
        },
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to load student performance", error: e.message });
    }
  },

  saveStudentPerformanceMarks: async (req, res) => {
    try {
      const { classId = "", section = "", studentId, examType, totalMarks, gpa = "" } = req.body || {};
      const numMarks = Number(totalMarks);
      if (!studentId || !String(examType || "").trim() || Number.isNaN(numMarks) || numMarks < 0) {
        return res.status(400).json({
          success: false,
          message: "Student, Exam Type, and valid Total Marks are required",
        });
      }

      const adm = await StudentAdmission.findOne({ _id: studentId, school: sid(req) }).lean();
      if (!adm) {
        return res.status(404).json({ success: false, message: "Selected student not found" });
      }

      const cleanExamType = String(examType).trim();
      const pct = Math.min(100, Math.max(0, Math.round(numMarks)));

      const saved = await StudentInfoActivity.findOneAndUpdate(
        { school: sid(req), resource: "performance", student: adm._id, "data.examType": cleanExamType },
        {
          school: sid(req),
          resource: "performance",
          student: adm._id,
          data: {
            classId: classId || String(adm.class || ""),
            section: section || adm.section || "",
            examType: cleanExamType,
            totalMarks: numMarks,
            percentage: pct,
            gpa: String(gpa || "").trim(),
            session: adm.academicYear || `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`,
          },
          createdBy: req.user?.id || null,
        },
        { upsert: true, new: true }
      ).lean();

      res.json({
        success: true,
        message: "Performance marks saved successfully",
        data: saved,
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to save performance marks", error: e.message });
    }
  },

  /* ---------- Promote students (bulk class/section move) ---------- */

  promoteStudents: async (req, res) => {
    try {
      const { promotions } = req.body; // [{ studentId, toClassId, toClassName, toSection, toSession }]
      if (!Array.isArray(promotions) || !promotions.length)
        return res.status(400).json({ success: false, message: "Promotions list is required" });

      const results = [];
      for (const p of promotions) {
        if (!p.studentId || !mongoose.Types.ObjectId.isValid(p.studentId)) continue;
        if (!p.toClassId || !mongoose.Types.ObjectId.isValid(p.toClassId)) {
          results.push({ studentId: p.studentId, ok: false, error: "Valid target class is required" });
          continue;
        }
        const student = await StudentAdmission.findOne({ _id: p.studentId, school: sid(req) })
          .populate("class", "class_text");
        if (!student) {
          results.push({ studentId: p.studentId, ok: false, error: "Student not found" });
          continue;
        }

        const fromClass = student.class?._id || student.class;
        const fromClassName = student.class?.class_text || "";
        const fromSection = student.section || "";
        const fromSession = student.admissionSession || "";

        const nextClassObjId = new mongoose.Types.ObjectId(p.toClassId);
        const nextSection = String(p.toSection || "").trim() || fromSection;
        const nextSession = String(p.toSession || "").trim();

        const $set = {
          class: nextClassObjId,
          section: nextSection,
        };
        if (nextSession) $set.admissionSession = nextSession;

        await StudentAdmission.findByIdAndUpdate(student._id, { $set });

        if (student.studentUser) {
          await Student.findByIdAndUpdate(student.studentUser, { $set: { student_class: nextClassObjId } }).catch(() => {});
        }

        await StudentInfoActivity.create({
          school: sid(req),
          resource: "promote",
          student: student._id,
          data: {
            fromSession,
            toSession: nextSession || fromSession,
            fromClass: String(fromClass || ""),
            fromClassName,
            fromSection,
            toClassId: p.toClassId,
            toClassName: p.toClassName || "",
            toSection: nextSection,
            studentName: fullName(student),
            admissionNo: student.admissionNo,
          },
          status: "Completed",
          createdBy: req.user.id || req.user._id,
        });
        results.push({ studentId: p.studentId, ok: true });
      }

      const promotedCount = results.filter((r) => r.ok).length;
      res.json({
        success: true,
        promotedCount,
        message: `${promotedCount} student(s) promoted successfully.`,
        data: results,
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to promote students", error: e.message });
    }
  },

  /* ---------- Leaving / Transfer certificate ---------- */

  leavingCertificate: async (req, res) => {
    try {
      const student = await StudentAdmission.findOne({ _id: req.params.studentId, school: sid(req) })
        .populate("class", "class_text")
        .lean();
      if (!student) return res.status(404).json({ success: false, message: "Student not found" });

      const school = await School.findById(schoolId(req)).lean();
      const certNo = `TC/${new Date().getFullYear()}/${String(student.admissionNo || "").padStart(4, "0")}`;

      res.json({
        success: true,
        data: {
          certificateNo: certNo,
          issueDate: new Date(),
          school: {
            name: school?.school_name || school?.name || "",
            address: school?.address || "",
            city: school?.city || "",
            phone: school?.phone || school?.contactNumber || "",
            email: school?.email || "",
          },
          student: {
            name: fullName(student),
            admissionNo: student.admissionNo,
            rollNumber: student.rollNumber,
            className: student.class?.class_text || "",
            section: student.section,
            dateOfBirth: student.dateOfBirth,
            admissionDate: student.admissionDate,
            gender: student.gender,
            fatherName: student.fatherName,
            motherName: student.motherName,
            address: student.address,
            photo: student.photo,
          },
        },
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to generate leaving certificate", error: e.message });
    }
  },

  /* ---------- Leave quota + usage ---------- */

  leaveQuotaUsage: async (req, res) => {
    try {
      const { studentId } = req.query;
      if (!studentId) return res.status(400).json({ success: false, message: "studentId is required" });

      const student = await StudentAdmission.findOne({ _id: studentId, school: sid(req) }).lean();
      if (!student?.studentUser) return res.json({ success: true, data: {} });

      const usage = await Leave.aggregate([
        {
          $match: {
            school: sid(req),
            applicant_type: "Student",
            applicant: new mongoose.Types.ObjectId(student.studentUser),
            status: "Approved",
          },
        },
        { $group: { _id: "$leave_type", usedDays: { $sum: "$days" }, count: { $sum: 1 } } },
      ]);

      res.json({
        success: true,
        data: Object.fromEntries(usage.map((u) => [u._id, { usedDays: u.usedDays, count: u.count }])),
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to load leave usage", error: e.message });
    }
  },

  /* ---------- Additional / Optional Subjects Class Sheet & Bulk Save ---------- */

  additionalSubjectsClassSheet: async (req, res) => {
    try {
      const school = sid(req);
      const { classId, section = "" } = req.query;
      if (!classId || !mongoose.Types.ObjectId.isValid(classId)) {
        return res.status(400).json({ success: false, message: "Please select a valid class." });
      }
      const classObjId = new mongoose.Types.ObjectId(classId);
      const classDoc = await Class.findOne({ _id: classObjId, school }).select("class_text class_num").lean();
      if (!classDoc) {
        return res.status(404).json({ success: false, message: "Selected class not found." });
      }
      const className = String(classDoc.class_text || "").trim();
      const classNameLower = className.toLowerCase();
      const secClean = String(section || "").trim();
      const secLower = secClean.toLowerCase();

      const studentFilter = {
        school,
        class: classObjId,
        isDisabled: { $ne: true },
        status: { $ne: "Inactive" },
      };
      if (secClean) studentFilter.section = secClean;

      const [examSystems, students] = await Promise.all([
        ExamSystem.find({ school, status: { $ne: "Inactive" } })
          .select("name className section classAssignments subjectAssignments")
          .lean(),
        StudentAdmission.find(studentFilter)
          .populate("class", "class_text class_num")
          .select("admissionNo rollNumber firstName lastName section class additionalSubjects photo")
          .lean(),
      ]);

      // Extract Optional / Additional subjects configured in Exam System Subject for this class
      const subjectMap = new Map();
      const matchesClass = (cId, cName) => {
        if (cId && String(cId) === String(classObjId)) return true;
        if (cName && String(cName).trim().toLowerCase() === classNameLower) return true;
        return false;
      };

      for (const sys of examSystems) {
        const sysAssignedToClass =
          matchesClass(null, sys.className) ||
          (sys.classAssignments || []).some(
            (ca) => ca.enabled !== false && matchesClass(ca.classId, ca.className)
          );

        for (const sa of sys.subjectAssignments || []) {
          if (sa.enabled === false) continue;
          const sType = String(sa.type || "").trim();
          if (sType !== "Optional" && sType !== "Additional") continue;

          const hasExplicitClass = Boolean(sa.classId || String(sa.className || "").trim());
          const saMatchesClass = hasExplicitClass
            ? matchesClass(sa.classId, sa.className)
            : sysAssignedToClass;
          if (!saMatchesClass) continue;

          const saSec = String(sa.section || "").trim().toLowerCase();
          if (secLower && saSec && saSec !== secLower) continue;

          const sName = String(sa.subjectName || "").trim();
          if (!sName) continue;
          const dedupeKey = sName.toLowerCase();
          if (!subjectMap.has(dedupeKey)) {
            subjectMap.set(dedupeKey, {
              key: dedupeKey,
              subjectId: sa.subjectId ? String(sa.subjectId) : null,
              subjectName: sName,
              type: sType,
              examSystemName: sys.name || "",
            });
          }
        }
      }

      const availableSubjects = [...subjectMap.values()].sort((a, b) => {
        if (a.type !== b.type) return a.type === "Optional" ? -1 : 1;
        return a.subjectName.localeCompare(b.subjectName);
      });

      // Sort students naturally by numeric Roll No, then Admission No, then Name
      const sortedStudents = [...students].sort((a, b) => {
        const ra = parseInt(String(a.rollNumber || "").replace(/\D/g, ""), 10);
        const rb = parseInt(String(b.rollNumber || "").replace(/\D/g, ""), 10);
        if (!Number.isNaN(ra) && !Number.isNaN(rb) && ra !== rb) return ra - rb;
        return String(a.admissionNo || "").localeCompare(String(b.admissionNo || ""), undefined, { numeric: true });
      });

      const formattedStudents = sortedStudents.map((s) => ({
        _id: s._id,
        admissionNo: s.admissionNo || "",
        rollNumber: s.rollNumber || "",
        name: fullName(s),
        section: s.section || "",
        className: s.class?.class_text || className,
        additionalSubjects: (s.additionalSubjects || []).map((sub) => ({
          subjectId: sub.subjectId ? String(sub.subjectId) : null,
          subjectName: sub.subjectName || "",
          type: sub.type === "Optional" ? "Optional" : "Additional",
        })),
      }));

      const assignedStudents = formattedStudents.filter((s) => s.additionalSubjects.length > 0).length;

      res.json({
        success: true,
        data: {
          classInfo: { id: String(classDoc._id), name: className },
          section: secClean,
          availableSubjects,
          students: formattedStudents,
          stats: {
            totalStudents: formattedStudents.length,
            configuredSubjects: availableSubjects.length,
            assignedStudents,
          },
        },
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to load additional subjects sheet", error: e.message });
    }
  },

  saveAdditionalSubjectsBulk: async (req, res) => {
    try {
      const school = sid(req);
      const { updates } = req.body || {};
      if (!Array.isArray(updates) || !updates.length) {
        return res.status(400).json({ success: false, message: "No student changes to save." });
      }

      const ops = [];
      for (const item of updates) {
        if (!item?.studentId || !mongoose.Types.ObjectId.isValid(item.studentId)) continue;
        const cleanSubjects = (Array.isArray(item.subjects) ? item.subjects : [])
          .filter((sub) => String(sub?.subjectName || "").trim())
          .map((sub) => ({
            subjectId: sub.subjectId && mongoose.Types.ObjectId.isValid(sub.subjectId)
              ? new mongoose.Types.ObjectId(sub.subjectId)
              : null,
            subjectName: String(sub.subjectName).trim(),
            type: sub.type === "Optional" ? "Optional" : "Additional",
          }));

        ops.push({
          updateOne: {
            filter: { _id: new mongoose.Types.ObjectId(item.studentId), school },
            update: { $set: { additionalSubjects: cleanSubjects } },
          },
        });
      }

      if (!ops.length) {
        return res.status(400).json({ success: false, message: "No valid student updates provided." });
      }

      const result = await StudentAdmission.bulkWrite(ops, { ordered: false });
      res.json({
        success: true,
        updatedCount: result.modifiedCount ?? ops.length,
        message: `Saved additional/optional subjects for ${ops.length} student(s).`,
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to save additional subjects", error: e.message });
    }
  },

  /* ---------- School Leaving Certificate Report (CRUD + Prefill) ---------- */

  listLeavingCertificates: async (req, res) => {
    try {
      const school = sid(req);
      const { issueDateFrom, issueDateTo, session, classId, search, sortOrder = "desc" } = req.query;
      const filter = { school };

      if (issueDateFrom || issueDateTo) {
        filter.dateOfIssue = {};
        if (issueDateFrom) {
          const d = new Date(issueDateFrom);
          if (!Number.isNaN(d.getTime())) filter.dateOfIssue.$gte = d;
        }
        if (issueDateTo) {
          const d = new Date(issueDateTo);
          if (!Number.isNaN(d.getTime())) {
            d.setHours(23, 59, 59, 999);
            filter.dateOfIssue.$lte = d;
          }
        }
        if (!Object.keys(filter.dateOfIssue).length) delete filter.dateOfIssue;
      }

      if (session && String(session).trim()) {
        filter.session = String(session).trim();
      }
      if (classId && mongoose.Types.ObjectId.isValid(classId)) {
        filter.classId = new mongoose.Types.ObjectId(classId);
      }
      if (search && String(search).trim()) {
        const escaped = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const rx = new RegExp(escaped, "i");
        filter.$or = [
          { certificateNo: rx },
          { slNo: rx },
          { username: rx },
          { studentName: rx },
          { admissionNo: rx },
          { reason: rx },
        ];
      }

      const dir = sortOrder === "asc" ? 1 : -1;
      const [records, schoolDoc] = await Promise.all([
        LeavingCertificate.find(filter).sort({ dateOfIssue: dir, createdAt: -1 }).limit(5000).lean(),
        School.findById(school).lean(),
      ]);

      res.json({
        success: true,
        data: records,
        school: formatSchoolBranding(schoolDoc),
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to load leaving certificate report", error: e.message });
    }
  },

  prefillLeavingCertificate: async (req, res) => {
    try {
      const school = sid(req);
      const { studentId } = req.params;
      if (!mongoose.Types.ObjectId.isValid(studentId)) {
        return res.status(400).json({ success: false, message: "Invalid student ID" });
      }

      const [student, schoolDoc, certCount, certificateTemplate] = await Promise.all([
        StudentAdmission.findOne({ _id: studentId, school }).populate("class", "class_text class_num").lean(),
        School.findById(school).lean(),
        LeavingCertificate.countDocuments({ school }),
        MasterConfiguration.findOne({
          school,
          module: "certificate-settings",
          active: { $ne: false },
          "data.isDefault": true,
        }).lean(),
      ]);
      if (!student) return res.status(404).json({ success: false, message: "Student not found" });
      let activeCertificateTemplate = certificateTemplate;
      if (!activeCertificateTemplate) {
        activeCertificateTemplate = await MasterConfiguration.findOne({
          school,
          module: "certificate-settings",
          active: { $ne: false },
        }).sort({ createdAt: -1 }).lean();
      }

      const className = student.class?.class_text || "";
      const classObjId = student.class?._id || null;

      // Auto-fetch subjects from ExamSystem for this class + student's additionalSubjects
      const subjectSet = new Set();
      if (classObjId || className) {
        const systems = await ExamSystem.find({ school, status: { $ne: "Inactive" } })
          .select("className classAssignments subjectAssignments subjects")
          .lean();
        const clsLower = className.toLowerCase();
        for (const sys of systems) {
          const sysMatch = String(sys.className || "").trim().toLowerCase() === clsLower
            || (sys.classAssignments || []).some((ca) => (ca.classId && String(ca.classId) === String(classObjId)) || String(ca.className || "").trim().toLowerCase() === clsLower);
          for (const sa of sys.subjectAssignments || []) {
            if (sa.enabled === false) continue;
            const hasExplicit = Boolean(sa.classId || String(sa.className || "").trim());
            const ok = hasExplicit
              ? ((sa.classId && String(sa.classId) === String(classObjId)) || String(sa.className || "").trim().toLowerCase() === clsLower)
              : sysMatch;
            if (ok && sa.subjectName && sa.type === "Core") subjectSet.add(String(sa.subjectName).trim().toUpperCase());
          }
          if (sysMatch && !subjectSet.size) {
            (sys.subjects || []).forEach((s) => s.subjectName && subjectSet.add(String(s.subjectName).trim().toUpperCase()));
          }
        }
      }
      (student.additionalSubjects || []).forEach((s) => s.subjectName && subjectSet.add(String(s.subjectName).trim().toUpperCase()));

      // Compute attendance days if available
      let totalWorkingDays = "";
      let totalPresentDays = "";
      if (student.studentUser) {
        const att = await Attendance.find({ school, student: student.studentUser }).select("status").lean();
        if (att.length) {
          totalWorkingDays = String(att.length);
          totalPresentDays = String(att.filter((a) => String(a.status || "").toLowerCase() === "present").length);
        }
      }

      const catUpper = String(student.category || "").trim().toUpperCase();
      const belongsToReserved = ["SC", "ST", "OBC", "EBC", "BC"].includes(catUpper) ? "Yes" : "No";
      const nextSlNo = `${1000 + certCount + 1}${className ? className.replace(/\s+/g, "").toUpperCase().slice(0, 4) : ""}`;
      const certNo = student.admissionNo || `TC-${certCount + 1}`;
      const todayIso = new Date().toISOString().slice(0, 10);

      res.json({
        success: true,
        school: formatSchoolBranding(schoolDoc),
        certificateTemplate: activeCertificateTemplate?.data ? {
          name: activeCertificateTemplate.name,
          ...activeCertificateTemplate.data,
        } : null,
        data: {
          student: String(student._id),
          slNo: nextSlNo,
          certificateNo: certNo,
          apaarId: student.apaarId || "",
          udiseNo: schoolDoc?.registrationNo || "",
          schoolCode: schoolDoc?.affiliationNo || "",
          boardRegNo: student.username || student.registrationNo || "",
          boardRollNo: student.rollNumber || "",
          username: student.username || (student.admissionNo ? `std${student.admissionNo}` : ""),
          studentName: fullName(student).toUpperCase(),
          admissionNo: student.admissionNo || "",
          classId: classObjId ? String(classObjId) : "",
          className,
          section: student.section || "",
          session: student.admissionSession || "",
          motherName: (student.motherName || "").toUpperCase(),
          fatherName: (student.fatherName || "").toUpperCase(),
          dateOfBirth: student.dateOfBirth ? new Date(student.dateOfBirth).toISOString().slice(0, 10) : "",
          religion: (student.religion || "").toUpperCase(),
          nationality: (student.nationality || "INDIAN").toUpperCase(),
          category: catUpper,
          belongsToReserved,
          gender: (student.gender || "").toUpperCase(),
          firstAdmissionDate: student.admissionDate ? new Date(student.admissionDate).toISOString().slice(0, 10) : "",
          firstAdmissionClass: className.toUpperCase(),
          whetherFailed: "No",
          lastStudiedClass: className.toUpperCase(),
          lastExamResult: "",
          qualifiedForPromotion: "Yes",
          duesPaidUpto: "",
          feeConcessionAvailed: student.studentType && student.studentType !== "None" && student.studentType !== "General" ? "Yes" : "No",
          feeConcessionNature: student.studentType && student.studentType !== "None" && student.studentType !== "General" ? student.studentType : "",
          totalWorkingDays,
          totalPresentDays,
          subjectsStudied: [...subjectSet].join(", "),
          nccScoutDetail: "NO",
          extraCurricular: "",
          generalConduct: "Good",
          reason: "TRANSFER TO OTHER SCHOOL",
          dateOfApplication: todayIso,
          dateOfIssue: todayIso,
          dateOfLeaving: todayIso,
          remarks: "",
        },
      });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to prefill leaving certificate", error: e.message });
    }
  },

  createLeavingCertificate: async (req, res) => {
    try {
      const school = sid(req);
      const body = req.body || {};
      if (!body.student || !mongoose.Types.ObjectId.isValid(body.student)) {
        return res.status(400).json({ success: false, message: "Please select a valid student." });
      }
      if (!String(body.certificateNo || "").trim()) {
        return res.status(400).json({ success: false, message: "Certificate No is required." });
      }

      const [studentDoc, schoolDoc] = await Promise.all([
        StudentAdmission.findOne({ _id: body.student, school }).populate("class", "class_text").lean(),
        School.findById(school).select("owner_name school_name").lean(),
      ]);
      if (!studentDoc) return res.status(404).json({ success: false, message: "Student not found." });

      const parseDate = (v) => {
        if (!v) return null;
        const d = new Date(v);
        return Number.isNaN(d.getTime()) ? null : d;
      };

      const issuerName = String(
        body.issuedBy || req.user?.name || req.user?.owner_name || schoolDoc?.owner_name || "Admin"
      ).trim();

      const record = await LeavingCertificate.create({
        school,
        student: studentDoc._id,
        slNo: String(body.slNo || "").trim(),
        certificateNo: String(body.certificateNo).trim(),
        apaarId: String(body.apaarId || studentDoc.apaarId || "").trim(),
        udiseNo: String(body.udiseNo || "").trim(),
        schoolCode: String(body.schoolCode || "").trim(),
        boardRegNo: String(body.boardRegNo || "").trim(),
        boardRollNo: String(body.boardRollNo || studentDoc.rollNumber || "").trim(),
        username: String(body.username || studentDoc.username || "").trim(),
        studentName: String(body.studentName || fullName(studentDoc)).trim(),
        admissionNo: String(body.admissionNo || studentDoc.admissionNo || "").trim(),
        classId: body.classId && mongoose.Types.ObjectId.isValid(body.classId)
          ? new mongoose.Types.ObjectId(body.classId)
          : (studentDoc.class?._id || null),
        className: String(body.className || studentDoc.class?.class_text || "").trim(),
        section: String(body.section || studentDoc.section || "").trim(),
        session: String(body.session || studentDoc.admissionSession || "").trim(),
        motherName: String(body.motherName || studentDoc.motherName || "").trim(),
        fatherName: String(body.fatherName || studentDoc.fatherName || "").trim(),
        dateOfBirth: parseDate(body.dateOfBirth) || studentDoc.dateOfBirth || null,
        religion: String(body.religion || studentDoc.religion || "").trim(),
        nationality: String(body.nationality || studentDoc.nationality || "INDIAN").trim(),
        category: String(body.category || studentDoc.category || "").trim(),
        belongsToReserved: String(body.belongsToReserved || "No").trim(),
        gender: String(body.gender || studentDoc.gender || "").trim(),
        firstAdmissionDate: parseDate(body.firstAdmissionDate) || studentDoc.admissionDate || null,
        firstAdmissionClass: String(body.firstAdmissionClass || "").trim(),
        whetherFailed: String(body.whetherFailed || "No").trim(),
        lastStudiedClass: String(body.lastStudiedClass || "").trim(),
        lastExamResult: String(body.lastExamResult || "").trim(),
        qualifiedForPromotion: String(body.qualifiedForPromotion || "").trim(),
        duesPaidUpto: String(body.duesPaidUpto || "").trim(),
        feeConcessionAvailed: String(body.feeConcessionAvailed || "").trim(),
        feeConcessionNature: String(body.feeConcessionNature || "").trim(),
        totalWorkingDays: String(body.totalWorkingDays || "").trim(),
        totalPresentDays: String(body.totalPresentDays || "").trim(),
        subjectsStudied: String(body.subjectsStudied || "").trim(),
        nccScoutDetail: String(body.nccScoutDetail || "NO").trim(),
        extraCurricular: String(body.extraCurricular || "").trim(),
        generalConduct: String(body.generalConduct || "Good").trim(),
        reason: String(body.reason || "").trim(),
        dateOfApplication: parseDate(body.dateOfApplication),
        dateOfIssue: parseDate(body.dateOfIssue) || new Date(),
        dateOfLeaving: parseDate(body.dateOfLeaving),
        remarks: String(body.remarks || "").trim(),
        issuedBy: issuerName,
        createdBy: req.user?.id || req.user?._id || null,
      });

      // Optionally update student's lifecycle status (PASSOUT / DROPOUT)
      const nextStatus = String(body.updateStudentStatus || "").trim().toUpperCase();
      if (["PASSOUT", "DROPOUT"].includes(nextStatus)) {
        await StudentAdmission.findOneAndUpdate(
          { _id: studentDoc._id, school },
          { $set: { studentStatus: nextStatus } }
        );
      }

      res.status(201).json({ success: true, data: record, message: "Leaving certificate issued successfully." });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to issue leaving certificate", error: e.message });
    }
  },

  updateLeavingCertificate: async (req, res) => {
    try {
      const school = sid(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid certificate ID" });
      }
      const body = { ...(req.body || {}) };
      delete body._id;
      delete body.school;
      delete body.student;
      delete body.updateStudentStatus;
      ["dateOfBirth", "firstAdmissionDate", "dateOfApplication", "dateOfIssue", "dateOfLeaving"].forEach((dk) => {
        if (dk in body) {
          if (!body[dk]) body[dk] = null;
          else {
            const d = new Date(body[dk]);
            body[dk] = Number.isNaN(d.getTime()) ? null : d;
          }
        }
      });
      if (body.classId && !mongoose.Types.ObjectId.isValid(body.classId)) delete body.classId;

      const updated = await LeavingCertificate.findOneAndUpdate(
        { _id: id, school },
        { $set: body },
        { new: true }
      ).lean();
      if (!updated) return res.status(404).json({ success: false, message: "Leaving certificate not found." });
      res.json({ success: true, data: updated, message: "Leaving certificate updated." });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to update leaving certificate", error: e.message });
    }
  },

  deleteLeavingCertificate: async (req, res) => {
    try {
      const school = sid(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid certificate ID" });
      }
      const deleted = await LeavingCertificate.findOneAndDelete({ _id: id, school });
      if (!deleted) return res.status(404).json({ success: false, message: "Leaving certificate not found." });
      res.json({ success: true, message: "Leaving certificate deleted." });
    } catch (e) {
      res.status(500).json({ success: false, message: "Unable to delete leaving certificate", error: e.message });
    }
  },
};
