const ActivityStudentRegistration = require("../../model/schoolActivity/studentRegistration.model");
const Class = require("../../model/class.model");
const MasterConfiguration = require("../../model/masterConfiguration.model");
const { uploadStudentImage } = require("../../utils/cloudinaryUpload");
const { toId, parsePagination, paginationMeta, parseMultipart, isMultipart, firstFilePath } = require("../../utils/schoolActivityHelpers");

const ALLOWED = [
  "childName", "fatherName", "motherName", "mobile", "gender", "dob", "nationality",
  "address", "city", "caste", "religion", "presentSchool", "currentClass", "section", "registrationFee",
  "bloodGroup", "aadharNo", "languagesSpoken", "pinCode", "lastClassAttended",
  "specialNeeds", "medicalHistory", "aboutChild",
  "vanFacility", "mealPreference", "schoolShift", "paymentMethod", "feeDate",
  "photo", "parentsInfo", "guardianInfo", "emergencyInfo", "uploads", "status", "active", "session",
];

const JSON_FIELDS = ["parentsInfo", "guardianInfo", "emergencyInfo", "uploads"];
const DATE_FIELDS = ["dob", "feeDate"];
const DOC_FILES = ["birthCertificate", "familyPhoto", "vaccinationCard", "adoptionCertificate"];
const sessionName = (session) =>
  String(session?.name || session?.data?.session || session?.data?.name || "").trim();
const isCurrentSession = (session) =>
  Boolean(session?.data?.isCurrentSession || session?.data?.isDefault || session?.data?.current || session?.data?.default);
const getConfiguredSessions = (schoolId) =>
  MasterConfiguration.find({ school: schoolId, module: "session", active: { $ne: false } })
    .sort({ createdAt: -1 })
    .select("name data")
    .lean();
const getOrderedSessionNames = (sessions) =>
  [...sessions]
    .sort((a, b) => Number(isCurrentSession(b)) - Number(isCurrentSession(a)))
    .map(sessionName)
    .filter(Boolean);

const buildPayload = (b) => {
  const out = {};
  for (const k of ALLOWED) {
    if (b[k] === undefined) continue;
    if (DATE_FIELDS.includes(k)) { out[k] = b[k] ? new Date(b[k]) : null; continue; }
    if (k === "registrationFee") { out[k] = Number(b[k]) || 0; continue; }
    if (JSON_FIELDS.includes(k)) {
      if (typeof b[k] === "string") { try { out[k] = JSON.parse(b[k]); } catch { out[k] = b[k]; } }
      else out[k] = b[k];
      continue;
    }
    if (k === "gender") { out[k] = ["Male", "Female", "Other"].includes(b[k]) ? b[k] : null; continue; }
    if (k === "status") { out[k] = ["New", "Admitted", "Cancelled"].includes(b[k]) ? b[k] : "New"; continue; }
    out[k] = typeof b[k] === "string" ? b[k].trim() : b[k];
  }
  return out;
};

