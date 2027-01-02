const ActivityAchievement = require("../../model/schoolActivity/achievement.model");
const StudentAdmission = require("../../model/studentInformation/studentAdmission.model");
const { uploadToCloudinary } = require("../../utils/cloudinaryUpload");
const { toId, parsePagination, paginationMeta, parseMultipart, isMultipart, firstFilePath } = require("../../utils/schoolActivityHelpers");
const { sortByRollAsc } = require("../../utils/studentRollSort");

const ALLOWED = [
  "studentName", "className", "section", "rollNo", "eventName", "activityType",
  "date", "position", "level", "hostedBy", "description", "status", "session",
];

const buildPayload = (b) => {
  const out = {};
  for (const k of ALLOWED) {
    if (b[k] === undefined) continue;
    if (k === "date") { out[k] = b[k] ? new Date(b[k]) : new Date(); continue; }
    if (k === "level") {
      out[k] = ["School", "Inter-School", "District", "State", "National", "International"].includes(b[k]) ? b[k] : "School";
      continue;
    }
    if (k === "status") { out[k] = ["Active", "Inactive"].includes(b[k]) ? b[k] : "Active"; continue; }
    out[k] = typeof b[k] === "string" ? b[k].trim() : b[k];
  }
  return out;
};

module.exports = {
  getAll: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const { activityType = "all", level = "all", status = "all", eventName = "", search = "", page = 1, limit = 1000 } = req.query;
      const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit });

      const filter = { school: schoolId };
      if (activityType && activityType !== "all") filter.activityType = activityType;
      if (level && level !== "all") filter.level = level;
      if (status && status !== "all") filter.status = status;
      if (eventName.trim()) filter.eventName = { $regex: eventName.trim(), $options: "i" };

      if (search.trim()) {
        const rx = { $regex: search.trim(), $options: "i" };
        filter.$or = [{ studentName: rx }, { eventName: rx }, { hostedBy: rx }];
      }

      const [data, total, active, inactive, studentDocs] = await Promise.all([
        ActivityAchievement.find(filter).sort({ date: -1 }).skip(skip).limit(safeLimit),
        ActivityAchievement.countDocuments(filter),
        ActivityAchievement.countDocuments({ school: schoolId, status: "Active" }),
        ActivityAchievement.countDocuments({ school: schoolId, status: "Inactive" }),
        StudentAdmission.find({ school: schoolId, status: { $ne: "Inactive" } })
          .populate("class", "class_text")
          .select("firstName middleName lastName admissionNo rollNumber class section")
          .sort({ firstName: 1 })
          .lean(),
      ]);

      const allTime = await ActivityAchievement.countDocuments({ school: schoolId });
      const students = sortByRollAsc(studentDocs.map((s) => ({
        _id: String(s._id),
        name: [s.firstName, s.middleName, s.lastName].filter(Boolean).join(" ") || s.admissionNo || "Student",
        admissionNo: s.admissionNo || "",
        rollNo: s.rollNumber || "",
        className: s.class?.class_text || "",
        section: s.section || "",
      })));
      const activityTypes = ["Sports", "Academics", "Cultural", "Science", "Other"];
      const levels = ["School", "District", "State", "National", "International"];
      const positions = ["1st", "2nd", "3rd", "Participant"];

      return res.json({
        success: true,
        data,
        stats: { total: allTime, active, inactive, students, activityTypes, levels, positions },
        pagination: paginationMeta(total, safePage, safeLimit),
      });
    } catch (err) {
      console.error("getAll achievements:", err);
      return res.status(500).json({ success: false, message: "Unable to fetch achievements" });
    }
  },

  create: async (req, res) => {
    try {
      let payload, files = {}, textFields = {};
      if (isMultipart(req)) {
        const parsed = await parseMultipart(req);
        payload = buildPayload(parsed.fields);
        files = parsed.files;
        textFields = parsed.fields;
      } else {
        payload = buildPayload(req.body);
        textFields = req.body || {};
      }

      if (!payload.studentName) return res.status(400).json({ success: false, message: "Student name is required" });
      if (!payload.eventName) return res.status(400).json({ success: false, message: "Event name is required" });
      if (!payload.activityType) return res.status(400).json({ success: false, message: "Activity type is required" });

      const doc = new ActivityAchievement({ school: req.user.schoolId, ...payload });

      for (const field of ["certificateImage", "photo"]) {
        const fp = firstFilePath(files[field]);
        if (fp) {
          try {
            doc[field] = await uploadToCloudinary(fp, "achievements");
          } catch (upErr) {
            console.error(`${field} upload failed:`, upErr);
          }
        } else if (typeof textFields?.[field] === "string" && textFields[field].trim()) {
          doc[field] = textFields[field].trim();
        }
      }

      await doc.save();
      return res.status(201).json({ success: true, message: "Achievement created", data: doc });
    } catch (err) {
      console.error("create achievement:", err);
      return res.status(500).json({ success: false, message: "Unable to create achievement" });
    }
  },

  update: async (req, res) => {
    try {
      let payload, files = {}, textFields = {};
      if (isMultipart(req)) {
        const parsed = await parseMultipart(req);
        payload = buildPayload(parsed.fields);
        files = parsed.files;
        textFields = parsed.fields;
      } else {
        payload = buildPayload(req.body);
        textFields = req.body || {};
      }

      const existing = await ActivityAchievement.findOne({ _id: req.params.id, school: toId(req.user.schoolId) });
      if (!existing) return res.status(404).json({ success: false, message: "Achievement not found" });

      Object.assign(existing, payload);

      for (const field of ["certificateImage", "photo"]) {
        const fp = firstFilePath(files[field]);
        if (fp) {
          try {
            existing[field] = await uploadToCloudinary(fp, "achievements");
          } catch (upErr) {
            console.error(`${field} upload failed:`, upErr);
          }
        } else if (typeof textFields?.[field] === "string" && textFields[field].trim()) {
          existing[field] = textFields[field].trim();
        }
      }

      await existing.save();
      return res.json({ success: true, message: "Achievement updated", data: existing });
    } catch (err) {
      console.error("update achievement:", err);
      return res.status(500).json({ success: false, message: "Unable to update achievement" });
    }
  },

  updateStatus: async (req, res) => {
    try {
      const { status } = req.body;
      if (!["Active", "Inactive"].includes(status))
        return res.status(400).json({ success: false, message: "Invalid status" });

      const updated = await ActivityAchievement.findOneAndUpdate(
        { _id: req.params.id, school: toId(req.user.schoolId) },
        { status },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Achievement not found" });
      return res.json({ success: true, message: "Status updated", data: updated });
    } catch (err) {
      console.error("updateStatus achievement:", err);
      return res.status(500).json({ success: false, message: "Unable to update status" });
    }
  },

  remove: async (req, res) => {
    try {
      const deleted = await ActivityAchievement.findOneAndDelete({ _id: req.params.id, school: toId(req.user.schoolId) });
      if (!deleted) return res.status(404).json({ success: false, message: "Achievement not found" });
      return res.json({ success: true, message: "Achievement deleted" });
    } catch (err) {
      console.error("remove achievement:", err);
      return res.status(500).json({ success: false, message: "Unable to delete achievement" });
    }
  },
};
