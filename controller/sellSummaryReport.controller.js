const mongoose = require("mongoose");
const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const InventoryResource = require("../model/inventoryResource.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const { sortByRollAsc } = require("../utils/studentRollSort");
const HumanResource = require("../model/humanResource.model");

const schoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

function formatDateDMY(d) {
  if (!d) return "";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const yyyy = dt.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

module.exports = {
  getOptions: async (req, res) => {
    try {
      const school = schoolId(req);

      const [
        schoolDoc,
        classes,
        sectionDocs,
        admSections,
        paymentMethodConfigs,
        sellDocs,
        staffDocs,
      ] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image owner_name").lean(),
        ClassModel.find({ school }).select("_id class_text class_num").sort({ class_num: 1, class_text: 1 }).lean(),
        Section.find({ school, active: { $ne: false } }).select("name").sort({ position: 1, name: 1 }).lean(),
        StudentAdmission.distinct("section", { school, section: { $nin: ["", null] } }),
        MasterConfiguration.find({ school, module: "payment-method", active: { $ne: false } }).lean(),
        InventoryResource.find({ school, resource: "sell" }).select("data").lean(),
        HumanResource.find({ school }).select("name data").lean(),
      ]);

      const sections = [
        ...new Set([
          ...sectionDocs.map((s) => String(s.name || "").trim()).filter(Boolean),
          ...admSections.map((s) => String(s || "").trim()).filter(Boolean),
        ]),
      ].sort((a, b) => a.localeCompare(b));

      const sellModes = sellDocs
        .map((r) => String(r.data?.paymentMode || r.data?.paymentMethod || "").trim())
        .filter(Boolean);

      const paymentMethods = [
        ...new Set([
          ...paymentMethodConfigs.map((c) => String(c.name || c.data?.name || "").trim()).filter(Boolean),
          ...sellModes,
        ]),
      ].sort((a, b) => a.localeCompare(b));

      const sellCreators = sellDocs
        .map((r) => String(r.data?.billedBy || r.data?.createdByName || "").trim())
        .filter(Boolean);

      const staffNames = staffDocs
        .map((st) => {
          const code = st.data?.employeeId || st.data?.empId || "";
          const nm = st.name || st.data?.name || "";
          return code && nm ? `${code}|${nm}` : nm;
        })
        .filter(Boolean);

      const ownerEntry = schoolDoc?.owner_name
        ? `OWNER|${String(schoolDoc.owner_name).trim().toUpperCase()}`
        : "";
      const createdByList = [
        ...new Set([ownerEntry, ...sellCreators, ...staffNames].filter(Boolean)),
      ];

      return res.json({
        success: true,
        data: {
          schoolInfo: schoolDoc || {},
          classes: classes.map((c) => ({ _id: String(c._id), label: c.class_text })),
          sections,
          paymentMethods,
          createdByList,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load sell summary report options",
        error: error.message,
      });
    }
  },

  searchReport: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        startDate = "",
        endDate = "",
        classId = "",
        section = "",
        balanceMin = "",
        paymentMethod = "",
        createdBy = "",
      } = req.query || {};

      const toList = (val) =>
        String(val || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

      const classIdList = toList(classId).filter((id) => mongoose.Types.ObjectId.isValid(id));
      const sectionList = toList(section).map((s) => s.toLowerCase());
      const methodFilter = String(paymentMethod || "").trim().toLowerCase();
      const creatorFilter = String(createdBy || "").trim().toLowerCase();
      const hasMin = balanceMin !== "" && Number.isFinite(Number(balanceMin));
      const minBal = hasMin ? Number(balanceMin) : null;

      let targetClassNames = [];
      if (classIdList.length) {
        const clsDocs = await ClassModel.find({ _id: { $in: classIdList }, school }).select("class_text").lean();
        targetClassNames = clsDocs.map((c) => String(c.class_text || "").trim().toLowerCase()).filter(Boolean);
      }

      const sellDocs = await InventoryResource.find({ school, resource: "sell" })
        .sort({ createdAt: -1 })
        .lean();

      const fromTime = startDate ? new Date(`${startDate}T00:00:00.000Z`).getTime() : null;
      const toTime = endDate ? new Date(`${endDate}T23:59:59.999Z`).getTime() : null;

      const admNos = [
        ...new Set(sellDocs.map((r) => String(r.data?.admissionNo || "").trim()).filter(Boolean)),
      ];
      const admDocs = admNos.length
        ? await StudentAdmission.find({ school, admissionNo: { $in: admNos } })
            .select("admissionNo username rollNumber fatherName mobileNumber smsNumber")
            .lean()
        : [];
      const admByNo = new Map(admDocs.map((a) => [String(a.admissionNo), a]));

      let totalSell = 0;
      let paymentReceived = 0;
      let totalBalance = 0;
      const rows = [];

      for (const doc of sellDocs) {
        const d = doc.data || {};
        const dt = new Date(d.date || doc.createdAt);
        const dtMs = dt.getTime();
        if (fromTime && !Number.isNaN(dtMs) && dtMs < fromTime) continue;
        if (toTime && !Number.isNaN(dtMs) && dtMs > toTime) continue;

        const clsName = String(d.className || d.class || "").trim();
        const secName = String(d.section || "").trim();
        if (targetClassNames.length && !targetClassNames.includes(clsName.toLowerCase())) continue;
        if (sectionList.length && !sectionList.includes(secName.toLowerCase())) continue;

        const pMode = String(d.paymentMode || d.paymentMethod || "Cash").trim();
        if (methodFilter) {
          const pLower = pMode.toLowerCase();
          if (methodFilter === "online") {
            if (!["upi", "bank transfer", "card", "online"].includes(pLower)) continue;
          } else if (pLower !== methodFilter) {
            continue;
          }
        }

        const billedBy = String(d.billedBy || d.createdByName || "ADMIN").trim();
        if (creatorFilter) {
          const bLower = billedBy.toLowerCase();
          if (!bLower.includes(creatorFilter) && !creatorFilter.includes(bLower)) continue;
        }

        const total = Number(d.totalAmount ?? d.grandTotal ?? d.total ?? 0);
        const totalPaid = Number(d.paidAmount ?? d.amountPaid ?? 0);
        const balance =
          d.balance !== undefined ? Math.max(0, Number(d.balance)) : Math.max(0, total - totalPaid);

        if (hasMin && balance < minBal) continue;

        const adm = admByNo.get(String(d.admissionNo || ""));

        totalSell += total;
        paymentReceived += totalPaid;
        totalBalance += balance;

        rows.push({
          _id: String(doc._id),
          studentId: d.studentId ? String(d.studentId) : adm?._id ? String(adm._id) : "",
          invoice: d.invoiceNo || d.billNo || String(doc._id).slice(-4),
          date: formatDateDMY(d.date || doc.createdAt),
          username: d.username || adm?.username || "",
          name: d.studentName || d.buyerName || "",
          className: clsName,
          section: secName,
          rollNo: d.rollNumber || d.rollNo || adm?.rollNumber || "",
          admNo: d.admissionNo || "",
          contact: d.contact || d.phone || adm?.mobileNumber || adm?.smsNumber || "",
          fatherName: d.fatherName || adm?.fatherName || "",
          billedBy,
          total,
          totalPaid,
          balance,
        });
      }

      return res.json({
        success: true,
        data: {
          summary: {
            totalSell,
            paymentReceived,
            totalBalance,
          },
          records: sortByRollAsc(rows),
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load sell summary report",
        error: error.message,
      });
    }
  },
};