module.exports = {
  getAll: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const {
        status = "all", session = "", active = "true", from = "", to = "",
        name = "", className = "", fatherName = "", registrationNo = "",
        search = "", page = 1, limit = 1000,
      } = req.query;
      const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit });

      const filter = { school: schoolId };
      if (active === "false") filter.active = false;
      else if (active === "true") filter.active = { $ne: false };
      if (status !== "all") filter.status = status;
      if (session && session !== "all") filter.session = session;
      if (name.trim()) filter.childName = { $regex: name.trim(), $options: "i" };
      if (className.trim()) filter.currentClass = { $regex: className.trim(), $options: "i" };
      if (fatherName.trim()) filter.fatherName = { $regex: fatherName.trim(), $options: "i" };
      if (registrationNo.trim() && !isNaN(Number(registrationNo))) filter.registrationNo = Number(registrationNo);
      if (from || to) {
        filter.createdAt = {};
        if (from) filter.createdAt.$gte = new Date(from);
        if (to) {
          const end = new Date(to);
          end.setHours(23, 59, 59, 999);
          filter.createdAt.$lte = end;
        }
      }

      if (search.trim()) {
        const rx = { $regex: search.trim(), $options: "i" };
        filter.$or = [
          { childName: rx }, { fatherName: rx }, { mobile: rx },
          ...(isNaN(Number(search)) ? [] : [{ registrationNo: Number(search) }]),
        ];
      }

      const [data, total, newCount, admitted, classDocs, configDocs, distinctSessions, configuredSessions] = await Promise.all([
        ActivityStudentRegistration.find(filter).sort({ registrationNo: -1 }).skip(skip).limit(safeLimit),
        ActivityStudentRegistration.countDocuments(filter),
        ActivityStudentRegistration.countDocuments({ school: schoolId, status: "New", active: { $ne: false } }),
        ActivityStudentRegistration.countDocuments({ school: schoolId, status: "Admitted", active: { $ne: false } }),
        Class.find({ school: schoolId }).sort({ class_num: 1, class_text: 1 }).select("class_text").lean(),
        MasterConfiguration.find({
          school: schoolId,
          active: { $ne: false },
          $or: [
            { category: { $in: ["religion", "shift", "mealPreference"] } },
            { module: { $in: ["religion", "school-shifts"] } },
          ],
        }).lean(),
        ActivityStudentRegistration.distinct("session", { school: schoolId, session: { $nin: ["", null] } }),
        getConfiguredSessions(schoolId),
      ]);

      const allTime = await ActivityStudentRegistration.countDocuments({ school: schoolId });
      const classes = [...new Set(classDocs.map((c) => c.class_text).filter(Boolean))];
      const genders = ActivityStudentRegistration.schema.path("gender")?.enumValues || ["Male", "Female", "Other"];
      const sessions = [...new Set([
        ...getOrderedSessionNames(configuredSessions),
        ...distinctSessions.map((session) => String(session || "").trim()),
      ].filter(Boolean))];
      const religions = [
        ...new Set(
          configDocs
            .filter((d) => d.module === "religion" || d.category === "religion")
            .map((d) => d.name || d.data?.name || "")
            .filter(Boolean)
        ),
      ];
      const shifts = [
        ...new Set(
          configDocs
            .filter((d) => d.module === "school-shifts" || d.category === "shift")
            .map((d) => d.data?.shiftName || d.data?.name || d.name || "")
            .filter(Boolean)
        ),
      ];

      return res.json({
        success: true,
        data,
        stats: { total: allTime, new: newCount, admitted, classes, genders, sessions, religions, shifts },
        pagination: paginationMeta(total, safePage, safeLimit),
      });
    } catch (err) {
      console.error("getAll studentRegistration:", err);
      return res.status(500).json({ success: false, message: "Unable to fetch registrations" });
    }
  },

  create: async (req, res) => {
    try {
      let payload, photoFile, files = {};
      if (isMultipart(req)) {
        const parsed = await parseMultipart(req);
        payload = buildPayload(parsed.fields);
        files = parsed.files;
        photoFile = files.photo;
      } else {
        payload = buildPayload(req.body);
      }

      if (!payload.childName) return res.status(400).json({ success: false, message: "Child name is required" });

      const schoolId = toId(req.user.schoolId);
      if (!payload.session) {
        const configuredSessions = await getConfiguredSessions(schoolId);
        payload.session = getOrderedSessionNames(configuredSessions)[0];
      }

      const doc = new ActivityStudentRegistration({ school: schoolId, ...payload });

      const fp = firstFilePath(photoFile);
      if (fp) {
        try {
          doc.photo = await uploadStudentImage(fp);
        } catch (upErr) {
          console.error("photo upload failed:", upErr);
        }
      }

      // Optional document uploads (birth certificate, family photo, adoption cert)
      for (const key of DOC_FILES) {
        const dfp = firstFilePath(files?.[key]);
        if (dfp) {
          try {
            doc.uploads = { ...(doc.uploads || {}), [key]: await uploadStudentImage(dfp) };
          } catch (upErr) {
            console.error(`${key} upload failed:`, upErr);
          }
        }
      }

      await doc.save();
      return res.status(201).json({ success: true, message: "Registration created", data: doc });
    } catch (err) {
      console.error("create studentRegistration:", err);
      return res.status(500).json({ success: false, message: "Unable to create registration" });
    }
  },

  update: async (req, res) => {
    try {
      let payload, photoFile, files = {};
      if (isMultipart(req)) {
        const parsed = await parseMultipart(req);
        payload = buildPayload(parsed.fields);
        photoFile = parsed.files.photo;
        files = parsed.files;
      } else {
        payload = buildPayload(req.body);
      }

      const existing = await ActivityStudentRegistration.findOne({ _id: req.params.id, school: toId(req.user.schoolId) });
      if (!existing) return res.status(404).json({ success: false, message: "Registration not found" });

      Object.assign(existing, payload);

      const fp = firstFilePath(photoFile);
      if (fp) {
        try {
          existing.photo = await uploadStudentImage(fp);
        } catch (upErr) {
          console.error("photo upload failed:", upErr);
        }
      }

      for (const key of DOC_FILES) {
        const dfp = firstFilePath(files?.[key]);
        if (dfp) {
          try {
            existing.uploads = { ...(existing.uploads || {}), [key]: await uploadStudentImage(dfp) };
          } catch (upErr) {
            console.error(`${key} upload failed:`, upErr);
          }
        }
      }

      await existing.save();
      return res.json({ success: true, message: "Registration updated", data: existing });
    } catch (err) {
      console.error("update studentRegistration:", err);
      return res.status(500).json({ success: false, message: "Unable to update registration" });
    }
  },

  updateStatus: async (req, res) => {
    try {
      const { status, active } = req.body;
      if (status && !["New", "Admitted", "Cancelled"].includes(status))
        return res.status(400).json({ success: false, message: "Invalid status" });

      const set = {};
      if (status) {
        set.status = status;
        if (status === "Admitted") set.admittedAt = new Date();
      }
      if (active !== undefined) set.active = active === true || active === "true";
      if (!Object.keys(set).length)
        return res.status(400).json({ success: false, message: "Provide status or active" });

      const updated = await ActivityStudentRegistration.findOneAndUpdate(
        { _id: req.params.id, school: toId(req.user.schoolId) },
        { $set: set },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Registration not found" });
      return res.json({ success: true, message: "Status updated", data: updated });
    } catch (err) {
      console.error("updateStatus studentRegistration:", err);
      return res.status(500).json({ success: false, message: "Unable to update status" });
    }
  },

  sendMessage: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const { ids = [], message = "" } = req.body || {};
      if (!Array.isArray(ids) || ids.length === 0 || !String(message).trim()) {
        return res.status(400).json({ success: false, message: "Select at least one registration and write a message" });
      }
      const docs = await ActivityStudentRegistration.find({ school: schoolId, _id: { $in: ids } }).select("_id").lean();
      return res.json({
        success: true,
        message: `Message sent to ${docs.length} student registration(s)`,
        data: { sentCount: docs.length },
      });
    } catch (err) {
      console.error("sendMessage studentRegistration:", err);
      return res.status(500).json({ success: false, message: "Unable to send message" });
    }
  },

  remove: async (req, res) => {
    try {
      const deleted = await ActivityStudentRegistration.findOneAndDelete({ _id: req.params.id, school: toId(req.user.schoolId) });
      if (!deleted) return res.status(404).json({ success: false, message: "Registration not found" });
      return res.json({ success: true, message: "Registration deleted" });
    } catch (err) {
      console.error("remove studentRegistration:", err);
      return res.status(500).json({ success: false, message: "Unable to delete registration" });
    }
  },
};
