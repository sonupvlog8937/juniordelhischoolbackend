const ActivityVisitorPurpose = require("../../model/schoolActivity/visitorPurpose.model");
const { toId } = require("../../utils/schoolActivityHelpers");

module.exports = {
  getAll: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const { status } = req.query;
      const filter = { school: toId(schoolId) };
      if (status && status !== "all") filter.status = status;

      const [data, active] = await Promise.all([
        ActivityVisitorPurpose.find(filter).sort({ purpose: 1 }),
        ActivityVisitorPurpose.find({ school: toId(schoolId), status: "Active" }).select("purpose").lean(),
      ]);

      return res.json({
        success: true,
        data,
        options: active.map((a) => a.purpose),
      });
    } catch (err) {
      console.error("getAll visitorPurposes:", err);
      return res.status(500).json({ success: false, message: "Unable to fetch visitor purposes" });
    }
  },

  create: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const { purpose, description, status } = req.body;

      if (!purpose?.trim())
        return res.status(400).json({ success: false, message: "Purpose is required" });

      const exists = await ActivityVisitorPurpose.findOne({ school: toId(schoolId), purpose: purpose.trim() });
      if (exists)
        return res.status(400).json({ success: false, message: "Purpose with this name already exists" });

      const doc = await ActivityVisitorPurpose.create({
        school: schoolId,
        purpose: purpose.trim(),
        description: description?.trim() || "",
        status: status || "Active",
      });
      return res.status(201).json({ success: true, message: "Visitor purpose created", data: doc });
    } catch (err) {
      console.error("create visitorPurpose:", err);
      return res.status(500).json({ success: false, message: "Unable to create visitor purpose" });
    }
  },

  update: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const { purpose, description, status } = req.body;

      if (purpose?.trim()) {
        const dup = await ActivityVisitorPurpose.findOne({
          school: toId(schoolId),
          purpose: purpose.trim(),
          _id: { $ne: req.params.id },
        });
        if (dup)
          return res.status(400).json({ success: false, message: "Purpose with this name already exists" });
      }

      const updated = await ActivityVisitorPurpose.findOneAndUpdate(
        { _id: req.params.id, school: toId(schoolId) },
        {
          ...(purpose !== undefined && { purpose: purpose.trim() }),
          ...(description !== undefined && { description: description.trim() }),
          ...(status && { status }),
        },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Visitor purpose not found" });
      return res.json({ success: true, message: "Visitor purpose updated", data: updated });
    } catch (err) {
      console.error("update visitorPurpose:", err);
      return res.status(500).json({ success: false, message: "Unable to update visitor purpose" });
    }
  },

  updateStatus: async (req, res) => {
    try {
      const { status } = req.body;
      if (!["Active", "Inactive"].includes(status))
        return res.status(400).json({ success: false, message: "Invalid status" });

      const updated = await ActivityVisitorPurpose.findOneAndUpdate(
        { _id: req.params.id, school: toId(req.user.schoolId) },
        { status },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Visitor purpose not found" });
      return res.json({ success: true, message: "Status updated", data: updated });
    } catch (err) {
      console.error("updateStatus visitorPurpose:", err);
      return res.status(500).json({ success: false, message: "Unable to update status" });
    }
  },

  remove: async (req, res) => {
    try {
      const deleted = await ActivityVisitorPurpose.findOneAndDelete({ _id: req.params.id, school: toId(req.user.schoolId) });
      if (!deleted) return res.status(404).json({ success: false, message: "Visitor purpose not found" });
      return res.json({ success: true, message: "Visitor purpose deleted" });
    } catch (err) {
      console.error("remove visitorPurpose:", err);
      return res.status(500).json({ success: false, message: "Unable to delete visitor purpose" });
    }
  },
};
