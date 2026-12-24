const ActivityComplaintBook = require("../../model/schoolActivity/complaintBook.model");
const { uploadToCloudinary } = require("../../utils/cloudinaryUpload");
const { toId, parsePagination, paginationMeta, parseMultipart, isMultipart, firstFilePath } = require("../../utils/schoolActivityHelpers");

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
};
