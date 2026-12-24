const StudentProfile = require("../model/studentProfile.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const LeavingCertificate = require("../model/leavingCertificate.model");
const Class = require("../model/class.model");
const Section = require("../model/section.model");
const School = require("../model/role/school.model");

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

      const [total, students, classDocs, sectionDocs] = await Promise.all([
        StudentAdmission.countDocuments(filter),
        StudentAdmission.find(filter)
          .populate("class", "class_text class_num")
          .populate("studentUser", "username email")
          .select("admissionNo rollNumber firstName lastName photo studentPhoto class section gender dateOfBirth status studentUser")
          .sort({ firstName: 1, lastName: 1 })
          .skip(hasPagination ? (pageNum - 1) * limitNum : 0)
          .limit(hasPagination ? limitNum : 1000)
          .lean(),
        Class.find({ school: sid }).sort({ class_num: 1, class_text: 1 }).select("class_text").lean(),
        Section.find({ school: sid, active: { $ne: false } }).sort({ name: 1 }).select("name").lean(),
      ]);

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

  // Student/parent self-service: own entries only
  myEntries: async (req, res) => {
    try {
      const studentId = req.user.studentId || req.user.student || req.user.admissionId || req.user.id;
      const resource = req.query.resource === "event-master" ? "event-master" : "entry";
      const records = await StudentProfile.find({ school: schoolId(req), resource, student: studentId }).sort({ createdAt: -1 }).limit(200).lean();
      res.json({ success: true, data: records });
    } catch (error) { res.status(500).json({ success: false, message: "Unable to load your entries", error: error.message }); }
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
          .select("firstName middleName lastName admissionNo class section createdAt previousSchool")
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
      const notUpdatedList = gradeStudents
        .filter((s) => !updatedSet.has(String(s._id)))
        .slice(0, 50)
        .map((s) => {
          const stuEntries = entriesByStudent[String(s._id)] || [];
          const latest = stuEntries.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
          return {
            id: String(s._id),
            name: [s.firstName, s.middleName, s.lastName].filter(Boolean).join(" ") || s.admissionNo || "Student",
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
