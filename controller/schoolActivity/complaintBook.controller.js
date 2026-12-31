const mongoose = require("mongoose");
const ActivityComplaintBook = require("../../model/schoolActivity/complaintBook.model");
const ActivityComplaintType = require("../../model/schoolActivity/complaintType.model");
const StudentAdmission = require("../../model/studentInformation/studentAdmission.model");
const Student = require("../../model/role/student.model");
const { uploadToCloudinary } = require("../../utils/cloudinaryUpload");
const { toId, parsePagination, paginationMeta, parseMultipart, isMultipart, firstFilePath } = require("../../utils/schoolActivityHelpers");

const MAX_COMPLAINT_IMAGE_BYTES = 5 * 1024 * 1024;

const resolveOwnStudentComplaintContext = async (req) => {
  const school = toId(req.user?.schoolId || req.user?.school);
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
      .select("name email phone guardian_phone roll_number student_class")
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

  const studentIds = [...new Set([userId, admission?._id, admission?.studentUser, studentDoc?._id].filter(Boolean).map(String))]
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));

  const name = admission
    ? `${admission.firstName || ""} ${admission.lastName || ""}`.trim()
    : studentDoc?.name || req.user?.name || req.user?.username || "Student";

  return {
    school,
    userId,
    roleUpper,
    studentIds,
    primaryStudentId: admission?._id || studentDoc?._id || (mongoose.Types.ObjectId.isValid(userId) ? userId : null),
    name,
    phone: admission?.mobileNumber || admission?.phone || studentDoc?.guardian_phone || studentDoc?.phone || "",
    grade: String(admission?.class?.class_text || studentDoc?.student_class?.class_text || "").trim(),
    section: String(admission?.section || "").trim(),
    admissionNo: String(admission?.admissionNo || "").trim(),
  };
};

const buildOwnComplaintFilter = (ctx) => {
  const or = [];
  if (ctx.userId && mongoose.Types.ObjectId.isValid(ctx.userId)) {
    or.push({ createdBy: new mongoose.Types.ObjectId(ctx.userId) });
  }
  if (ctx.studentIds.length > 0) {
    or.push({ studentId: { $in: ctx.studentIds } });
  }
  if (ctx.admissionNo) {
    or.push({ admissionNo: ctx.admissionNo });
  }
  return {
    school: ctx.school,
    $or: or.length > 0 ? or : [{ _id: null }],
  };
};

