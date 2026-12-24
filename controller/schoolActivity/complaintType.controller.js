const ActivityComplaintType = require("../../model/schoolActivity/complaintType.model");
const { toId } = require("../../utils/schoolActivityHelpers");

module.exports = {
  // GET / — optional ?status= filter; also returns `options` (active names) for dropdowns
  getAll: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const { status } = req.query;
      const filter = { school: toId(schoolId) };
      if (status && status !== "all") filter.status = status;

      const [data, active] = await Promise.all([
        ActivityComplaintType.find(filter).sort({ name: 1 }),
        ActivityComplaintType.find({ school: toId(schoolId), status: "Active" }).select("name").lean(),
      ]);

      return res.json({
        success: true,
        data,
        options: active.map((a) => a.name),
      });
    } catch (err) {
      console.error("getAll complaintTypes:", err);
      return res.status(500).json({ success: false, message: "Unable to fetch complaint types" });
    }
  },

  create: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const { name, description, status } = req.body;

      if (!name?.trim())
        return res.status(400).json({ success: false, message: "Name is required" });

      const exists = await ActivityComplaintType.findOne({ school: toId(schoolId), name: name.trim() });
      if (exists)
        return res.status(400).json({ success: false, message: "Complaint type with this name already exists" });

      const doc = await ActivityComplaintType.create({
        school: schoolId,
        name: name.trim(),
        description: description?.trim() || "",
        status: status || "Active",
      });
      return res.status(201).json({ success: true, message: "Complaint type created", data: doc });
    } catch (err) {
      console.error("create complaintType:", err);
      return res.status(500).json({ success: false, message: "Unable to create complaint type" });
    }
  },

  update: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const { name, description, status } = req.body;

      if (name?.trim()) {
        const dup = await ActivityComplaintType.findOne({
          school: toId(schoolId),
          name: name.trim(),
          _id: { $ne: req.params.id },
        });
        if (dup)
          return res.status(400).json({ success: false, message: "Complaint type with this name already exists" });
      }

      const updated = await ActivityComplaintType.findOneAndUpdate(
        { _id: req.params.id, school: toId(schoolId) },
        {
          ...(name !== undefined && { name: name.trim() }),
          ...(description !== undefined && { description: description.trim() }),
          ...(status && { status }),
        },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Complaint type not found" });
      return res.json({ success: true, message: "Complaint type updated", data: updated });
    } catch (err) {
      console.error("update complaintType:", err);
      return res.status(500).json({ success: false, message: "Unable to update complaint type" });
    }
  },

  updateStatus: async (req, res) => {
    try {
      const { status } = req.body;
      if (!["Active", "Inactive"].includes(status))
        return res.status(400).json({ success: false, message: "Invalid status" });

      const updated = await ActivityComplaintType.findOneAndUpdate(
        { _id: req.params.id, school: toId(req.user.schoolId) },
        { status },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Complaint type not found" });
      return res.json({ success: true, message: "Status updated", data: updated });
    } catch (err) {
      console.error("updateStatus complaintType:", err);
      return res.status(500).json({ success: false, message: "Unable to update status" });
    }
  },

  remove: async (req, res) => {
    try {
      const deleted = await ActivityComplaintType.findOneAndDelete({ _id: req.params.id, school: toId(req.user.schoolId) });
      if (!deleted) return res.status(404).json({ success: false, message: "Complaint type not found" });
      return res.json({ success: true, message: "Complaint type deleted" });
    } catch (err) {
      console.error("remove complaintType:", err);
      return res.status(500).json({ success: false, message: "Unable to delete complaint type" });
    }
  },
};
