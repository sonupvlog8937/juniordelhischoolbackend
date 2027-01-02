const mongoose = require("mongoose");
const ReportDownload = require("../model/reportDownload.model");
const School = require("../model/role/school.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const ActivityComplaintBook = require("../model/schoolActivity/complaintBook.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const StudentFeeReceipt = require("../model/studentFee/studentFeeReceipt.model");
const { sortByRollAsc } = require("../utils/studentRollSort");
const LegacyFeePayment = require("../model/feeCollections/feePayment.model");
const {
  pickCurrentSessionFromConfigs,
  resolveSchoolCurrentSession: resolveCurrentSessionFromModel,
} = require("../utils/academicSession");

const REPORT_TYPES = {
  "complaint-book": "Complaint Book",
  "fee-collected": "Fee Collected Report",
  "fee-receipt-wise": "Fee Receipt-wise Report",
  "student-list": "Student List (session-wise)",
};

const VALID_STATUS_FILTERS = ["currentlystudying", "dropout", "passout"];

const schoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

function escapeCsv(val) {
  if (val === null || val === undefined) return "";
  const str = String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(headers, rows) {
  const lines = [headers.map(escapeCsv).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCsv).join(","));
  }
  return lines.join("\r\n");
}

function formatDate(d) {
  if (!d) return "";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toISOString().split("T")[0];
}

function formatDateTime(d) {
  if (!d) return "";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleString("en-US");
}

function matchesStudentStatus(rawStatus, selectedStatuses) {
  if (!Array.isArray(selectedStatuses) || selectedStatuses.length === 0) return true;
  const normalized = String(rawStatus || "").trim().toLowerCase().replace(/\s+/g, "");
  return selectedStatuses.some((sel) => {
    const target = String(sel || "").trim().toLowerCase();
    if (target === "currentlystudying") {
      return !normalized || normalized === "currentlystudying" || normalized === "active" || (!normalized.includes("dropout") && !normalized.includes("graduated") && !normalized.includes("passout"));
    }
    if (target === "dropout") {
      return normalized === "dropout" || normalized.includes("drop");
    }
    if (target === "passout" || target === "graduated") {
      return normalized === "graduated" || normalized === "passout" || normalized.includes("grad") || normalized.includes("pass");
    }
    return normalized === target;
  });
}

function buildDateRange(startDate, endDate) {
  const range = {};
  if (startDate) {
    const from = new Date(`${startDate}T00:00:00.000Z`);
    if (!Number.isNaN(from.getTime())) range.$gte = from;
  }
  if (endDate) {
    const to = new Date(`${endDate}T23:59:59.999Z`);
    if (!Number.isNaN(to.getTime())) range.$lte = to;
  }
  return Object.keys(range).length ? range : null;
}

async function generateComplaintBookCsv(job) {
  const query = { school: job.school };
  if (job.resolvedSession && job.session !== "All") {
    query.$or = [{ session: job.resolvedSession }, { session: "" }, { session: { $exists: false } }];
  }
  const dateRange = buildDateRange(job.startDate, job.endDate);
  if (dateRange) {
    query.date = dateRange;
  }

  const docs = await ActivityComplaintBook.find(query).sort({ date: -1, complaintNo: -1 }).lean();
  const headers = [
    "Complaint No",
    "Date",
    "Name",
    "Phone",
    "Grade",
    "Section",
    "Complaint Type",
    "Priority",
    "Action Status",
    "Status",
    "Assigned To",
    "Message",
    "Note",
    "Session",
  ];
  const rows = docs.map((d) => [
    d.complaintNo ?? "",
    formatDate(d.date || d.createdAt),
    d.name || "",
    d.phone || "",
    d.grade || "",
    d.section || "",
    d.complaintType || "",
    d.priority || "",
    d.actionStatus || "",
    d.status || "",
    d.assignedTo || "",
    d.message || "",
    d.note || "",
    d.session || "",
  ]);

  return { csv: toCsv(headers, rows), count: rows.length };
}

async function generateStudentListCsv(job) {
  const query = { school: job.school };
  if (job.resolvedSession && job.session !== "All") {
    query.$or = [
      { admissionSession: job.resolvedSession },
      { admissionSession: "" },
      { admissionSession: { $exists: false } },
    ];
  }

  const docs = await StudentAdmission.find(query)
    .populate("class", "class_text")
    .lean();

  const filtered = sortByRollAsc(docs.filter((s) => matchesStudentStatus(s.studentStatus, job.studentStatus)));

  const headers = [
    "Admission No",
    "Roll No",
    "Student Name",
    "Class",
    "Section",
    "Session",
    "Student Status",
    "Gender",
    "Date of Birth",
    "Father Name",
    "Mother Name",
    "Mobile Number",
    "Email",
    "Admission Date",
    "Category",
    "Address",
  ];

  const rows = filtered.map((s) => [
    s.admissionNo || "",
    s.rollNumber || "",
    [s.firstName, s.lastName].filter(Boolean).join(" "),
    s.class?.class_text || "",
    s.section || "",
    s.admissionSession || job.resolvedSession || "",
    s.studentStatus || "CURRENTLY STUDYING",
    s.gender || "",
    formatDate(s.dateOfBirth),
    s.fatherName || "",
    s.motherName || "",
    s.mobileNumber || s.smsNumber || "",
    s.email || "",
    formatDate(s.admissionDate),
    s.category || "",
    s.address || "",
  ]);

  return { csv: toCsv(headers, rows), count: rows.length };
}

