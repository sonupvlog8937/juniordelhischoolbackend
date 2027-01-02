const mongoose = require("mongoose");
const StudentProfile = require("../model/studentProfile.model");
const Student = require("../model/role/student.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const LeavingCertificate = require("../model/leavingCertificate.model");
const Class = require("../model/class.model");
const Section = require("../model/section.model");
const School = require("../model/role/school.model");
const Attendance = require("../model/attendance.model");
const { ExamMarks } = require("../model/exam/exam.models");
const { sortByRollAsc } = require("../utils/studentRollSort");

const resources = new Set(["pillar", "event-type", "event-master", "entry", "verification", "sports-profile", "sports-setup"]);
const schoolId = (req) => req.user?.schoolId || req.user?.school;
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const unwrapProfileData = (payload = {}) => {
  if (payload?.data && typeof payload.data === "object" && !Array.isArray(payload.data)) {
    return { ...payload.data };
  }
  return { ...payload };
};

const normalizeProfileRecord = (record) => {
  if (!record) return record;
  const data = unwrapProfileData(record.data || {});
  return { ...record, data };
};

const buildFilter = (req) => {
  const filter = { school: schoolId(req), resource: req.params.resource };
  if (req.query.status) filter.status = req.query.status;
  if (req.query.student) filter.student = req.query.student;
  if (req.query.event) filter["data.eventId"] = req.query.event;
  if (req.query.pillar) filter["data.pillarId"] = req.query.pillar;
  if (req.query.month) filter["data.month"] = req.query.month;
  if (req.query.q) {
    const rx = new RegExp(escapeRegex(req.query.q), "i");
    filter.$or = ["name", "title", "studentName", "eventName", "pillar", "type", "game", "description"].map((key) => ({ [`data.${key}`]: rx }));
  }
  return filter;
};

const resolveOwnStudentContext = async (req) => {
  const school = schoolId(req);
  const userId = req.user?.id || req.user?._id;
  const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();

  const admissionFilter =
    roleUpper === "PARENT"
      ? { school, parentUser: userId }
      : { school, studentUser: userId };

  let admission = school && userId
    ? await StudentAdmission.findOne(admissionFilter).populate("class", "class_text class_num").lean().catch(() => null)
    : null;

  let studentDoc = null;
  if (!admission && roleUpper !== "PARENT" && userId && mongoose.Types.ObjectId.isValid(userId)) {
    studentDoc = await Student.findById(userId)
      .select("name email roll_number student_class")
      .populate("student_class", "class_text class_num")
      .lean()
      .catch(() => null);
    if (studentDoc && school) {
      const fallbackOr = [];
      if (studentDoc.email) fallbackOr.push({ email: studentDoc.email });
      if (studentDoc.roll_number) fallbackOr.push({ rollNumber: studentDoc.roll_number });
      if (fallbackOr.length > 0) {
        admission = await StudentAdmission.findOne({ school, $or: fallbackOr })
          .populate("class", "class_text class_num")
          .lean()
          .catch(() => null);
      }
    }
  }

  const studentIds = [...new Set([userId, admission?._id, admission?.studentUser].filter(Boolean).map(String))]
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));

  const name = admission
    ? `${admission.firstName || ""} ${admission.lastName || ""}`.trim()
    : studentDoc?.name || req.user?.name || req.user?.username || "Student";
  const className = admission?.class?.class_text || studentDoc?.student_class?.class_text || "";
  const section = admission?.section || "";

  return {
    school,
    userId,
    studentIds,
    studentInfo: {
      id: admission?._id || studentDoc?._id || userId,
      name,
      className,
      classNum: admission?.class?.class_num ?? studentDoc?.student_class?.class_num ?? null,
      section,
      admissionNo: admission?.admissionNo || "",
      rollNumber: admission?.rollNumber || studentDoc?.roll_number || "",
      photo: admission?.studentPhoto || admission?.photo || "",
      email: admission?.email || studentDoc?.email || req.user?.email || "",
      phone: admission?.mobileNumber || admission?.phone || "",
      status: admission?.status || "Active",
    },
  };
};

const normalizePillar = (p) => {
  const d = unwrapProfileData(p?.data || {});
  return {
    _id: String(p._id),
    name: String(d.name || d.title || "").trim(),
    description: String(d.description || "").trim(),
  };
};

const normalizeOpenEvent = (ev) => {
  const d = unwrapProfileData(ev?.data || {});
  const grades = Array.isArray(d.grades)
    ? d.grades.map((g) => String(g || "").trim()).filter(Boolean)
    : d.grade
      ? [String(d.grade).trim()]
      : [];
  return {
    _id: String(ev._id),
    eventName: String(d.eventName || d.title || d.name || "").trim(),
    pillar: String(d.pillar || d.pillarName || "").trim(),
    eventType: String(d.eventType || d.type || "").trim(),
    month: String(d.month || "").trim(),
    grades,
    evidenceRequired: d.evidenceRequired || d.evidence || "No",
    description: String(d.description || "").trim(),
  };
};