module.exports = {
  getAll: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const {
        grade, section, complaintType, priority, actionStatus, status,
        from = "", to = "",
        search = "", page = 1, limit = 10,
      } = req.query;
      const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit });

      const filter = { school: schoolId };
      if (grade && grade !== "all") filter.grade = grade;
      if (section && section !== "all") filter.section = section;
      if (complaintType && complaintType !== "all") filter.complaintType = complaintType;
      if (priority && priority !== "all") filter.priority = priority;
      if (actionStatus && actionStatus !== "all") filter.actionStatus = actionStatus;
      if (status && status !== "all") {
        if (status === "Active") filter.status = { $in: ["Active", "Open"] };
        else if (status === "Inactive") filter.status = { $in: ["Inactive", "Closed"] };
        else filter.status = status;
      }
      if (from) filter.date = { ...(filter.date || {}), $gte: new Date(from) };
      if (to) {
        const end = new Date(to);
        end.setHours(23, 59, 59, 999);
        filter.date = { ...(filter.date || {}), $lte: end };
      }

      if (search.trim()) {
        const rx = { $regex: search.trim(), $options: "i" };
        filter.$or = [
          { name: rx }, { phone: rx },
          ...(isNaN(Number(search)) ? [] : [{ complaintNo: Number(search) }]),
        ];
      }

      const [data, total, open, inProgress, resolved, critical] = await Promise.all([
        ActivityComplaintBook.find(filter).sort({ complaintNo: -1 }).skip(skip).limit(safeLimit),
        ActivityComplaintBook.countDocuments(filter),
        ActivityComplaintBook.countDocuments({ school: schoolId, actionStatus: "Pending" }),
        ActivityComplaintBook.countDocuments({ school: schoolId, actionStatus: "In Progress" }),
        ActivityComplaintBook.countDocuments({ school: schoolId, actionStatus: "Resolved" }),
        ActivityComplaintBook.countDocuments({ school: schoolId, priority: "Critical" }),
      ]);

      const allTime = await ActivityComplaintBook.countDocuments({ school: schoolId });
      const priorities = ActivityComplaintBook.schema.path("priority")?.enumValues || [];
      const actionStatuses = (ActivityComplaintBook.schema.path("actionStatus")?.enumValues || []).filter((v) =>
        ["Seen", "Initiated", "Progressed", "Resolved"].includes(v)
      );

      return res.json({
        success: true,
        data,
        stats: { total: allTime, open, inProgress, resolved, critical, priorities, actionStatuses },
        pagination: paginationMeta(total, safePage, safeLimit),
      });
    } catch (err) {
      console.error("getAll complaintBook:", err);
      return res.status(500).json({ success: false, message: "Unable to fetch complaints" });
    }
  },

  create: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      let b = req.body, imageFile = null, imageText = "";
      if (isMultipart(req)) {
        const parsed = await parseMultipart(req);
        b = parsed.fields;
        imageFile = parsed.files.image;
        imageText = parsed.fields.image;
      }
      const {
        name, phone, grade, section, complaintType, priority,
        message, assignedTo, note, date, status,
      } = b;

      if (!name?.trim())
        return res.status(400).json({ success: false, message: "Name is required" });
      if (!message?.trim())
        return res.status(400).json({ success: false, message: "Message is required" });

      let image = "";
      const fp = firstFilePath(imageFile);
      if (fp) {
        try { image = await uploadToCloudinary(fp, "complaint-books"); }
        catch (upErr) { console.error("complaint image upload failed:", upErr); }
      } else if (typeof imageText === "string" && imageText.trim()) {
        image = imageText.trim();
      }

      const doc = await ActivityComplaintBook.create({
        school: schoolId,
        name: name.trim(),
        phone: phone?.trim() || "",
        grade: grade?.trim() || "",
        section: section?.trim() || "",
        complaintType: complaintType?.trim() || "",
        priority: priority || "Medium",
        message: message.trim(),
        image,
        assignedTo: assignedTo?.trim() || "",
        note: note?.trim() || "",
        date: date ? new Date(date) : new Date(),
        status: status || "Open",
      });
      return res.status(201).json({ success: true, message: "Complaint created", data: doc });
    } catch (err) {
      console.error("create complaintBook:", err);
      return res.status(500).json({ success: false, message: "Unable to create complaint" });
    }
  },

  update: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      let b = req.body, imageFile = null, imageText = "";
      if (isMultipart(req)) {
        const parsed = await parseMultipart(req);
        b = parsed.fields;
        imageFile = parsed.files.image;
        imageText = parsed.fields.image;
      }
      const fp = firstFilePath(imageFile);
      if (fp) {
        try { b.image = await uploadToCloudinary(fp, "complaint-books"); }
        catch (upErr) { console.error("complaint image upload failed:", upErr); }
      } else if (typeof imageText === "string" && imageText.trim()) {
        b.image = imageText.trim();
      }
      const updated = await ActivityComplaintBook.findOneAndUpdate(
        { _id: req.params.id, school: schoolId },
        {
          ...(b.name !== undefined && { name: b.name.trim() }),
          ...(b.phone !== undefined && { phone: b.phone.trim() }),
          ...(b.grade !== undefined && { grade: b.grade.trim() }),
          ...(b.section !== undefined && { section: b.section.trim() }),
          ...(b.complaintType !== undefined && { complaintType: b.complaintType.trim() }),
          ...(b.priority && { priority: b.priority }),
          ...(b.message !== undefined && { message: b.message.trim() }),
          ...(b.image !== undefined && { image: b.image.trim() }),
          ...(b.actionStatus && { actionStatus: b.actionStatus }),
          ...(b.assignedTo !== undefined && { assignedTo: b.assignedTo.trim() }),
          ...(b.note !== undefined && { note: b.note.trim() }),
          ...(b.date && { date: new Date(b.date) }),
          ...(b.status && { status: b.status }),
        },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Complaint not found" });
      return res.json({ success: true, message: "Complaint updated", data: updated });
    } catch (err) {
      console.error("update complaintBook:", err);
      return res.status(500).json({ success: false, message: "Unable to update complaint" });
    }
  },

  updateStatus: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const { actionStatus, status, priority, note } = req.body;
      const set = {};
      if (actionStatus) {
        const allowedAction = ActivityComplaintBook.schema.path("actionStatus")?.enumValues || [];
        if (!allowedAction.includes(actionStatus))
          return res.status(400).json({ success: false, message: "Invalid actionStatus" });
        set.actionStatus = actionStatus;
      }
      if (status) {
        const allowedStatus = ActivityComplaintBook.schema.path("status")?.enumValues || [];
        if (!allowedStatus.includes(status))
          return res.status(400).json({ success: false, message: "Invalid status" });
        set.status = status;
      }
      if (priority) {
        const allowedPriority = ActivityComplaintBook.schema.path("priority")?.enumValues || [];
        if (!allowedPriority.includes(priority))
          return res.status(400).json({ success: false, message: "Invalid priority" });
        set.priority = priority;
      }
      if (note !== undefined) {
        set.note = String(note).trim();
      }
      if (!Object.keys(set).length)
        return res.status(400).json({ success: false, message: "Provide actionStatus, priority, note, or status" });

      const updated = await ActivityComplaintBook.findOneAndUpdate(
        { _id: req.params.id, school: schoolId },
        { $set: set },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Complaint not found" });
      return res.json({ success: true, message: "Status updated", data: updated });
    } catch (err) {
      console.error("updateStatus complaintBook:", err);
      return res.status(500).json({ success: false, message: "Unable to update status" });
    }
  },

  remove: async (req, res) => {
    try {
      const deleted = await ActivityComplaintBook.findOneAndDelete({ _id: req.params.id, school: toId(req.user.schoolId) });
      if (!deleted) return res.status(404).json({ success: false, message: "Complaint not found" });
      return res.json({ success: true, message: "Complaint deleted" });
    } catch (err) {
      console.error("remove complaintBook:", err);
      return res.status(500).json({ success: false, message: "Unable to delete complaint" });
    }
  },

  bulkRemove: async (req, res) => {
    try {
      const { ids } = req.body;
      if (!Array.isArray(ids) || !ids.length)
        return res.status(400).json({ success: false, message: "No IDs provided" });
      const result = await ActivityComplaintBook.deleteMany({ _id: { $in: ids }, school: toId(req.user.schoolId) });
      return res.json({ success: true, message: `${result.deletedCount} complaints deleted` });
    } catch (err) {
      console.error("bulkRemove complaintBook:", err);
      return res.status(500).json({ success: false, message: "Unable to delete complaints" });
    }
  },

  myComplaints: async (req, res) => {
    try {
      const ctx = await resolveOwnStudentComplaintContext(req);
      if (!ctx.school) return res.status(403).json({ success: false, message: "School context is required." });

      const filter = buildOwnComplaintFilter(ctx);
      const [complaints, typeDocs] = await Promise.all([
        ActivityComplaintBook.find(filter).sort({ complaintNo: -1, createdAt: -1 }).limit(200).lean(),
        ActivityComplaintType.find({ school: ctx.school, status: { $ne: "Inactive" } }).sort({ name: 1 }).lean().catch(() => []),
      ]);

      const complaintTypes = typeDocs.map((t) => t.name).filter(Boolean);
      const isResolved = (c) => c.actionStatus === "Resolved" || c.status === "Closed";
      const resolved = complaints.filter(isResolved).length;
      const summary = {
        total: complaints.length,
        pending: complaints.length - resolved,
        resolved,
      };

      return res.json({
        success: true,
        data: {
          student: {
            name: ctx.name,
            grade: ctx.grade,
            section: ctx.section,
            admissionNo: ctx.admissionNo,
          },
          complaintTypes,
          summary,
          complaints,
        },
      });
    } catch (err) {
      console.error("myComplaints:", err);
      return res.status(500).json({ success: false, message: "Unable to load complaints" });
    }
  },

  createMyComplaint: async (req, res) => {
    try {
      const ctx = await resolveOwnStudentComplaintContext(req);
      if (!ctx.school) return res.status(403).json({ success: false, message: "School context is required." });

      let b = req.body || {};
      let imageFile = null;
      if (isMultipart(req)) {
        const parsed = await parseMultipart(req);
        b = parsed.fields || {};
        imageFile = parsed.files?.image || parsed.files?.attachment || null;
      }

      const message = String(b.message || b.description || "").trim();
      if (!message) {
        return res.status(400).json({ success: false, message: "Please describe your complaint." });
      }
      if (message.length > 5000) {
        return res.status(400).json({ success: false, message: "Complaint cannot exceed 5,000 characters." });
      }

      let image = "";
      const rawFile = Array.isArray(imageFile) ? imageFile[0] : imageFile;
      const fp = firstFilePath(imageFile);
      if (fp) {
        const mime = String(rawFile?.mimetype || rawFile?.type || "");
        const size = Number(rawFile?.size || 0);
        if (mime && !mime.startsWith("image/")) {
          return res.status(400).json({ success: false, message: "Only image files are allowed." });
        }
        if (size > MAX_COMPLAINT_IMAGE_BYTES) {
          return res.status(413).json({ success: false, message: "Image size must be 5MB or smaller." });
        }
        image = await uploadToCloudinary(fp, "complaint-books");
      } else if (typeof b.image === "string" && b.image.trim()) {
        image = b.image.trim();
      }

      const doc = await ActivityComplaintBook.create({
        school: ctx.school,
        userLabel: ctx.roleUpper === "PARENT" ? "Parent" : "Student",
        studentId: ctx.primaryStudentId,
        createdBy: ctx.userId && mongoose.Types.ObjectId.isValid(ctx.userId) ? ctx.userId : undefined,
        admissionNo: ctx.admissionNo,
        name: ctx.name,
        phone: ctx.phone,
        grade: ctx.grade,
        section: ctx.section,
        complaintType: String(b.complaintType || "General").trim() || "General",
        priority: "Medium",
        message,
        image,
        actionStatus: "Pending",
        status: "Open",
        date: new Date(),
      });

      return res.status(201).json({
        success: true,
        message: "Complaint registered successfully.",
        data: doc,
      });
    } catch (err) {
      console.error("createMyComplaint:", err);
      return res.status(500).json({ success: false, message: "Unable to register complaint", error: err.message });
    }
  },

  deleteMyComplaint: async (req, res) => {
    try {
      const ctx = await resolveOwnStudentComplaintContext(req);
      if (!ctx.school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid complaint ID." });
      }
      const filter = buildOwnComplaintFilter(ctx);
      const doc = await ActivityComplaintBook.findOne({ _id: req.params.id, ...filter });
      if (!doc) return res.status(404).json({ success: false, message: "Complaint not found." });
      if (doc.actionStatus === "Resolved" || doc.status === "Closed") {
        return res.status(400).json({ success: false, message: "Resolved complaints cannot be withdrawn." });
      }
      await doc.deleteOne();
      return res.json({ success: true, data: doc._id, message: "Complaint withdrawn." });
    } catch (err) {
      console.error("deleteMyComplaint:", err);
      return res.status(500).json({ success: false, message: "Unable to withdraw complaint" });
    }
  },
};
