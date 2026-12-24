const ActivityPostal = require("../../model/schoolActivity/postal.model");
const { toId, parsePagination, paginationMeta } = require("../../utils/schoolActivityHelpers");

module.exports = {
  getAll: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const {
        type = "all", fromTitle = "all", toTitle = "all", referenceNo = "", status = "all",
        from = "", to = "",
        search = "", page = 1, limit = 1000,
      } = req.query;
      const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit });

      const filter = { school: schoolId };
      if (type !== "all") filter.type = type;
      if (fromTitle !== "all" && fromTitle.trim()) filter.fromTitle = { $regex: fromTitle, $options: "i" };
      if (toTitle !== "all" && toTitle.trim()) filter.toTitle = { $regex: toTitle, $options: "i" };
      if (referenceNo && referenceNo.trim()) filter.referenceNo = { $regex: referenceNo.trim(), $options: "i" };
      if (status !== "all") filter.status = status;
      if (from) filter.date = { ...(filter.date || {}), $gte: new Date(from) };
      if (to) {
        const end = new Date(to);
        end.setHours(23, 59, 59, 999);
        filter.date = { ...(filter.date || {}), $lte: end };
      }

      if (search.trim()) {
        const rx = { $regex: search.trim(), $options: "i" };
        filter.$or = [
          { fromTitle: rx }, { toTitle: rx }, { referenceNo: rx }, { note: rx },
          ...(isNaN(Number(search)) ? [] : [{ postalNo: Number(search) }]),
        ];
      }

      const [data, total, received, sent] = await Promise.all([
        ActivityPostal.find(filter).sort({ postalNo: -1 }).skip(skip).limit(safeLimit),
        ActivityPostal.countDocuments(filter),
        ActivityPostal.countDocuments({ school: schoolId, type: "Received" }),
        ActivityPostal.countDocuments({ school: schoolId, type: "Sent" }),
      ]);

      const postalTypes = ActivityPostal.schema.path("type")?.enumValues || [];

      return res.json({
        success: true,
        data,
        stats: { total, received, sent, postalTypes },
        pagination: paginationMeta(total, safePage, safeLimit),
      });
    } catch (err) {
      console.error("getAll postal:", err);
      return res.status(500).json({ success: false, message: "Unable to fetch postal records" });
    }
  },

  create: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const { type, fromTitle, toTitle, referenceNo, note, date, status } = req.body;

      if (!["Received", "Sent"].includes(type))
        return res.status(400).json({ success: false, message: "Type must be Received or Sent" });
      if (!fromTitle?.trim())
        return res.status(400).json({ success: false, message: "From title is required" });
      if (!toTitle?.trim())
        return res.status(400).json({ success: false, message: "To title is required" });

      const doc = await ActivityPostal.create({
        school: schoolId,
        type,
        fromTitle: fromTitle.trim(),
        toTitle: toTitle.trim(),
        referenceNo: referenceNo?.trim() || "",
        note: note?.trim() || "",
        date: date ? new Date(date) : new Date(),
        status: status || "Active",
      });
      return res.status(201).json({ success: true, message: "Postal record created", data: doc });
    } catch (err) {
      console.error("create postal:", err);
      return res.status(500).json({ success: false, message: "Unable to create postal record" });
    }
  },

  update: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const b = req.body;
      const updated = await ActivityPostal.findOneAndUpdate(
        { _id: req.params.id, school: schoolId },
        {
          ...(b.type && { type: b.type }),
          ...(b.fromTitle !== undefined && { fromTitle: b.fromTitle.trim() }),
          ...(b.toTitle !== undefined && { toTitle: b.toTitle.trim() }),
          ...(b.referenceNo !== undefined && { referenceNo: b.referenceNo.trim() }),
          ...(b.note !== undefined && { note: b.note.trim() }),
          ...(b.date && { date: new Date(b.date) }),
          ...(b.status && { status: b.status }),
        },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Postal record not found" });
      return res.json({ success: true, message: "Postal record updated", data: updated });
    } catch (err) {
      console.error("update postal:", err);
      return res.status(500).json({ success: false, message: "Unable to update postal record" });
    }
  },

  remove: async (req, res) => {
    try {
      const deleted = await ActivityPostal.findOneAndDelete({ _id: req.params.id, school: toId(req.user.schoolId) });
      if (!deleted) return res.status(404).json({ success: false, message: "Postal record not found" });
      return res.json({ success: true, message: "Postal record deleted" });
    } catch (err) {
      console.error("remove postal:", err);
      return res.status(500).json({ success: false, message: "Unable to delete postal record" });
    }
  },
};