async function fetchCombinedFeeRows(job) {
  const dateRange = buildDateRange(job.startDate, job.endDate);
  const receiptQuery = { school: job.school, status: "Active" };
  if (job.resolvedSession && job.session !== "All") {
    receiptQuery.session = job.resolvedSession;
  }
  if (dateRange) {
    receiptQuery.datePaid = dateRange;
  }

  const legacyQuery = { school: job.school, isReverted: { $ne: true } };
  if (dateRange) {
    legacyQuery.paymentDate = dateRange;
  }

  const [receipts, legacyPayments] = await Promise.all([
    StudentFeeReceipt.find(receiptQuery).sort({ datePaid: -1, createdAt: -1 }).lean(),
    LegacyFeePayment.find(legacyQuery)
      .populate({
        path: "student",
        select: "firstName lastName admissionNo rollNumber section studentStatus class admissionSession",
        populate: { path: "class", select: "class_text" },
      })
      .sort({ paymentDate: -1, createdAt: -1 })
      .lean(),
  ]);

  const studentIds = [
    ...new Set(
      receipts
        .map((r) => (r.studentId && mongoose.Types.ObjectId.isValid(r.studentId) ? String(r.studentId) : null))
        .filter(Boolean)
    ),
  ];
  const admDocs = studentIds.length
    ? await StudentAdmission.find({ _id: { $in: studentIds }, school: job.school })
        .select("_id studentStatus admissionNo rollNumber")
        .lean()
    : [];
  const admMap = new Map(admDocs.map((a) => [String(a._id), a]));

  const seenReceipts = new Set();
  const combined = [];

  for (const r of receipts) {
    const rNo = String(r.receiptNo || "").trim();
    if (rNo) seenReceipts.add(rNo.toLowerCase());
    const adm = admMap.get(String(r.studentId));
    const stStatus = adm?.studentStatus || "CURRENTLY STUDYING";
    if (!matchesStudentStatus(stStatus, job.studentStatus)) continue;

    combined.push({
      receiptNo: rNo,
      datePaid: r.datePaid || r.createdAt,
      admissionNo: r.admissionNo || adm?.admissionNo || "",
      rollNo: r.rollNumber || r.rollNo || adm?.rollNumber || "",
      studentName: r.studentName || "",
      className: r.className || "",
      section: r.section || "",
      session: r.session || "",
      studentStatus: stStatus,
      paymentMode: r.paymentMode || "Cash",
      transactionId: r.transactionId || "",
      amountPaid: Number(r.amountPaid || 0),
      feeDiscount: Number(r.feeDiscount || 0),
      fineAmount: Number(r.fineAmount || 0),
      collectedBy: r.collectedByUser || "ADMIN",
      status: r.status || "Active",
      remarks: r.remarks || "",
      allocations: Array.isArray(r.allocations) ? r.allocations : [],
    });
  }

  for (const lp of legacyPayments) {
    const rNo = String(lp.receiptNumber || lp.paymentId || "").trim();
    if (rNo && seenReceipts.has(rNo.toLowerCase())) continue;
    const st = lp.student || {};
    if (job.resolvedSession && job.session !== "All" && st.admissionSession && st.admissionSession !== job.resolvedSession) {
      continue;
    }
    const stStatus = st.studentStatus || "CURRENTLY STUDYING";
    if (!matchesStudentStatus(stStatus, job.studentStatus)) continue;

    combined.push({
      receiptNo: rNo,
      datePaid: lp.paymentDate || lp.createdAt,
      admissionNo: st.admissionNo || "",
      rollNo: st.rollNumber || "",
      studentName: [st.firstName, st.lastName].filter(Boolean).join(" "),
      className: st.class?.class_text || "",
      section: st.section || "",
      session: st.admissionSession || job.resolvedSession || "",
      studentStatus: stStatus,
      paymentMode: lp.paymentMode || "Cash",
      transactionId: lp.paymentId || "",
      amountPaid: Number(lp.amount || 0),
      feeDiscount: Number(lp.discountAmount || 0),
      fineAmount: Number(lp.fineAmount || 0),
      collectedBy: lp.collectedByName || "ADMIN",
      status: "Active",
      remarks: lp.note || "",
      allocations: [],
    });
  }

  return sortByRollAsc(combined);
}

