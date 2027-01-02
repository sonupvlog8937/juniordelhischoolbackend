const mongoose = require("mongoose");
const School = require("../model/role/school.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const { sortByRollAsc } = require("../utils/studentRollSort");
const StudentFeeReceipt = require("../model/studentFee/studentFeeReceipt.model");
const LegacyFeePayment = require("../model/feeCollections/feePayment.model");
const HumanResource = require("../model/humanResource.model");

const schoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

function formatYMD(d) {
  if (!d) return "";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toISOString().split("T")[0];
}

module.exports = {
  getOptions: async (req, res) => {
    try {
      const school = schoolId(req);

      const [schoolDoc, receiptCollectors, legacyCollectors, revertedByList, staffDocs] =
        await Promise.all([
          School.findById(school).select("school_name address phone email school_image owner_name").lean(),
          StudentFeeReceipt.distinct("collectedByUser", { school, collectedByUser: { $nin: ["", null] } }),
          LegacyFeePayment.distinct("collectedByName", { school, collectedByName: { $nin: ["", null] } }),
          LegacyFeePayment.distinct("revertedByName", { school, revertedByName: { $nin: ["", null] } }),
          HumanResource.find({ school }).select("name data").lean(),
        ]);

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
        ...new Set(
          [
            ownerEntry,
            ...receiptCollectors.map((c) => String(c || "").trim()).filter(Boolean),
            ...legacyCollectors.map((c) => String(c || "").trim()).filter(Boolean),
            ...revertedByList.map((c) => String(c || "").trim()).filter(Boolean),
            ...staffNames,
          ].filter(Boolean)
        ),
      ];

      return res.json({
        success: true,
        data: {
          schoolInfo: schoolDoc || {},
          createdByList,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load deleted fee receipt report options",
        error: error.message,
      });
    }
  },

  searchReport: async (req, res) => {
    try {
      const school = schoolId(req);
      const { startDate = "", endDate = "", createdBy = "" } = req.query || {};

      const creatorFilter = String(createdBy || "").trim().toLowerCase();
      const dateFilter = {};
      if (startDate) {
        const from = new Date(`${startDate}T00:00:00.000Z`);
        if (!Number.isNaN(from.getTime())) dateFilter.$gte = from;
      }
      if (endDate) {
        const to = new Date(`${endDate}T23:59:59.999Z`);
        if (!Number.isNaN(to.getTime())) dateFilter.$lte = to;
      }

      const receiptQuery = { school, status: "Cancelled" };
      if (Object.keys(dateFilter).length) receiptQuery.datePaid = dateFilter;

      const legacyQuery = { school, isReverted: true };
      if (Object.keys(dateFilter).length) legacyQuery.paymentDate = dateFilter;

      const [cancelledReceipts, revertedPayments] = await Promise.all([
        StudentFeeReceipt.find(receiptQuery).sort({ updatedAt: -1, datePaid: -1 }).lean(),
        LegacyFeePayment.find(legacyQuery)
          .populate({
            path: "student",
            select: "firstName lastName admissionNo rollNumber section mobileNumber smsNumber class",
            populate: { path: "class", select: "class_text" },
          })
          .sort({ revertedAt: -1, paymentDate: -1 })
          .lean(),
      ]);

      const studentIds = [
        ...new Set(
          cancelledReceipts
            .map((r) => r.studentId)
            .filter((id) => id && mongoose.Types.ObjectId.isValid(id))
            .map(String)
        ),
      ];

      const admDocs = studentIds.length
        ? await StudentAdmission.find({ _id: { $in: studentIds }, school })
            .populate("class", "class_text")
            .select("_id admissionNo rollNumber firstName lastName class section mobileNumber smsNumber")
            .lean()
        : [];
      const admById = new Map(admDocs.map((a) => [String(a._id), a]));

      const rows = [];

      for (const r of cancelledReceipts) {
        const deletedBy = r.collectedByUser || "ADMIN";
        if (creatorFilter) {
          const dLower = deletedBy.toLowerCase();
          if (!dLower.includes(creatorFilter) && !creatorFilter.includes(dLower)) continue;
        }

        const adm = admById.get(String(r.studentId));
        const allocations = Array.isArray(r.allocations) ? r.allocations : [];
        const feeDetails = allocations.length
          ? allocations
              .map((a) => `${a.term || ""}-${a.groupName || ""}- ${a.paidAmount ?? 0}`)
              .join(",") + ","
          : "";

        rows.push({
          _id: String(r._id),
          studentId: r.studentId ? String(r.studentId) : adm?._id ? String(adm._id) : "",
          receiptNo: r.receiptNo || "",
          date: formatYMD(r.datePaid || r.createdAt),
          studentName:
            r.studentName ||
            [adm?.firstName, adm?.lastName].filter(Boolean).join(" ").trim() ||
            "Student",
          className: r.className || adm?.class?.class_text || "",
          section: r.section || adm?.section || "",
          rollNo: adm?.rollNumber || "",
          admissionNo: r.admissionNo || adm?.admissionNo || "",
          contactNo: adm?.mobileNumber || adm?.smsNumber || "",
          paymentMode: r.paymentMode || "Cash",
          deletedBy,
          feeDetails,
          reason: r.remarks || "",
          amount: Number(r.amountPaid || 0),
        });
      }

      for (const lp of revertedPayments) {
        const deletedBy = lp.revertedByName || lp.collectedByName || "ADMIN";
        if (creatorFilter) {
          const dLower = deletedBy.toLowerCase();
          if (!dLower.includes(creatorFilter) && !creatorFilter.includes(dLower)) continue;
        }
        const st = lp.student || {};

        rows.push({
          _id: String(lp._id),
          studentId: st._id ? String(st._id) : "",
          receiptNo: lp.receiptNumber || lp.paymentId || "",
          date: formatYMD(lp.paymentDate || lp.createdAt),
          studentName: [st.firstName, st.lastName].filter(Boolean).join(" ").trim() || "Student",
          className: st.class?.class_text || "",
          section: st.section || "",
          rollNo: st.rollNumber || "",
          admissionNo: st.admissionNo || "",
          contactNo: st.mobileNumber || st.smsNumber || "",
          paymentMode: lp.paymentMode || "Cash",
          deletedBy,
          feeDetails: lp.note || "",
          reason: lp.note || "",
          amount: Number(lp.amount || 0),
        });
      }

      return res.json({
        success: true,
        data: {
          records: sortByRollAsc(rows),
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load deleted fee receipt report",
        error: error.message,
      });
    }
  },
};