module.exports = {
  list: async (req, res) => {
    try {
      if (!resources.has(req.params.resource)) return res.status(400).json({ success: false, message: "Invalid student profile resource" });
      const records = (await StudentProfile.find(buildFilter(req)).sort({ createdAt: -1 }).limit(1000).lean())
        .map(normalizeProfileRecord);
      const meta = {};
      if (req.params.resource === "event-type") {
        const defaultLevels = ["School", "Inter-house", "Community", "City", "Inter-school", "State", "National", "International"];
        const existingLevels = records.map((r) => r.data?.level).filter(Boolean);
        meta.levels = [...new Set([...defaultLevels, ...existingLevels])];
      }
      if (req.params.resource === "event-master") {
        const classDocs = await Class.find({ school: schoolId(req) }).sort({ class_num: 1, class_text: 1 }).select("class_text").lean();
        meta.grades = [...new Set(classDocs.map((c) => c.class_text).filter(Boolean))];
        meta.months = ["April", "May", "June", "July", "August", "September", "October", "November", "December", "January", "February", "March"];
        meta.evidenceOptions = ["Yes", "No"];
        meta.entryRequirements = ["Optional", "Mandatory"];
        meta.verificationAuthorities = ["Class Teacher", "Subject Teacher", "Coordinator", "Principal"];
      }
      if (req.params.resource === "entry") {
        const [classDocs, pillarDocs, eventDocs] = await Promise.all([
          Class.find({ school: schoolId(req) }).sort({ class_num: 1, class_text: 1 }).select("class_text").lean(),
          StudentProfile.find({ school: schoolId(req), resource: "pillar", status: { $ne: "Inactive" } }).select("data.name data.title").lean(),
          StudentProfile.find({ school: schoolId(req), resource: "event-master", status: { $ne: "Inactive" } }).select("data.eventName").lean(),
        ]);
        meta.classes = [...new Set(classDocs.map((c) => c.class_text).filter(Boolean))];
        meta.pillars = [...new Set(pillarDocs.map((p) => p.data?.name || p.data?.title).filter(Boolean))];
        meta.titles = [...new Set([
          ...eventDocs.map((e) => e.data?.eventName),
          ...records.map((r) => r.data?.eventName || r.data?.title),
        ].filter(Boolean))];
        meta.statuses = ["Draft", "Submitted", "Verified", "Sent Back", "Rejected"];
        meta.summary = {
          total: records.length,
          submitted: records.filter((r) => ["Submitted", "Pending"].includes(r.status)).length,
          verified: records.filter((r) => ["Verified", "Approved"].includes(r.status)).length,
        };
      }
      res.json({ success: true, data: records, meta });
    } catch (error) { res.status(500).json({ success: false, message: "Unable to load student profile records", error: error.message }); }
  },
  stats: async (req, res) => {
    try {
      const resource = req.query.resource;
      if (!resources.has(resource)) return res.status(400).json({ success: false, message: "Invalid student profile resource" });
      const rows = await StudentProfile.aggregate([
        { $match: { school: schoolId(req), resource } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]);
      const byStatus = rows.reduce((acc, row) => ({ ...acc, [row._id || "Active"]: row.count }), {});
      const total = rows.reduce((sum, row) => sum + row.count, 0);
      res.json({ success: true, data: { total, byStatus } });
    } catch (error) { res.status(500).json({ success: false, message: "Unable to load student profile stats", error: error.message }); }
  },
  students: async (req, res) => {
    try {
      const sid = schoolId(req);
      const rx = req.query.q ? new RegExp(escapeRegex(req.query.q), "i") : null;
      const includeLeft = req.query.includeLeft === "true";
      const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
      const pageNum = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limitNum = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 20));

      const filter = { school: sid, ...(includeLeft ? {} : { status: { $ne: "Inactive" } }) };
      if (req.query.classId) filter.class = req.query.classId;
      if (req.query.section) filter.section = req.query.section;
      if (rx) filter.$or = [{ firstName: rx }, { lastName: rx }, { admissionNo: rx }, { rollNumber: rx }];

      const [allStudents, classDocs, sectionDocs] = await Promise.all([
        StudentAdmission.find(filter)
          .populate("class", "class_text class_num")
          .populate("studentUser", "username email")
          .select("admissionNo rollNumber firstName lastName photo studentPhoto class section gender dateOfBirth status studentUser")
          .lean(),
        Class.find({ school: sid }).sort({ class_num: 1, class_text: 1 }).select("class_text").lean(),
        Section.find({ school: sid, active: { $ne: false } }).sort({ name: 1 }).select("name").lean(),
      ]);
      const sortedStudents = sortByRollAsc(allStudents);
      const total = sortedStudents.length;
      const students = hasPagination
        ? sortedStudents.slice((pageNum - 1) * limitNum, (pageNum - 1) * limitNum + limitNum)
        : sortedStudents.slice(0, 1000);

      const data = students.map((student) => ({
        id: student._id,
        username: student.studentUser?.username || student.studentUser?.email || student.admissionNo || "",
        admissionNo: student.admissionNo,
        rollNumber: student.rollNumber,
        name: `${student.firstName || ""} ${student.lastName || ""}`.trim(),
        photo: student.studentPhoto || student.photo || "",
        classId: String(student.class?._id || student.class || ""),
        className: student.class?.class_text || "",
        classNum: student.class?.class_num ?? null,
        section: student.section || "",
        gender: student.gender,
        dateOfBirth: student.dateOfBirth,
        status: student.status || "Active",
      }));

      const totalPages = Math.max(1, Math.ceil(total / limitNum));
      const sections = sectionDocs.map((s) => s.name).filter(Boolean);
      res.json({
        success: true,
        data,
        meta: {
          classes: classDocs.map((c) => ({ _id: String(c._id), class_text: c.class_text })),
          sections: sections.length ? sections : [...new Set(data.map((s) => s.section).filter(Boolean))].sort(),
        },
        pagination: { page: Math.min(pageNum, totalPages), limit: limitNum, total, totalPages },
      });
    } catch (error) { res.status(500).json({ success: false, message: "Unable to load students", error: error.message }); }
  },
  create: async (req, res) => {
    try {
      if (!resources.has(req.params.resource)) return res.status(400).json({ success: false, message: "Invalid student profile resource" });
      if (!req.body || typeof req.body !== "object") return res.status(400).json({ success: false, message: "Profile data is required" });
      const profileData = unwrapProfileData(req.body);
      const record = await StudentProfile.create({
        school: schoolId(req),
        resource: req.params.resource,
        data: profileData,
        student: profileData.studentId || profileData.student || req.body.studentId || req.body.student || null,
        status: req.body.status || profileData.status || "Active",
        createdBy: req.user.id,
      });
      res.status(201).json({ success: true, data: normalizeProfileRecord(record.toObject ? record.toObject() : record), message: "Student profile record created" });
    } catch (error) { res.status(500).json({ success: false, message: "Unable to create student profile record", error: error.message }); }
  },
  update: async (req, res) => {
    try {
      const profileData = unwrapProfileData(req.body);
      const record = await StudentProfile.findOneAndUpdate(
        { _id: req.params.id, school: schoolId(req), resource: req.params.resource },
        {
          data: profileData,
          student: profileData.studentId || profileData.student || req.body.studentId || req.body.student || null,
          status: req.body.status || profileData.status || "Active",
        },
        { new: true }
      );
      if (!record) return res.status(404).json({ success: false, message: "Student profile record not found" });
      res.json({ success: true, data: normalizeProfileRecord(record.toObject ? record.toObject() : record), message: "Student profile record updated" });
    } catch (error) { res.status(500).json({ success: false, message: "Unable to update student profile record", error: error.message }); }
  },
  // Aggregated annual profile for one student (grs /student-profile/annual)
  annual: async (req, res) => {
    try {
      const studentId = req.params.studentId;
      const [student, pillars, eventTypes, events, entries, verifications, sports] = await Promise.all([
        StudentAdmission.findOne({ _id: studentId, school: schoolId(req) }).populate("class", "class_text class_num").lean(),
        StudentProfile.find({ school: schoolId(req), resource: "pillar", status: "Active" }).lean(),
        StudentProfile.find({ school: schoolId(req), resource: "event-type", status: "Active" }).lean(),
        StudentProfile.find({ school: schoolId(req), resource: "event-master", student: studentId }).sort({ "data.date": -1 }).lean(),
        StudentProfile.find({ school: schoolId(req), resource: "entry", student: studentId }).sort({ createdAt: -1 }).lean(),
        StudentProfile.find({ school: schoolId(req), resource: "verification", student: studentId }).sort({ createdAt: -1 }).lean(),
        StudentProfile.find({ school: schoolId(req), resource: { $in: ["sports-profile", "sports-setup"] }, student: studentId }).lean(),
      ]);
      if (!student) return res.status(404).json({ success: false, message: "Student not found" });
      const name = `${student.firstName || ""} ${student.lastName || ""}`.trim();
      res.json({
        success: true,
        data: {
          student: { id: student._id, name, admissionNo: student.admissionNo, rollNumber: student.rollNumber, photo: student.photo, className: student.class?.class_text || "", section: student.section, gender: student.gender, dateOfBirth: student.dateOfBirth },
          pillars: pillars.map((p) => p.data),
          eventTypes: eventTypes.map((t) => t.data),
          events: events.map((e) => ({ id: e._id, ...e.data, status: e.status })),
          entries: entries.map((en) => ({ id: en._id, ...en.data, status: en.status })),
          verifications: verifications.map((v) => ({ id: v._id, ...v.data, status: v.status })),
          sports: sports.map((s) => ({ id: s._id, resource: s.resource, ...s.data, status: s.status })),
        },
      });
    } catch (error) { res.status(500).json({ success: false, message: "Unable to load annual profile", error: error.message }); }
  },

  // School CV aggregation for one student (grs /student-profile/cv)
  cv: async (req, res) => {
    try {
      const sid = schoolId(req);
      const studentId = req.params.studentId;
      const [student, schoolDoc, pillars, events, entries, sports, verifications] = await Promise.all([
        StudentAdmission.findOne({ _id: studentId, school: sid }).populate("class", "class_text class_num").lean(),
        School.findById(sid).select("school_name name address").lean(),
        StudentProfile.find({ school: sid, resource: "pillar", status: { $ne: "Inactive" } }).lean(),
        StudentProfile.find({ school: sid, resource: "event-master", student: studentId, status: { $ne: "Rejected" } }).sort({ "data.date": -1 }).limit(50).lean(),
        StudentProfile.find({ school: sid, resource: "entry", student: studentId, status: { $in: ["Verified", "Approved"] } }).sort({ createdAt: -1 }).limit(200).lean(),
        StudentProfile.find({ school: sid, resource: { $in: ["sports-profile", "sports-setup"] }, student: studentId }).lean(),
        StudentProfile.find({ school: sid, resource: "verification", student: studentId }).lean(),
      ]);
      if (!student) return res.status(404).json({ success: false, message: "Student not found" });

      const areasCovered = new Set(entries.map((e) => e.data?.pillar || e.data?.pillarName).filter(Boolean)).size;
      const evidenceLinks = entries.filter((e) => Boolean(e.data?.evidenceUrl || e.data?.certificateUrl)).length;

      res.json({
        success: true,
        data: {
          schoolName: schoolDoc?.school_name || schoolDoc?.name || "",
          student: {
            id: student._id,
            name: `${student.firstName || ""} ${student.lastName || ""}`.trim(),
            admissionNo: student.admissionNo,
            className: student.class?.class_text || "",
            section: student.section || "",
            photo: student.studentPhoto || student.photo || "",
            status: student.status || "Active",
          },
          summary: {
            events: events.length,
            entries: entries.length,
            verifiedRecords: entries.length,
            areasCovered,
            totalAreas: pillars.length,
            evidenceLinks,
            sportsProfiles: sports.length,
          },
          events: events.map((e) => e.data),
          entries: entries.map((en) => ({ _id: en._id, status: en.status, createdAt: en.createdAt, ...(en.data || {}) })),
          sports: sports.map((s) => s.data),
          verifications,
        },
      });
    } catch (error) { res.status(500).json({ success: false, message: "Unable to load school CV", error: error.message }); }
  },

  // Dedicated review workflow (grs verification: approve / send back / reject)
  review: async (req, res) => {
    try {
      const actions = { approve: "Verified", "send-back": "Sent Back", reject: "Rejected" };
      const action = String(req.body?.action || "").toLowerCase();
      const status = actions[action];
      if (!status) return res.status(400).json({ success: false, message: "Invalid action — use approve, send-back or reject" });
      const record = await StudentProfile.findOne({ _id: req.params.id, school: schoolId(req), resource: req.params.resource });
      if (!record) return res.status(404).json({ success: false, message: "Record not found" });
      const remark = String(req.body?.remark || "").trim();
      record.status = status;
      record.data = { ...(record.data || {}), reviewRemark: remark, reviewedAt: new Date().toISOString(), reviewedBy: req.user.name || req.user.email || String(req.user.id || "") };
      await record.save();
      res.json({ success: true, data: record, message: `Entry ${status.toLowerCase()}` });
    } catch (error) { res.status(500).json({ success: false, message: "Unable to review entry", error: error.message }); }
  },

  // Student/parent self-service: own entries + pillars + open events
  myEntries: async (req, res) => {
    try {
      const ctx = await resolveOwnStudentContext(req);
      const { school, userId, studentIds, studentInfo } = ctx;
      const ownOr = [];
      if (studentIds.length > 0) ownOr.push({ student: { $in: studentIds } });
      if (userId && mongoose.Types.ObjectId.isValid(userId)) {
        ownOr.push({ createdBy: new mongoose.Types.ObjectId(userId) });
      }

      const [entryDocs, pillarDocs, eventDocs] = await Promise.all([
        ownOr.length
          ? StudentProfile.find({ school, resource: "entry", $or: ownOr }).sort({ createdAt: -1 }).limit(200).lean()
          : Promise.resolve([]),
        StudentProfile.find({ school, resource: "pillar", status: { $ne: "Inactive" } }).sort({ createdAt: 1 }).lean(),
        StudentProfile.find({ school, resource: "event-master", status: { $nin: ["Inactive", "Rejected"] } }).sort({ createdAt: -1 }).lean(),
      ]);

      const entries = entryDocs.map(normalizeProfileRecord);
      const pillars = pillarDocs.map(normalizePillar).filter((p) => p.name);
      const allOpenEvents = eventDocs.map(normalizeOpenEvent).filter((e) => e.eventName);
      const classLower = String(studentInfo.className || "").trim().toLowerCase();
      const openEvents = allOpenEvents.filter(
        (ev) => ev.grades.length === 0 || !classLower || ev.grades.some((g) => g.toLowerCase() === classLower)
      );

      const titles = [...new Set([
        ...entries.map((r) => r.data?.eventName || r.data?.title),
        ...openEvents.map((e) => e.eventName),
      ].filter(Boolean))];

      const summary = {
        total: entries.length,
        submitted: entries.filter((r) => ["Submitted", "Pending"].includes(r.status)).length,
        verified: entries.filter((r) => ["Verified", "Approved"].includes(r.status)).length,
        draft: entries.filter((r) => r.status === "Draft").length,
        sentBack: entries.filter((r) => r.status === "Sent Back").length,
      };

      res.json({
        success: true,
        data: entries,
        meta: {
          student: studentInfo,
          pillars,
          openEvents,
          titles,
          statuses: ["Draft", "Submitted", "Verified", "Sent Back", "Rejected"],
          summary,
        },
      });
    } catch (error) { res.status(500).json({ success: false, message: "Unable to load your entries", error: error.message }); }
  },

  createMyEntry: async (req, res) => {
    try {
      const ctx = await resolveOwnStudentContext(req);
      const { school, studentInfo } = ctx;
      const body = req.body || {};
      const eventId = body.eventId && mongoose.Types.ObjectId.isValid(body.eventId) ? body.eventId : null;

      let eventMeta = {};
      if (eventId) {
        const evDoc = await StudentProfile.findOne({ _id: eventId, school, resource: "event-master" }).lean();
        if (evDoc) {
          const evData = unwrapProfileData(evDoc.data || {});
          eventMeta = {
            eventId: String(evDoc._id),
            eventName: String(evData.eventName || evData.title || "").trim(),
            pillar: String(evData.pillar || evData.pillarName || "").trim(),
            eventType: String(evData.eventType || evData.type || "").trim(),
            month: String(evData.month || "").trim(),
          };
        }
      }

      const eventName = String(eventMeta.eventName || body.eventName || body.title || "").trim();
      const title = String(body.title || eventName).trim();
      if (!title) {
        return res.status(400).json({ success: false, message: "Please select an event or enter an activity title." });
      }

      const status = body.status === "Draft" ? "Draft" : "Submitted";
      const record = await StudentProfile.create({
        school,
        resource: "entry",
        student: studentInfo.id,
        createdBy: req.user.id,
        status,
        data: {
          ...eventMeta,
          eventName,
          title,
          pillar: String(eventMeta.pillar || body.pillar || "General").trim(),
          achievement: String(body.achievement || "").trim(),
          date: body.date || new Date().toISOString().slice(0, 10),
          description: String(body.description || "").trim(),
          evidenceUrl: String(body.evidenceUrl || "").trim(),
          studentName: studentInfo.name,
          admissionNo: studentInfo.admissionNo,
          className: studentInfo.className,
          section: studentInfo.section,
        },
      });

      res.status(201).json({
        success: true,
        data: normalizeProfileRecord(record.toObject ? record.toObject() : record),
        message: status === "Draft" ? "Saved as draft" : "Entry submitted for verification",
      });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to save your entry", error: error.message });
    }
  },

  updateMyEntry: async (req, res) => {
    try {
      const ctx = await resolveOwnStudentContext(req);
      const { school, userId, studentIds } = ctx;
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid entry id." });
      }
      const ownOr = [];
      if (studentIds.length > 0) ownOr.push({ student: { $in: studentIds } });
      if (userId && mongoose.Types.ObjectId.isValid(userId)) {
        ownOr.push({ createdBy: new mongoose.Types.ObjectId(userId) });
      }
      const record = await StudentProfile.findOne({ _id: req.params.id, school, resource: "entry", $or: ownOr });
      if (!record) return res.status(404).json({ success: false, message: "Entry not found." });
      if (["Verified", "Approved"].includes(record.status)) {
        return res.status(400).json({ success: false, message: "Verified entries cannot be edited." });
      }

      const body = req.body || {};
      const nextData = { ...(unwrapProfileData(record.data || {})) };
      if (body.title !== undefined) nextData.title = String(body.title).trim();
      if (body.eventName !== undefined) nextData.eventName = String(body.eventName).trim();
      if (body.pillar !== undefined) nextData.pillar = String(body.pillar).trim();
      if (body.achievement !== undefined) nextData.achievement = String(body.achievement).trim();
      if (body.date !== undefined) nextData.date = body.date;
      if (body.description !== undefined) nextData.description = String(body.description).trim();
      if (body.evidenceUrl !== undefined) nextData.evidenceUrl = String(body.evidenceUrl).trim();

      if (!nextData.title && !nextData.eventName) {
        return res.status(400).json({ success: false, message: "Activity title is required." });
      }

      record.data = nextData;
      record.status = body.status === "Draft" ? "Draft" : "Submitted";
      await record.save();
      res.json({
        success: true,
        data: normalizeProfileRecord(record.toObject ? record.toObject() : record),
        message: "Entry updated",
      });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to update entry", error: error.message });
    }
  },

  deleteMyEntry: async (req, res) => {
    try {
      const ctx = await resolveOwnStudentContext(req);
      const { school, userId, studentIds } = ctx;
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid entry id." });
      }
      const ownOr = [];
      if (studentIds.length > 0) ownOr.push({ student: { $in: studentIds } });
      if (userId && mongoose.Types.ObjectId.isValid(userId)) {
        ownOr.push({ createdBy: new mongoose.Types.ObjectId(userId) });
      }
      const record = await StudentProfile.findOne({ _id: req.params.id, school, resource: "entry", $or: ownOr });
      if (!record) return res.status(404).json({ success: false, message: "Entry not found." });
      if (["Verified", "Approved"].includes(record.status)) {
        return res.status(400).json({ success: false, message: "Verified entries cannot be deleted." });
      }
      await record.deleteOne();
      res.json({ success: true, data: record._id, message: "Entry deleted" });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to delete entry", error: error.message });
    }
  },

  myAnnualProfile: async (req, res) => {
    try {
      const ctx = await resolveOwnStudentContext(req);
      const { school, userId, studentIds, studentInfo } = ctx;
      const ownOr = [];
      if (studentIds.length > 0) ownOr.push({ student: { $in: studentIds } });
      if (userId && mongoose.Types.ObjectId.isValid(userId)) {
        ownOr.push({ createdBy: new mongoose.Types.ObjectId(userId) });
      }
      const yearStart = new Date(new Date().getFullYear(), 0, 1);

      const [schoolDoc, pillarDocs, entryDocs, sportsDocs, examMarks, attendanceRows] = await Promise.all([
        school ? School.findById(school).select("school_name name address").lean().catch(() => null) : null,
        StudentProfile.find({ school, resource: "pillar", status: { $ne: "Inactive" } }).sort({ createdAt: 1 }).lean().catch(() => []),
        ownOr.length
          ? StudentProfile.find({ school, resource: "entry", $or: ownOr }).sort({ createdAt: -1 }).limit(300).lean().catch(() => [])
          : Promise.resolve([]),
        ownOr.length
          ? StudentProfile.find({ school, resource: "sports-profile", $or: ownOr }).lean().catch(() => [])
          : Promise.resolve([]),
        studentIds.length
          ? ExamMarks.find({ school, studentId: { $in: studentIds } })
              .select("subject percentage grade obtainedMarks maxMarks session createdAt")
              .lean()
              .catch(() => [])
          : Promise.resolve([]),
        studentIds.length
          ? Attendance.find({
              school,
              date: { $gte: yearStart },
              $or: [{ student: { $in: studentIds } }, { studentAdmission: { $in: studentIds } }],
            })
              .select("status")
              .lean()
              .catch(() => [])
          : Promise.resolve([]),
      ]);

      const entries = entryDocs.map(normalizeProfileRecord);
      const pillars = pillarDocs.map(normalizePillar).filter((p) => p.name);

      // Build Pillar-wise Progress combining active school pillars + entry pillars
      const pillarMap = new Map();
      pillars.forEach((p) => {
        pillarMap.set(p.name.toLowerCase(), {
          pillar: p.name,
          description: p.description,
          total: 0,
          verified: 0,
          submitted: 0,
          draft: 0,
        });
      });
      entries.forEach((en) => {
        const name = String(en.data?.pillar || en.data?.pillarName || "General").trim() || "General";
        const key = name.toLowerCase();
        if (!pillarMap.has(key)) {
          pillarMap.set(key, { pillar: name, description: "", total: 0, verified: 0, submitted: 0, draft: 0 });
        }
        const bucket = pillarMap.get(key);
        bucket.total += 1;
        if (["Verified", "Approved"].includes(en.status)) bucket.verified += 1;
        else if (["Submitted", "Pending"].includes(en.status)) bucket.submitted += 1;
        else if (en.status === "Draft") bucket.draft += 1;
      });
      const pillarProgress = Array.from(pillarMap.values()).map((p) => ({
        ...p,
        progress: p.total > 0 ? Math.round((p.verified / p.total) * 100) : 0,
      }));

      // Attendance & Exam averages
      const attTotal = attendanceRows.filter((r) => r.status && r.status !== "Holiday").length;
      const attPresent = attendanceRows.filter((r) => r.status === "Present" || r.status === "Late").length;
      const attHalf = attendanceRows.filter((r) => r.status === "Half Day").length;
      const attendancePct = attTotal > 0 ? Number((((attPresent + attHalf * 0.5) / attTotal) * 100).toFixed(1)) : 0;

      const validPercentages = examMarks
        .map((m) => {
          if (typeof m.percentage === "number" && m.percentage > 0) return m.percentage;
          if (Number(m.maxMarks) > 0) return (Number(m.obtainedMarks || 0) / Number(m.maxMarks)) * 100;
          return null;
        })
        .filter((v) => v !== null);
      const examAvgPct = validPercentages.length > 0
        ? Number((validPercentages.reduce((a, b) => a + b, 0) / validPercentages.length).toFixed(1))
        : 0;

      const verifiedEntries = entries.filter((r) => ["Verified", "Approved"].includes(r.status)).length;
      const submittedEntries = entries.filter((r) => ["Submitted", "Pending"].includes(r.status)).length;
      const reflectionsCount = entries.filter((r) => String(r.data?.description || "").trim().length >= 15).length;
      const pillarsCovered = pillarProgress.filter((p) => p.total > 0).length;
      const strongestPillar = [...pillarProgress].filter((p) => p.total > 0).sort((a, b) => b.verified - a.verified || b.total - a.total)[0];

      const mentorRemarks = entries
        .filter((en) => String(en.data?.reviewRemark || "").trim())
        .slice(0, 5)
        .map((en) => ({
          _id: String(en._id),
          eventName: en.data?.eventName || en.data?.title || "Activity",
          remark: String(en.data.reviewRemark).trim(),
          reviewedBy: en.data?.reviewedBy || "Mentor",
          reviewedAt: en.data?.reviewedAt || en.updatedAt || en.createdAt,
          status: en.status,
        }));

      const mentorSummary = {
        academicGrowth:
          examMarks.length > 0
            ? `Recorded ${examMarks.length} exam assessment(s) with an average of ${examAvgPct}%. ${strongestPillar ? `Strongest portfolio area is ${strongestPillar.pillar} (${strongestPillar.total} entries).` : "Keep adding academic and project entries to build your profile."}`
            : entries.length > 0
              ? `Shows active participation with ${entries.length} recorded portfolio entr${entries.length === 1 ? "y" : "ies"}. ${strongestPillar ? `Strongest evidence is in ${strongestPillar.pillar}.` : ""}`
              : "No academic or activity entries recorded yet. Add your first achievement in My Entries to start tracking growth.",
        leadershipResponsibility:
          verifiedEntries > 0 || sportsDocs.length > 0
            ? `${verifiedEntries} verified portfolio entr${verifiedEntries === 1 ? "y" : "ies"} across ${pillarsCovered} pillar${pillarsCovered === 1 ? "" : "s"}${sportsDocs.length > 0 ? ` and ${sportsDocs.length} sports record${sportsDocs.length === 1 ? "" : "s"}` : ""}. Keep taking visible roles in events and group initiatives.`
            : "Participate in clubs, assemblies, volunteering, or sports events and submit them for mentor verification.",
        reflection:
          reflectionsCount > 0
            ? `${reflectionsCount} of ${entries.length} entries include personal reflections. Continue adding meaningful takeaways and impact details to strengthen your Annual Profile.`
            : "Add brief reflections on what you learned and contributed when submitting entries in My Entries.",
      };

      // Year-by-Year Progression derived dynamically from entries + current grade
      const gradeMap = new Map();
      entries.forEach((en) => {
        const gLabel = String(en.data?.className || studentInfo.className || "Current Year").trim() || "Current Year";
        if (!gradeMap.has(gLabel)) {
          gradeMap.set(gLabel, { grade: gLabel, total: 0, verified: 0, pillars: new Set(), highlights: [] });
        }
        const g = gradeMap.get(gLabel);
        g.total += 1;
        if (["Verified", "Approved"].includes(en.status)) g.verified += 1;
        if (en.data?.pillar) g.pillars.add(en.data.pillar);
        const title = en.data?.eventName || en.data?.title;
        if (title && g.highlights.length < 3) g.highlights.push(title);
      });

      const currentGradeLabel = String(studentInfo.className || "Current Grade").trim() || "Current Grade";
      if (!gradeMap.has(currentGradeLabel)) {
        gradeMap.set(currentGradeLabel, {
          grade: currentGradeLabel,
          total: 0,
          verified: 0,
          pillars: new Set(),
          highlights: [],
        });
      }

      const progression = Array.from(gradeMap.values()).map((g) => {
        const isCurrent = g.grade.toLowerCase() === currentGradeLabel.toLowerCase();
        const pillarList = Array.from(g.pillars);
        return {
          grade: g.grade,
          isCurrent,
          total: g.total,
          verified: g.verified,
          title: isCurrent
            ? "Build skill depth and visible contribution"
            : "Recorded participation and milestone growth",
          description:
            g.total > 0
              ? `${g.verified} of ${g.total} entries verified${pillarList.length ? ` across ${pillarList.join(", ")}` : ""}${g.highlights.length ? ` · Highlights: ${g.highlights.join(", ")}` : ""}.`
              : "Current year entries will consolidate here after mentor verification.",
        };
      });

      return res.json({
        success: true,
        data: {
          school: schoolDoc || { school_name: "School" },
          student: studentInfo,
          summary: {
            totalEntries: entries.length,
            verifiedEntries,
            submittedEntries,
            pillarsCovered,
            totalPillars: pillarProgress.length,
            completionPct: entries.length > 0 ? Math.round((verifiedEntries / entries.length) * 100) : 0,
            sportsCount: sportsDocs.length,
            attendancePct,
            examAvgPct,
          },
          pillarProgress,
          mentorSummary,
          mentorRemarks,
          progression,
          recentEntries: entries.slice(0, 6).map((en) => ({
            _id: String(en._id),
            title: en.data?.eventName || en.data?.title || "Activity",
            pillar: en.data?.pillar || en.data?.pillarName || "General",
            date: en.data?.date || en.createdAt,
            status: en.status || "Submitted",
          })),
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load annual profile", error: error.message });
    }
  },

  myCV: async (req, res) => {
    try {
      const ctx = await resolveOwnStudentContext(req);
      const { school, userId, studentIds, studentInfo } = ctx;
      const ownOr = [];
      if (studentIds.length > 0) ownOr.push({ student: { $in: studentIds } });
      if (userId && mongoose.Types.ObjectId.isValid(userId)) {
        ownOr.push({ createdBy: new mongoose.Types.ObjectId(userId) });
      }

      const [schoolDoc, pillarDocs, verifiedDocs, sportsDocs, allEntryCount] = await Promise.all([
        school ? School.findById(school).select("school_name name address").lean().catch(() => null) : null,
        StudentProfile.find({ school, resource: "pillar", status: { $ne: "Inactive" } }).sort({ createdAt: 1 }).lean().catch(() => []),
        ownOr.length
          ? StudentProfile.find({
              school,
              resource: "entry",
              status: { $in: ["Verified", "Approved"] },
              $or: ownOr,
            })
              .sort({ createdAt: -1 })
              .limit(250)
              .lean()
              .catch(() => [])
          : Promise.resolve([]),
        ownOr.length
          ? StudentProfile.find({ school, resource: "sports-profile", $or: ownOr }).sort({ createdAt: -1 }).lean().catch(() => [])
          : Promise.resolve([]),
        ownOr.length
          ? StudentProfile.countDocuments({ school, resource: "entry", $or: ownOr }).catch(() => 0)
          : Promise.resolve(0),
      ]);

      const pillars = pillarDocs.map(normalizePillar).filter((p) => p.name);
      const entries = verifiedDocs.map((doc) => {
        const d = unwrapProfileData(doc.data || {});
        return {
          _id: String(doc._id),
          status: doc.status,
          createdAt: doc.createdAt,
          title: String(d.eventName || d.title || "Achievement").trim(),
          eventName: String(d.eventName || d.title || "").trim(),
          pillar: String(d.pillar || d.pillarName || "General").trim() || "General",
          eventType: String(d.eventType || d.type || "").trim(),
          level: String(d.level || "").trim(),
          achievement: String(d.achievement || "").trim(),
          date: d.date || doc.createdAt,
          description: String(d.description || "").trim(),
          evidenceUrl: String(d.evidenceUrl || d.certificateUrl || "").trim(),
          className: String(d.className || studentInfo.className || "").trim(),
          reviewedBy: String(d.reviewedBy || "").trim(),
          reviewedAt: d.reviewedAt || null,
        };
      });

      const sports = sportsDocs.map((doc) => {
        const d = unwrapProfileData(doc.data || {});
        return { _id: String(doc._id), status: doc.status, ...d };
      });

      const coveredSet = new Set(entries.map((e) => e.pillar.toLowerCase()).filter(Boolean));
      const allAreaNames = new Set(pillars.map((p) => p.name.toLowerCase()));
      coveredSet.forEach((n) => allAreaNames.add(n));
      const areasCovered = coveredSet.size;
      const totalAreas = pillars.length > 0 ? pillars.length : allAreaNames.size;
      const evidenceLinks = entries.filter((e) => Boolean(e.evidenceUrl)).length;

      // Build grade-wise timeline (G6–G12 or student's current grade onwards)
      const parseGradeNum = (val) => {
        if (typeof val === "number" && val >= 1 && val <= 12) return val;
        const m = String(val || "").match(/\d+/);
        if (!m) return null;
        const n = parseInt(m[0], 10);
        return n >= 1 && n <= 12 ? n : null;
      };

      const currentGradeNum = parseGradeNum(studentInfo.classNum ?? studentInfo.className) || 6;
      const entryGradeNums = entries.map((e) => parseGradeNum(e.className)).filter(Boolean);
      const startGrade = Math.min(currentGradeNum, entryGradeNums.length ? Math.min(...entryGradeNums) : currentGradeNum);
      const endGrade = Math.max(12, currentGradeNum, entryGradeNums.length ? Math.max(...entryGradeNums) : 12);

      const addedByGrade = new Map();
      entries.forEach((e) => {
        const gn = parseGradeNum(e.className) || currentGradeNum;
        addedByGrade.set(gn, (addedByGrade.get(gn) || 0) + 1);
      });

      const gradeTimeline = [];
      let carried = 0;
      for (let g = startGrade; g <= endGrade; g += 1) {
        const added = g <= currentGradeNum ? (addedByGrade.get(g) || 0) : 0;
        const totalAtYear = g <= currentGradeNum ? carried + added : 0;
        gradeTimeline.push({
          gradeNum: g,
          label: `G${g}`,
          fullLabel: `Grade ${g}`,
          asOnDate: g === currentGradeNum
            ? new Date().toISOString()
            : new Date(new Date().getFullYear() - (currentGradeNum - g), 4, 31).toISOString(),
          isCurrent: g === currentGradeNum,
          isFuture: g > currentGradeNum,
          carried: g <= currentGradeNum ? carried : 0,
          added,
          total: totalAtYear,
        });
        if (g <= currentGradeNum) carried += added;
      }

      // Past grades list for "CV AS ON" pills
      const pastGrades = gradeTimeline
        .filter((g) => g.gradeNum < currentGradeNum)
        .sort((a, b) => b.gradeNum - a.gradeNum);

      // Pillar breakdown for CV sections & Impact Index
      const pillarSummary = pillars.map((p) => {
        const matched = entries.filter((e) => e.pillar.toLowerCase() === p.name.toLowerCase());
        return {
          name: p.name,
          description: p.description,
          count: matched.length,
          evidenceCount: matched.filter((e) => Boolean(e.evidenceUrl)).length,
        };
      });

      return res.json({
        success: true,
        data: {
          schoolName: schoolDoc?.school_name || schoolDoc?.name || "School",
          schoolAddress: schoolDoc?.address || "",
          generatedAt: new Date().toISOString(),
          student: {
            ...studentInfo,
            status: studentInfo.status === "Inactive" ? "Inactive profile" : "Active profile",
            gradeNum: currentGradeNum,
            joinedGradeNum: startGrade,
          },
          summary: {
            verifiedRecords: entries.length,
            totalEntries: allEntryCount,
            areasCovered,
            totalAreas,
            evidenceLinks,
            sportsProfiles: sports.length,
            impactScore: Math.min(
              100,
              entries.length * 12 + areasCovered * 8 + evidenceLinks * 5 + sports.length * 6
            ),
          },
          entries,
          sports,
          pillars: pillarSummary,
          gradeTimeline,
          pastGrades,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load your CV", error: error.message });
    }
  },

  mySportsReport: async (req, res) => {
    try {
      const ctx = await resolveOwnStudentContext(req);
      const { school, userId, studentIds, studentInfo } = ctx;
      const ownOr = [];
      if (studentIds.length > 0) {
        ownOr.push({ student: { $in: studentIds } });
        ownOr.push({ "data.studentId": { $in: studentIds.map(String) } });
      }
      if (userId && mongoose.Types.ObjectId.isValid(userId)) {
        ownOr.push({ createdBy: new mongoose.Types.ObjectId(userId) });
      }

      const [schoolDoc, setupDocs, profileDocs] = await Promise.all([
        school ? School.findById(school).select("school_name name address").lean().catch(() => null) : null,
        StudentProfile.find({ school, resource: "sports-setup", status: { $ne: "Inactive" } }).sort({ createdAt: 1 }).lean().catch(() => []),
        ownOr.length
          ? StudentProfile.find({ school, resource: "sports-profile", $or: ownOr }).sort({ updatedAt: -1 }).lean().catch(() => [])
          : Promise.resolve([]),
      ]);

      const setupItems = setupDocs.map((doc) => unwrapProfileData(doc.data || {}));

      const dbTerms = [...new Set(
        setupItems
          .filter((d) => d.category === "term")
          .map((d) => String(d.name || d.title || "").trim())
          .filter(Boolean)
      )];
      const terms = dbTerms.length > 0 ? dbTerms : ["Term 1", "Term 2", "Term 3"];

      const defaultFitness = [
        { name: "Height", unit: "Cms", game: "Global", label: "Height (Cms)" },
        { name: "Weight", unit: "Kg", game: "Global", label: "Weight (Kg)" },
        { name: "Flexibility", unit: "Sit and reach test", game: "Global", label: "Flexibility (Sit and reach test)" },
        { name: "Sit-ups", unit: "Abs", game: "Global", label: "Sit-ups (Abs)" },
        { name: "Pushups 30sec", unit: "", game: "Global", label: "Pushups 30sec" },
        { name: "V. Jump", unit: "Inch", game: "Global", label: "V. Jump (Inch)" },
        { name: "Speed 20m", unit: "", game: "Global", label: "Speed 20m" },
        { name: "Agility 10x6m", unit: "", game: "Global", label: "Agility 10x6m" },
      ];

      const dbFitness = setupItems
        .filter((d) => d.category === "fitness")
        .map((d) => {
          const name = String(d.name || d.title || "").trim();
          const unit = String(d.unit || "").trim();
          const label = unit ? `${name} (${unit})` : name;
          return { name, unit, game: String(d.game || "Global").trim() || "Global", label };
        })
        .filter((f) => f.name);
      const fitnessParameters = dbFitness.length > 0 ? dbFitness : defaultFitness;

      const techniques = setupItems
        .filter((d) => d.category === "technique")
        .map((d) => ({
          name: String(d.name || d.title || "").trim(),
          game: String(d.game || "").trim(),
        }))
        .filter((t) => t.name);

      const activities = setupItems
        .filter((d) => d.category === "activity")
        .map((d) => ({
          name: String(d.name || d.title || "").trim(),
          game: String(d.game || "").trim(),
        }))
        .filter((a) => a.name);

      const attitudes = setupItems
        .filter((d) => d.category === "attitude")
        .map((d) => ({
          name: String(d.name || d.title || "").trim(),
        }))
        .filter((a) => a.name);

      const reportDescDoc = setupItems.find((d) => d.category === "report-desc") || {};
      const reportDesc = {
        fitness: String(reportDescDoc.fitness || "").trim(),
        technical: String(reportDescDoc.technical || "").trim(),
        attitude: String(reportDescDoc.attitude || "").trim(),
        special: String(reportDescDoc.special || "").trim(),
      };

      // Merge student's sports-profile records (latest record takes precedence)
      const gameSet = new Set();
      let primaryGame = "";
      let scores = "";
      let coachRemark = "";
      let assessedAt = null;
      const fitnessResults = {};
      const technicalResults = {};
      const activityResults = {};
      const attitudeResults = {};

      // Iterate oldest -> newest so latest overrides scalar/cell values while preserving merged games
      const orderedProfiles = [...profileDocs].reverse();
      orderedProfiles.forEach((doc) => {
        const d = unwrapProfileData(doc.data || {});
        if (Array.isArray(d.games)) {
          d.games.forEach((g) => {
            const clean = String(g || "").trim();
            if (clean) gameSet.add(clean);
          });
        }
        [d.primaryGame, d.game, d.sport].forEach((g) => {
          const clean = String(g || "").trim();
          if (clean) gameSet.add(clean);
        });
        if (d.primaryGame) primaryGame = String(d.primaryGame).trim();
        if (d.scores !== undefined && String(d.scores).trim() !== "") scores = String(d.scores).trim();
        if (d.coachRemark !== undefined && String(d.coachRemark).trim() !== "") coachRemark = String(d.coachRemark).trim();
        if (d.assessedAt) assessedAt = d.assessedAt;
        else if (doc.updatedAt) assessedAt = doc.updatedAt;

        const mergeResultMap = (target, source) => {
          if (!source || typeof source !== "object" || Array.isArray(source)) return;
          Object.entries(source).forEach(([k, val]) => {
            if (val && typeof val === "object" && !Array.isArray(val)) {
              target[k] = { ...(target[k] || {}), ...val };
            } else if (val !== undefined && val !== null && String(val).trim() !== "") {
              target[k] = val;
            }
          });
        };

        mergeResultMap(fitnessResults, d.fitnessResults || d.fitness);
        mergeResultMap(technicalResults, d.technicalResults || d.technical);
        mergeResultMap(activityResults, d.activityResults || d.specialActivities);
        mergeResultMap(attitudeResults, d.attitudeResults || d.attitude);
      });

      const games = Array.from(gameSet);
      if (!primaryGame && games.length > 0) primaryGame = games[0];

      // Count filled fitness entries
      let fitnessFilledCount = 0;
      fitnessParameters.forEach((param) => {
        const rowObj = fitnessResults[param.label] || fitnessResults[param.name];
        if (rowObj && typeof rowObj === "object") {
          terms.forEach((term) => {
            if (rowObj[term] !== undefined && rowObj[term] !== null && String(rowObj[term]).trim() !== "") {
              fitnessFilledCount += 1;
            }
          });
        } else if (rowObj !== undefined && rowObj !== null && String(rowObj).trim() !== "") {
          fitnessFilledCount += 1;
        }
      });

      return res.json({
        success: true,
        data: {
          school: {
            name: schoolDoc?.school_name || schoolDoc?.name || "School",
            address: schoolDoc?.address || "",
          },
          student: studentInfo,
          terms,
          fitnessParameters,
          techniques,
          activities,
          attitudes,
          reportDesc,
          profile: {
            games,
            primaryGame,
            scores,
            coachRemark,
            assessedAt,
            fitnessResults,
            technicalResults,
            activityResults,
            attitudeResults,
          },
          summary: {
            gamesCount: games.length,
            primaryGame,
            termsCount: terms.length,
            fitnessParamsCount: fitnessParameters.length,
            fitnessFilledCount,
            hasAssessment: Boolean(scores || coachRemark || fitnessFilledCount > 0),
          },
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load sports report card", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const record = await StudentProfile.findOneAndDelete({ _id: req.params.id, school: schoolId(req), resource: req.params.resource });
      if (!record) return res.status(404).json({ success: false, message: "Student profile record not found" });
      res.json({ success: true, data: record._id });
    } catch (error) { res.status(500).json({ success: false, message: "Unable to remove student profile record", error: error.message }); }
  },

  dashboard: async (req, res) => {
    try {
      const sid = schoolId(req);
      const now = new Date();
      const windowStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      const overdueCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const yearStart = new Date(now.getFullYear(), 0, 1);

      const [students, pillars, entries, tcsCount] = await Promise.all([
        StudentAdmission.find({ school: sid, status: { $ne: "Inactive" } })
          .populate("class", "class_text class_num")
          .select("firstName middleName lastName admissionNo rollNumber class section createdAt previousSchool")
          .lean(),
        StudentProfile.find({ school: sid, resource: "pillar", status: { $ne: "Inactive" } }).lean(),
        StudentProfile.find({ school: sid, resource: { $in: ["entry", "verification"] } }).lean(),
        LeavingCertificate.countDocuments({ school: sid, createdAt: { $gte: yearStart } }),
      ]);

      const extractGradeNum = (clsText = "", clsNum = null) => {
        if (typeof clsNum === "number" && clsNum >= 6 && clsNum <= 12) return clsNum;
        const m = String(clsText || "").match(/\d+/);
        if (!m) return null;
        const n = parseInt(m[0], 10);
        return n >= 6 && n <= 12 ? n : null;
      };

      const gradeStudents = students;
      const totalStudents = gradeStudents.length;

      const entriesByStudent = {};
      entries.forEach((e) => {
        const directStudentId = String(e.student || "");
        const dataStudentId = String(e.data?.studentId || e.data?.student || "");
        const admissionNo = String(e.data?.admissionNo || "");
        const matchingStudent = gradeStudents.find((student) =>
          (directStudentId && String(student._id) === directStudentId)
          || (dataStudentId && String(student._id) === dataStudentId)
          || (admissionNo && student.admissionNo === admissionNo)
        );
        if (!matchingStudent) return;
        const stuId = String(matchingStudent._id);
        if (e.resource === "entry") {
          if (!entriesByStudent[stuId]) entriesByStudent[stuId] = [];
          entriesByStudent[stuId].push(e);
        }
      });

      const updatedSet = new Set();
      const evidenceThisYearSet = new Set();
      const verifiedPillarsByStudent = {};
      const pillarNameById = {};
      pillars.forEach((pillar) => {
        const name = pillar.data?.name || pillar.data?.title || "";
        if (name) pillarNameById[String(pillar._id)] = name;
      });

      entries.forEach((e) => {
        const directStudentId = String(e.student || "");
        const dataStudentId = String(e.data?.studentId || e.data?.student || "");
        const admissionNo = String(e.data?.admissionNo || "");
        const matchingStudent = gradeStudents.find((student) =>
          (directStudentId && String(student._id) === directStudentId)
          || (dataStudentId && String(student._id) === dataStudentId)
          || (admissionNo && student.admissionNo === admissionNo)
        );
        if (!matchingStudent) return;
        const stuId = String(matchingStudent._id);
        const created = new Date(e.createdAt);
        if (e.resource === "entry") {
          if (created >= windowStart) updatedSet.add(stuId);
          if (created >= yearStart) evidenceThisYearSet.add(stuId);
        }
        if (e.status === "Approved" || e.status === "Verified") {
          const rawPillarName = e.data?.pillar || e.data?.pillarName || e.data?.pillarId || "General";
          const pName = pillarNameById[String(rawPillarName)] || String(rawPillarName);
          if (!verifiedPillarsByStudent[stuId]) verifiedPillarsByStudent[stuId] = new Set();
          verifiedPillarsByStudent[stuId].add(String(pName));
        }
      });

      const waitingStatuses = new Set(["Pending", "Submitted", "Active"]);
      const pendingEntries = entries.filter((e) => e.resource === "entry" && waitingStatuses.has(e.status));
      const overdueQueue = pendingEntries.filter((e) => new Date(e.createdAt) < overdueCutoff).length;

      const updatedCount = gradeStudents.filter((s) => updatedSet.has(String(s._id))).length;
      const noEvidenceCount = gradeStudents.filter((s) => !evidenceThisYearSet.has(String(s._id))).length;
      const noEvidencePct = totalStudents > 0 ? Math.round((noEvidenceCount / totalStudents) * 100) : 0;

      // Grade 12 ready (Strong or Distinctive: >= 3 verified pillars)
      const grade12Students = gradeStudents.filter((s) => extractGradeNum(s.class?.class_text, s.class?.class_num) === 12);
      const grade12Ready = grade12Students.filter((s) => (verifiedPillarsByStudent[String(s._id)]?.size || 0) >= 3).length;

      // Profile strength by grade (Grade 6..12)
      const grades = [6, 7, 8, 9, 10, 11, 12];
      const strengthByGrade = grades.map((g) => {
        const list = gradeStudents.filter((s) => extractGradeNum(s.class?.class_text, s.class?.class_num) === g);
        const counts = { beginning: 0, growing: 0, strong: 0, distinctive: 0 };
        list.forEach((s) => {
          const pCount = verifiedPillarsByStudent[String(s._id)]?.size || 0;
          if (pCount >= 4) counts.distinctive += 1;
          else if (pCount === 3) counts.strong += 1;
          else if (pCount === 2) counts.growing += 1;
          else if (pCount === 1) counts.beginning += 1;
        });
        return { grade: `Grade ${g}`, total: list.length, ...counts };
      });

      // Pillar participation
      const pillarNames = pillars.map((p) => p.data?.name || p.data?.title || "").filter(Boolean);
      const verifiedEntriesCount = entries.filter((e) => e.resource === "entry" && (e.status === "Approved" || e.status === "Verified")).length;
      const pillarParticipation = pillarNames.map((pName) => {
        const matchedCount = gradeStudents.filter((s) => verifiedPillarsByStudent[String(s._id)]?.has(pName)).length;
        return {
          pillar: pName,
          count: matchedCount,
          pct: totalStudents > 0 ? Math.round((matchedCount / totalStudents) * 100) : 0,
        };
      });

      // Not updated this window
      const notUpdatedList = sortByRollAsc(
        gradeStudents.filter((s) => !updatedSet.has(String(s._id)))
      )
        .slice(0, 50)
        .map((s) => {
          const stuEntries = entriesByStudent[String(s._id)] || [];
          const latest = stuEntries.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
          return {
            id: String(s._id),
            name: [s.firstName, s.middleName, s.lastName].filter(Boolean).join(" ") || s.admissionNo || "Student",
            rollNumber: s.rollNumber || "",
            className: `${s.class?.class_text || "-"}${s.section ? ` - ${s.section}` : ""}`,
            lastUpdate: latest ? latest.createdAt : null,
          };
        });

      // New joiners this year
      const newJoinersList = gradeStudents.filter((s) => new Date(s.createdAt) >= yearStart);
      const addedHighlights = newJoinersList.filter((s) => Boolean(s.previousSchool)).length;
      const byGrade = {};
      [7, 8, 9, 10, 11, 12].forEach((g) => {
        byGrade[`G${g}`] = newJoinersList.filter((s) => extractGradeNum(s.class?.class_text, s.class?.class_num) === g).length;
      });

      res.json({
        success: true,
        data: {
          totalStudents,
          updatedThisWindow: updatedCount,
          waitingForVerification: pendingEntries.length,
          overdueQueue,
          noEvidenceThisYear: noEvidenceCount,
          noEvidencePct,
          grade12Ready,
          grade12Total: grade12Students.length,
          verifiedEntriesCount,
          pillarParticipation,
          strengthByGrade,
          notUpdatedList,
          newJoiners: {
            total: newJoinersList.length,
            addedHighlights,
            notAddedYet: Math.max(0, newJoinersList.length - addedHighlights),
            byGrade,
          },
          tcsReceived: tcsCount,
        },
      });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to load student profile dashboard", error: error.message });
    }
  },
};