async function generateFeeCollectedCsv(job) {
  const combined = await fetchCombinedFeeRows(job);
  const headers = [
    "Receipt No",
    "Payment Date",
    "Admission No",
    "Roll No",
    "Student Name",
    "Class",
    "Section",
    "Session",
    "Student Status",
    "Payment Mode",
    "Amount Paid",
    "Discount",
    "Fine",
    "Total Collected",
    "Collected By",
    "Remarks",
  ];
  const rows = combined.map((item) => [
    item.receiptNo,
    formatDate(item.datePaid),
    item.admissionNo,
    item.rollNo || "",
    item.studentName,
    item.className,
    item.section,
    item.session,
    item.studentStatus,
    item.paymentMode,
    item.amountPaid,
    item.feeDiscount,
    item.fineAmount,
    item.amountPaid + item.fineAmount,
    item.collectedBy,
    item.remarks,
  ]);
  return { csv: toCsv(headers, rows), count: rows.length };
}

async function generateFeeReceiptWiseCsv(job) {
  const combined = await fetchCombinedFeeRows(job);
  const headers = [
    "Receipt No",
    "Date & Time",
    "Admission No",
    "Roll No",
    "Student Name",
    "Class",
    "Section",
    "Session",
    "Fee Heads / Terms",
    "Payment Mode",
    "Transaction ID",
    "Amount Paid",
    "Discount",
    "Fine",
    "Collected By",
    "Status",
    "Remarks",
  ];
  const rows = combined.map((item) => {
    const feeHeads = item.allocations.length
      ? item.allocations
          .map((a) => [a.groupName, a.term, a.paidAmount ? `(${a.paidAmount})` : ""].filter(Boolean).join(" "))
          .join(" | ")
      : "General Fee";
    return [
      item.receiptNo,
      formatDateTime(item.datePaid),
      item.admissionNo,
      item.rollNo || "",
      item.studentName,
      item.className,
      item.section,
      item.session,
      feeHeads,
      item.paymentMode,
      item.transactionId,
      item.amountPaid,
      item.feeDiscount,
      item.fineAmount,
      item.collectedBy,
      item.status,
      item.remarks,
    ];
  });
  return { csv: toCsv(headers, rows), count: rows.length };
}

async function processReportJob(jobId) {
  let job = null;
  try {
    job = await ReportDownload.findById(jobId);
    if (!job) return;

    if (job.status !== "Processing") {
      job.status = "Processing";
      job.startedAt = new Date();
      await job.save();
    } else if (!job.startedAt) {
      job.startedAt = new Date();
      await job.save();
    }

    let result = { csv: "", count: 0 };
    if (job.reportType === "complaint-book") {
      result = await generateComplaintBookCsv(job);
    } else if (job.reportType === "fee-collected") {
      result = await generateFeeCollectedCsv(job);
    } else if (job.reportType === "fee-receipt-wise") {
      result = await generateFeeReceiptWiseCsv(job);
    } else if (job.reportType === "student-list") {
      result = await generateStudentListCsv(job);
    }

    const safeSlug = job.reportType.replace(/[^a-z0-9-]/gi, "-");
    const stamp = new Date().toISOString().slice(0, 10);
    job.csvContent = result.csv;
    job.rowsCount = result.count;
    job.fileName = `${safeSlug}-${stamp}.csv`;
    job.status = "Ready";
    job.completedAt = new Date();
    job.errorMessage = "";
    await job.save();
  } catch (err) {
    if (job) {
      job.status = "Failed";
      job.errorMessage = err?.message || "Failed to generate report";
      job.completedAt = new Date();
      await job.save().catch(() => {});
    }
  } finally {
    if (job?.school) {
      const nextWaiting = await ReportDownload.findOneAndUpdate(
        { school: job.school, status: "Waiting" },
        { $set: { status: "Processing", startedAt: new Date() } },
        { sort: { createdAt: 1 }, new: true }
      );
      if (nextWaiting) {
        setImmediate(() => processReportJob(nextWaiting._id));
      }
    }
  }
}

async function resolveRequesterName(req, school) {
  const fromToken = req.user?.name || req.user?.owner_name || req.user?.username;
  if (fromToken) return String(fromToken).trim().toUpperCase();
  const schoolDoc = await School.findById(school).select("owner_name school_name").lean();
  return String(schoolDoc?.owner_name || schoolDoc?.school_name || "ADMIN").trim().toUpperCase();
}

async function resolveSchoolCurrentSession(school) {
  return resolveCurrentSessionFromModel(school, MasterConfiguration);
}

