const School = require("../model/role/school.model");
const Communication = require("../model/communication.model");
const TransportResource = require("../model/transportResource.model");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const formatDateDMY = (d) => {
  if (!d) return "-";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d);
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const yyyy = dt.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
};

const getMessageReport = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const startDate = String(req.query?.startDate || "").trim();
    const endDate = String(req.query?.endDate || "").trim();

    const dateFilter = {};
    if (startDate) {
      const s = new Date(`${startDate}T00:00:00.000Z`);
      if (!Number.isNaN(s.getTime())) dateFilter.$gte = s;
    }
    if (endDate) {
      const e = new Date(`${endDate}T23:59:59.999Z`);
      if (!Number.isNaN(e.getTime())) dateFilter.$lte = e;
    }

    const commQuery = { school };
    const transportSmsQuery = { school, resource: "route-student-sms" };
    if (Object.keys(dateFilter).length > 0) {
      commQuery.createdAt = dateFilter;
      transportSmsQuery.createdAt = dateFilter;
    }

    const [schoolDoc, commDocs, transportSmsDocs] = await Promise.all([
      School.findById(school).select("school_name address phone email school_image").lean(),
      Communication.find(commQuery).sort({ createdAt: -1 }).lean(),
      TransportResource.find(transportSmsQuery).sort({ createdAt: -1 }).lean(),
    ]);

    const rows = [];

    const pushDoc = (doc) => {
      const d = doc.data || {};
      const msg = String(
        d.message || d.smsText || d.body || d.text || d.content || d.title || ""
      ).trim();
      const phoneRaw =
        d.phoneNumber ||
        d.phone ||
        d.mobileNumber ||
        d.contact ||
        d.to ||
        (Array.isArray(d.recipients)
          ? d.recipients.map((r) => (typeof r === "object" ? r.phone || r.mobile || r.contact : r)).filter(Boolean).join(", ")
          : d.recipients || "");
      const st = String(
        d.deliveryStatus || d.smsStatus || d.status || doc.status || "Sent"
      ).trim();

      rows.push({
        _id: String(doc._id),
        date: formatDateDMY(d.date || doc.createdAt),
        rawTime: new Date(d.date || doc.createdAt).getTime() || 0,
        message: msg || "-",
        status: st || "-",
        phoneNumber: String(phoneRaw || "-"),
      });
    };

    for (const doc of commDocs) pushDoc(doc);
    for (const doc of transportSmsDocs) pushDoc(doc);

    rows.sort((a, b) => b.rawTime - a.rawTime);

    return res.json({
      success: true,
      data: rows.map(({ rawTime, ...rest }) => rest),
      schoolInfo: schoolDoc || {},
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load message report",
      error: error.message,
    });
  }
};

module.exports = {
  getMessageReport,
};
