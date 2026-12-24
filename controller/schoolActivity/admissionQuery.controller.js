const ActivityAdmissionQuery = require("../../model/schoolActivity/admissionQuery.model");
const School = require("../../model/role/school.model");
const Class = require("../../model/class.model");
const MasterConfiguration = require("../../model/masterConfiguration.model");
const { toId, parsePagination, paginationMeta } = require("../../utils/schoolActivityHelpers");

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const endOfDay = (d) => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; };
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

module.exports = {
  getAll: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const {
        status = "all", source = "all", registered = "all", active = "true", session = "all",
        search = "", from = "", to = "", page = 1, limit = 1000,
      } = req.query;
      const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit });

      const filter = { school: schoolId };
      if (active === "false") filter.active = false;
      else if (active === "true") filter.active = { $ne: false };
      if (session !== "all") filter.session = session;
      if (status !== "all") filter.status = status;
      if (source !== "all") filter.source = source;
      if (registered === "true") filter.registered = true;
      if (registered === "false") filter.registered = false;

      if (from || to) {
        filter.queryDate = {};
        if (from) filter.queryDate.$gte = startOfDay(new Date(from));
        if (to) filter.queryDate.$lte = endOfDay(new Date(to));
      }

      if (search.trim()) {
        const rx = { $regex: search.trim(), $options: "i" };
        filter.$or = [
          { studentName: rx }, { fatherName: rx }, { fatherContact: rx },
          ...(isNaN(Number(search)) ? [] : [{ enquiryNo: Number(search) }]),
        ];
      }

      const [data, total, newCount, converted, classDocs, sourceDocs, distinctSessions, distinctSources, distinctStatuses, configuredSessions] = await Promise.all([
        ActivityAdmissionQuery.find(filter).sort({ enquiryNo: -1 }).skip(skip).limit(safeLimit),
        ActivityAdmissionQuery.countDocuments(filter),
        ActivityAdmissionQuery.countDocuments({ school: schoolId, status: "New" }),
        ActivityAdmissionQuery.countDocuments({ school: schoolId, status: "Converted" }),
        Class.find({ school: schoolId }).sort({ class_num: 1, class_text: 1 }).select("class_text").lean(),
        MasterConfiguration.find({
          school: schoolId,
          active: { $ne: false },
          $or: [
            { module: "enquiry-sources" },
            { category: { $in: ["enquiry-source", "enquirySource", "source"] } },
          ],
        }).lean(),
        ActivityAdmissionQuery.distinct("session", { school: schoolId, session: { $nin: ["", null] } }),
        ActivityAdmissionQuery.distinct("source", { school: schoolId, source: { $nin: ["", null] } }),
        ActivityAdmissionQuery.distinct("status", { school: schoolId, status: { $nin: ["", null] } }),
        getConfiguredSessions(schoolId),
      ]);

      const allTime = await ActivityAdmissionQuery.countDocuments({ school: schoolId });
      const classes = [...new Set(classDocs.map((c) => c.class_text).filter(Boolean))];
      const configSources = sourceDocs.map((s) => s.data?.name || s.data?.source || s.name || "").filter(Boolean);
      const sources = [...new Set([...configSources, ...distinctSources])];
      const statusDocs = await MasterConfiguration.find({
        school: schoolId,
        module: "enquiry-statuses",
        active: { $ne: false },
      }).lean();
      const statuses = [...new Set([
        ...statusDocs
          .sort((a, b) => Number(a.data?.order || 0) - Number(b.data?.order || 0))
          .map((s) => String(s.data?.name || s.name || "").trim())
          .filter(Boolean),
        ...distinctStatuses,
      ])];
      const updateChoices = ActivityAdmissionQuery.schema.path("receiveUpdates")?.enumValues || ["Yes", "No"];
      const sessions = [...new Set([
        ...getOrderedSessionNames(configuredSessions),
        ...distinctSessions.map((session) => String(session || "").trim()),
      ].filter(Boolean))];

      return res.json({
        success: true,
        data,
        stats: { total: allTime, new: newCount, converted, classes, sources, statuses, updateChoices, sessions },
        pagination: paginationMeta(total, safePage, safeLimit),
      });
    } catch (err) {
      console.error("getAll admissionQuery:", err);
      return res.status(500).json({ success: false, message: "Unable to fetch admission queries" });
    }
  },

  // Also used by the public admission form — accepts all fields.
  create: async (req, res) => {
    try {
      const schoolId = req.user?.schoolId || req.body.school;
      const b = req.body;

      if (!schoolId)
        return res.status(400).json({ success: false, message: "School is required" });
      if (!b.studentName?.trim())
        return res.status(400).json({ success: false, message: "Student name is required" });
      if (!b.fatherName?.trim())
        return res.status(400).json({ success: false, message: "Father name is required" });

      const configuredSessions = await getConfiguredSessions(toId(schoolId));
      const doc = await ActivityAdmissionQuery.create({
        school: schoolId,
        studentName: b.studentName.trim(),
        fatherName: b.fatherName.trim(),
        fatherContact: b.fatherContact?.trim() || "",
        motherName: b.motherName?.trim() || "",
        motherContact: b.motherContact?.trim() || "",
        classInterested: b.classInterested?.trim() || "",
        section: b.section?.trim() || "",
        dob: b.dob ? new Date(b.dob) : null,
        residentialArea: b.residentialArea?.trim() || "",
        fatherEmail: b.fatherEmail?.trim() || "",
        motherEmail: b.motherEmail?.trim() || "",
        currentSchool: b.currentSchool?.trim() || "",
        currentClass: b.currentClass?.trim() || "",
        source: b.source?.trim() || "",
        receiveUpdates: b.receiveUpdates || "Yes",
        active: b.active !== false,
        query: b.query?.trim() || "",
        queryDate: b.queryDate ? new Date(b.queryDate) : new Date(),
        status: b.status || "New",
        registered: b.registered === true || b.registered === "true",
        notes: b.notes?.trim() || "",
        session: b.session?.trim() || getOrderedSessionNames(configuredSessions)[0],
      });
      return res.status(201).json({ success: true, message: "Admission query created", data: doc });
    } catch (err) {
      console.error("create admissionQuery:", err);
      return res.status(500).json({ success: false, message: "Unable to create admission query" });
    }
  },

  update: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const b = req.body;
      const updated = await ActivityAdmissionQuery.findOneAndUpdate(
        { _id: req.params.id, school: schoolId },
        {
          ...(b.studentName !== undefined && { studentName: b.studentName.trim() }),
          ...(b.fatherName !== undefined && { fatherName: b.fatherName.trim() }),
          ...(b.fatherContact !== undefined && { fatherContact: b.fatherContact.trim() }),
          ...(b.motherName !== undefined && { motherName: b.motherName.trim() }),
          ...(b.motherContact !== undefined && { motherContact: b.motherContact.trim() }),
          ...(b.classInterested !== undefined && { classInterested: b.classInterested.trim() }),
          ...(b.section !== undefined && { section: b.section.trim() }),
          ...(b.dob !== undefined && { dob: b.dob ? new Date(b.dob) : null }),
          ...(b.residentialArea !== undefined && { residentialArea: b.residentialArea.trim() }),
          ...(b.fatherEmail !== undefined && { fatherEmail: b.fatherEmail.trim() }),
          ...(b.motherEmail !== undefined && { motherEmail: b.motherEmail.trim() }),
          ...(b.currentSchool !== undefined && { currentSchool: b.currentSchool.trim() }),
          ...(b.currentClass !== undefined && { currentClass: b.currentClass.trim() }),
          ...(b.source !== undefined && { source: b.source.trim() }),
          ...(b.status !== undefined && { status: b.status.trim() }),
          ...(b.receiveUpdates !== undefined && { receiveUpdates: b.receiveUpdates }),
          ...(b.active !== undefined && { active: Boolean(b.active) }),
          ...(b.query !== undefined && { query: b.query.trim() }),
          ...(b.queryDate && { queryDate: new Date(b.queryDate) }),
          ...(b.registered !== undefined && { registered: b.registered === true || b.registered === "true" }),
          ...(b.notes !== undefined && { notes: b.notes.trim() }),
        },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Admission query not found" });
      return res.json({ success: true, message: "Admission query updated", data: updated });
    } catch (err) {
      console.error("update admissionQuery:", err);
      return res.status(500).json({ success: false, message: "Unable to update admission query" });
    }
  },

  updateStatus: async (req, res) => {
    try {
      const { status, registered, active } = req.body;
      if (status) {
        const statusDoc = await MasterConfiguration.findOne({
          school: toId(req.user.schoolId),
          module: "enquiry-statuses",
          active: { $ne: false },
          $or: [
            { name: status },
            { "data.name": status },
          ],
        });
        const existingStatus = await ActivityAdmissionQuery.exists({
          school: toId(req.user.schoolId),
          status,
        });
        if (!statusDoc && !existingStatus) {
          return res.status(400).json({ success: false, message: "Invalid status" });
        }
      }

      const set = {};
      if (status) set.status = status;
      if (registered !== undefined) set.registered = registered === true || registered === "true";
      if (active !== undefined) set.active = active === true || active === "true";
      if (!Object.keys(set).length)
        return res.status(400).json({ success: false, message: "Provide status, registered, or active" });

      const updated = await ActivityAdmissionQuery.findOneAndUpdate(
        { _id: req.params.id, school: toId(req.user.schoolId) },
        { $set: set },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Admission query not found" });
      return res.json({ success: true, message: "Status updated", data: updated });
    } catch (err) {
      console.error("updateStatus admissionQuery:", err);
      return res.status(500).json({ success: false, message: "Unable to update status" });
    }
  },

  sendMessage: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const { ids = [], message = "" } = req.body || {};
      if (!Array.isArray(ids) || ids.length === 0 || !String(message).trim()) {
        return res.status(400).json({ success: false, message: "Select at least one query and write a message" });
      }
      const docs = await ActivityAdmissionQuery.find({ school: schoolId, _id: { $in: ids } }).select("_id").lean();
      return res.json({
        success: true,
        message: `Message sent to ${docs.length} admission quer${docs.length === 1 ? "y" : "ies"}`,
        data: { sentCount: docs.length },
      });
    } catch (err) {
      console.error("sendMessage admissionQuery:", err);
      return res.status(500).json({ success: false, message: "Unable to send message" });
    }
  },

  getQrInfo: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const school = await School.findById(schoolId).select("school_name name school_image").lean();
      if (!school) return res.status(404).json({ success: false, message: "School not found" });

      const configuredBaseUrl = process.env.PUBLIC_BASE_URL || process.env.CLIENT_URL;
      const requestHost = String(req.get("host") || "");
      const isLocalRequest =
        requestHost.startsWith("localhost") ||
        requestHost.startsWith("127.0.0.1") ||
        requestHost.startsWith("[::1]");
      const baseUrl =
        configuredBaseUrl ||
        (isLocalRequest ? "https://apspaibigha.com" : `${req.protocol}://${requestHost}`);

      return res.json({
        success: true,
        data: {
          enquiryUrl: `${baseUrl.replace(/\/$/, "")}/admission-form?school=${schoolId}`,
          schoolName: school.school_name || school.name || "",
          schoolImage: school.school_image || "",
        },
      });
    } catch (err) {
      console.error("getQrInfo admissionQuery:", err);
      return res.status(500).json({ success: false, message: "Unable to fetch enquiry QR info" });
    }
  },

  remove: async (req, res) => {
    try {
      const deleted = await ActivityAdmissionQuery.findOneAndDelete({ _id: req.params.id, school: toId(req.user.schoolId) });
      if (!deleted) return res.status(404).json({ success: false, message: "Admission query not found" });
      return res.json({ success: true, message: "Admission query deleted" });
    } catch (err) {
      console.error("remove admissionQuery:", err);
      return res.status(500).json({ success: false, message: "Unable to delete admission query" });
    }
  },
};