module.exports = {
  getOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      const [configured, admSessions, receiptSessions, complaintSessions, currentSession] = await Promise.all([
        MasterConfiguration.find({
          school,
          module: "session",
          active: { $ne: false },
        })
          .sort({ createdAt: -1 })
          .lean(),
        StudentAdmission.distinct("admissionSession", { school, admissionSession: { $nin: ["", null] } }),
        StudentFeeReceipt.distinct("session", { school, session: { $nin: ["", null] } }),
        ActivityComplaintBook.distinct("session", { school, session: { $nin: ["", null] } }),
        resolveSchoolCurrentSession(school),
      ]);

      const configuredNames = configured
        .map((c) => String(c.name || c.data?.session || c.data?.name || "").trim())
        .filter(Boolean);

      const uniqueSessions = [
        ...new Set([
          ...configuredNames,
          ...admSessions.map((s) => String(s || "").trim()).filter(Boolean),
          ...receiptSessions.map((s) => String(s || "").trim()).filter(Boolean),
          ...complaintSessions.map((s) => String(s || "").trim()).filter(Boolean),
        ]),
      ];

      return res.json({
        success: true,
        data: {
          reports: Object.entries(REPORT_TYPES).map(([value, label]) => ({ value, label })),
          sessions: [
            { value: "Current", label: currentSession ? `Current (${currentSession})` : "Current" },
            ...uniqueSessions.map((s) => ({ value: s, label: s })),
            { value: "All", label: "All Sessions" },
          ],
          studentStatuses: VALID_STATUS_FILTERS,
          currentSession,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load report options", error: error.message });
    }
  },

  list: async (req, res) => {
    try {
      const school = schoolId(req);
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
      const skip = (page - 1) * limit;

      const [records, total, processingCount, waitingCount] = await Promise.all([
        ReportDownload.find({ school })
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        ReportDownload.countDocuments({ school }),
        ReportDownload.countDocuments({ school, status: "Processing" }),
        ReportDownload.countDocuments({ school, status: "Waiting" }),
      ]);

      return res.json({
        success: true,
        data: records,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
        queue: {
          processing: processingCount,
          waiting: waitingCount,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load report downloads", error: error.message });
    }
  },

  requestReport: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        reportType = "",
        session = "Current",
        studentStatus = ["currentlystudying"],
        startDate = "",
        endDate = "",
      } = req.body || {};

      if (!REPORT_TYPES[reportType]) {
        return res.status(400).json({ success: false, message: "Please select a valid report" });
      }

      const [processingCount, waitingCount] = await Promise.all([
        ReportDownload.countDocuments({ school, status: "Processing" }),
        ReportDownload.countDocuments({ school, status: "Waiting" }),
      ]);

      if (processingCount >= 1 && waitingCount >= 1) {
        return res.status(429).json({
          success: false,
          message: "Only one report at a time per school (plus one waiting). Please wait for the current report to finish.",
        });
      }

      const cleanStatuses = Array.isArray(studentStatus)
        ? studentStatus.map((s) => String(s).trim().toLowerCase()).filter((s) => VALID_STATUS_FILTERS.includes(s))
        : ["currentlystudying"];

      const currentSession = await resolveSchoolCurrentSession(school);
      const cleanSession = String(session || "Current").trim();
      const resolvedSession = cleanSession === "Current" || !cleanSession ? currentSession : cleanSession;

      const requestedByName = await resolveRequesterName(req, school);
      const initialStatus = processingCount === 0 ? "Processing" : "Waiting";

      const job = await ReportDownload.create({
        school,
        reportType,
        reportLabel: REPORT_TYPES[reportType],
        session: cleanSession,
        resolvedSession,
        studentStatus: cleanStatuses.length ? cleanStatuses : ["currentlystudying"],
        startDate: String(startDate || "").trim(),
        endDate: String(endDate || "").trim(),
        requestedBy: req.user?.id || null,
        requestedByName,
        status: initialStatus,
        startedAt: initialStatus === "Processing" ? new Date() : null,
      });

      if (initialStatus === "Processing") {
        setImmediate(() => processReportJob(job._id));
      }

      const jobObj = job.toObject();
      delete jobObj.csvContent;

      return res.status(201).json({
        success: true,
        data: jobObj,
        message:
          initialStatus === "Processing"
            ? "Report generation started in the background."
            : "Report added to queue (waiting).",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to request report", error: error.message });
    }
  },

  downloadCsv: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;

      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid report ID" });
      }

      const job = await ReportDownload.findOne({ _id: id, school }).select("+csvContent").lean();
      if (!job) {
        return res.status(404).json({ success: false, message: "Report not found" });
      }
      if (job.status !== "Ready") {
        return res.status(400).json({ success: false, message: `Report is currently ${job.status}` });
      }

      const fileName = job.fileName || `${job.reportType}-report.csv`;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      return res.send(`\uFEFF${job.csvContent || ""}`);
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to download report", error: error.message });
    }
  },
};
