const ActivityVisitorBook = require("../../model/schoolActivity/visitorsBook.model");
const ActivityVisitorPurpose = require("../../model/schoolActivity/visitorPurpose.model");
const School = require("../../model/role/school.model");
const { toId, parsePagination, paginationMeta } = require("../../utils/schoolActivityHelpers");

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const endOfDay = (d) => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; };

// Returns { $gte, $lte } date range for period filter, or null
const periodRange = (period, dateParam) => {
  const now = new Date();
  if (period === "today" || dateParam) {
    const d = dateParam ? new Date(dateParam) : now;
    return { $gte: startOfDay(d), $lte: endOfDay(d) };
  }
  if (period === "yesterday") {
    const d = new Date(now); d.setDate(d.getDate() - 1);
    return { $gte: startOfDay(d), $lte: endOfDay(d) };
  }
  if (period === "thisWeek") {
    const d = new Date(now); d.setDate(d.getDate() - d.getDay()); // Sunday start
    return { $gte: startOfDay(d), $lte: endOfDay(now) };
  }
  if (period === "thisMonth") {
    return { $gte: new Date(now.getFullYear(), now.getMonth(), 1), $lte: endOfDay(now) };
  }
  return null; // "all"
};

module.exports = {
  getAll: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const {
        period = "all", date = "", from = "", to = "", visitorType = "all", purpose = "all",
        status = "all", search = "", page = 1, limit = 1000,
      } = req.query;
      const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit });

      const filter = { school: schoolId };
      if (from || to) {
        filter.date = {};
        if (from) filter.date.$gte = startOfDay(new Date(from));
        if (to) filter.date.$lte = endOfDay(new Date(to));
      } else {
        const range = periodRange(period, date);
        if (range) filter.date = range;
      }
      if (visitorType !== "all") filter.visitorType = visitorType;
      if (purpose !== "all") filter.purpose = purpose;
      if (status !== "all") filter.status = status;

      if (search.trim()) {
        const rx = { $regex: search.trim(), $options: "i" };
        filter.$or = [
          { name: rx }, { phone: rx },
          ...(isNaN(Number(search)) ? [] : [{ visitorNo: Number(search) }]),
        ];
      }

      const todayRange = { $gte: startOfDay(new Date()), $lte: endOfDay(new Date()) };

      const [data, total, inCount, outCount, today, purposeDocs] = await Promise.all([
        ActivityVisitorBook.find(filter).sort({ visitorNo: -1 }).skip(skip).limit(safeLimit),
        ActivityVisitorBook.countDocuments(filter),
        ActivityVisitorBook.countDocuments({ school: schoolId, status: "In" }),
        ActivityVisitorBook.countDocuments({ school: schoolId, status: "Out" }),
        ActivityVisitorBook.countDocuments({ school: schoolId, date: todayRange }),
        ActivityVisitorPurpose.find({ school: schoolId, status: "Active" }).sort({ purpose: 1 }).select("purpose").lean(),
      ]);

      const visitorTypes = ["Parent", "Vendor", "Guest", "Interview Candidate", "Other"];
      const purposes = [...new Set(purposeDocs.map((p) => p.purpose).filter(Boolean))];

      return res.json({
        success: true,
        data,
        stats: { total, in: inCount, out: outCount, today, visitorTypes, purposes },
        pagination: paginationMeta(total, safePage, safeLimit),
      });
    } catch (err) {
      console.error("getAll visitorsBook:", err);
      return res.status(500).json({ success: false, message: "Unable to fetch visitors" });
    }
  },

  create: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const {
        name, phone, visitorType, numberOfPersons, purpose,
        meetingWith, inTime, outTime, vehicleNumber, note,
      } = req.body;

      if (!name?.trim())
        return res.status(400).json({ success: false, message: "Visitor name is required" });
      if (!purpose?.trim())
        return res.status(400).json({ success: false, message: "Purpose is required" });

      const doc = await ActivityVisitorBook.create({
        school: schoolId,
        name: name.trim(),
        phone: phone?.trim() || "",
        visitorType: visitorType || "Guest",
        numberOfPersons: Number(numberOfPersons) || 1,
        purpose: purpose.trim(),
        meetingWith: meetingWith?.trim() || "",
        inTime: inTime ? new Date(inTime) : new Date(),
        outTime: outTime ? new Date(outTime) : null,
        vehicleNumber: vehicleNumber?.trim() || "",
        note: note?.trim() || "",
      });
      return res.status(201).json({ success: true, message: "Visitor checked in", data: doc });
    } catch (err) {
      console.error("create visitorsBook:", err);
      return res.status(500).json({ success: false, message: "Unable to check in visitor" });
    }
  },

  update: async (req, res) => {
    try {
      const schoolId = toId(req.user.schoolId);
      const b = req.body;
      const updated = await ActivityVisitorBook.findOneAndUpdate(
        { _id: req.params.id, school: schoolId },
        {
          ...(b.name !== undefined && { name: b.name.trim() }),
          ...(b.phone !== undefined && { phone: b.phone.trim() }),
          ...(b.visitorType && { visitorType: b.visitorType }),
          ...(b.numberOfPersons !== undefined && { numberOfPersons: Number(b.numberOfPersons) || 1 }),
          ...(b.purpose !== undefined && { purpose: b.purpose.trim() }),
          ...(b.meetingWith !== undefined && { meetingWith: b.meetingWith.trim() }),
          ...(b.inTime && { inTime: new Date(b.inTime) }),
          ...(b.outTime !== undefined && { outTime: b.outTime ? new Date(b.outTime) : null }),
          ...(b.vehicleNumber !== undefined && { vehicleNumber: b.vehicleNumber.trim() }),
          ...(b.note !== undefined && { note: b.note.trim() }),
          ...(b.status && { status: b.status }),
        },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Visitor record not found" });
      return res.json({ success: true, message: "Visitor record updated", data: updated });
    } catch (err) {
      console.error("update visitorsBook:", err);
      return res.status(500).json({ success: false, message: "Unable to update visitor record" });
    }
  },

  checkout: async (req, res) => {
    try {
      const updated = await ActivityVisitorBook.findOneAndUpdate(
        { _id: req.params.id, school: toId(req.user.schoolId) },
        { outTime: new Date(), status: "Out" },
        { new: true }
      );
      if (!updated) return res.status(404).json({ success: false, message: "Visitor record not found" });
      return res.json({ success: true, message: "Visitor checked out", data: updated });
    } catch (err) {
      console.error("checkout visitorsBook:", err);
      return res.status(500).json({ success: false, message: "Unable to check out visitor" });
    }
  },

  remove: async (req, res) => {
    try {
      const deleted = await ActivityVisitorBook.findOneAndDelete({ _id: req.params.id, school: toId(req.user.schoolId) });
      if (!deleted) return res.status(404).json({ success: false, message: "Visitor record not found" });
      return res.json({ success: true, message: "Visitor record deleted" });
    } catch (err) {
      console.error("remove visitorsBook:", err);
      return res.status(500).json({ success: false, message: "Unable to delete visitor record" });
    }
  },

  // GET /qr — public check-in URL + school name for QR code
  getQrInfo: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const school = await School.findById(schoolId).select("school_name name").lean();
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
          checkinUrl: `${baseUrl.replace(/\/$/, "")}/visitor-checkin?school=${schoolId}`,
          schoolName: school.school_name || school.name || "",
        },
      });
    } catch (err) {
      console.error("getQrInfo visitorsBook:", err);
      return res.status(500).json({ success: false, message: "Unable to generate QR info" });
    }
  },
};
