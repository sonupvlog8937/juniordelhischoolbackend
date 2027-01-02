const mongoose = require("mongoose");
const StudentBank = require("../model/studentBank.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Student = require("../model/role/student.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const { getAcademicSession } = require("../utils/academicSession");
const { sortByRollAsc } = require("../utils/studentRollSort");

const resources = new Set(["wallets", "transactions"]);
const ALLOWED_PURPOSES = new Set(["Top-up", "Refund", "Adjustment"]);
const ALLOWED_PAYMENT_METHODS = new Set(["Cash", "Online", "Cheque", "UPI"]);

const schoolId = (req) => req.user?.schoolId || req.user?.school;

const formatStudentName = (student) => {
  if (!student) return "";
  return [student.firstName, student.lastName].filter(Boolean).join(" ").trim();
};

const normalizeWalletRecord = (record) => {
  const populated = record.student && typeof record.student === "object" ? record.student : null;
  const studentName = formatStudentName(populated) || record.data?.studentName || record.data?.name || "";
  const username = populated?.username || record.data?.username || populated?.admissionNo || "";
  const className =
    populated?.class?.className ||
    populated?.class?.class_text ||
    populated?.class?.name ||
    record.data?.className ||
    "";

  return {
    ...record,
    studentId: populated?._id || record.student || null,
    username,
    name: studentName,
    rollNumber: populated?.rollNumber || record.data?.rollNumber || "",
    className,
    section: populated?.section || record.data?.section || "",
    admissionNo: populated?.admissionNo || record.data?.admissionNo || "",
    balance: Number(record.balance ?? record.data?.balance ?? 0),
    lastUpdated: record.updatedAt || record.createdAt,
  };
};

const normalizeTransactionRecord = (record) => {
  const populated = record.student && typeof record.student === "object" ? record.student : null;
  const d = record.data || {};
  const studentName = formatStudentName(populated) || d.studentName || d.name || "";
  const username = populated?.username || d.username || populated?.admissionNo || "";
  return {
    ...record,
    txnNo: d.txnNo || `TXN-${String(record._id).slice(-6).toUpperCase()}`,
    username,
    name: studentName,
    type: d.type || "Credit",
    purpose: d.purpose || "-",
    amount: Number(d.amount || 0),
    balanceAfter: d.balanceAfter !== undefined ? Number(d.balanceAfter) : Number(record.balance || 0),
    paymentMethod: d.paymentMethod || "-",
    reference: d.referenceNo || d.reference || d.linked || "-",
    session: d.session || getAcademicSession(new Date(record.createdAt || Date.now())),
    by: d.by || "Admin",
    when: d.date || record.createdAt,
  };
};

module.exports = {
  myWallet: async (req, res) => {
    try {
      const school = schoolId(req);
      const userId = req.user?.id || req.user?._id;
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });

      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
      const admissionFilter =
        roleUpper === "PARENT"
          ? { school, parentUser: userId }
          : { school, studentUser: userId };

      let admission = userId
        ? await StudentAdmission.findOne(admissionFilter).populate("class", "className class_text name").lean().catch(() => null)
        : null;

      let studentDoc = null;
      if (!admission && roleUpper !== "PARENT" && userId && mongoose.Types.ObjectId.isValid(userId)) {
        studentDoc = await Student.findById(userId)
          .select("name email roll_number student_class")
          .populate("student_class", "className class_text name")
          .lean()
          .catch(() => null);
        if (studentDoc) {
          const fallbackOr = [];
          if (studentDoc.email) fallbackOr.push({ email: studentDoc.email });
          if (studentDoc.roll_number) fallbackOr.push({ rollNumber: studentDoc.roll_number });
          if (fallbackOr.length > 0) {
            admission = await StudentAdmission.findOne({ school, $or: fallbackOr })
              .populate("class", "className class_text name")
              .lean()
              .catch(() => null);
          }
        }
      }

      const studentIds = [...new Set([userId, admission?._id, admission?.studentUser, studentDoc?._id].filter(Boolean).map(String))]
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
        .map((id) => new mongoose.Types.ObjectId(id));

      const admissionNo = String(admission?.admissionNo || "").trim();
      const username = String(admission?.username || admissionNo || "").trim();
      const className = String(
        admission?.class?.className ||
        admission?.class?.class_text ||
        admission?.class?.name ||
        studentDoc?.student_class?.class_text ||
        ""
      ).trim();
      const section = String(admission?.section || "").trim();
      const studentName = admission
        ? formatStudentName(admission)
        : studentDoc?.name || req.user?.name || req.user?.username || "Student";

      const ownOr = [];
      if (studentIds.length > 0) {
        ownOr.push({ student: { $in: studentIds } });
        ownOr.push({ "data.studentId": { $in: studentIds.map(String) } });
      }
      if (admissionNo) ownOr.push({ "data.admissionNo": admissionNo });
      if (username) ownOr.push({ "data.username": username });

      const queryFilter = ownOr.length > 0 ? ownOr : [{ _id: null }];
      const [wallet, txDocs] = await Promise.all([
        StudentBank.findOne({ school, resource: "wallets", $or: queryFilter }).sort({ updatedAt: -1 }).lean().catch(() => null),
        StudentBank.find({ school, resource: "transactions", $or: queryFilter }).sort({ createdAt: -1 }).limit(250).lean().catch(() => []),
      ]);

      const transactions = txDocs.map((doc) => {
        const norm = normalizeTransactionRecord(doc);
        const d = doc.data || {};
        return {
          _id: String(doc._id),
          txnNo: norm.txnNo,
          type: norm.type,
          purpose: norm.purpose,
          amount: Number(norm.amount || 0),
          balanceAfter: Number(norm.balanceAfter || 0),
          paymentMethod: norm.paymentMethod,
          reference: norm.reference,
          session: norm.session,
          when: norm.when,
          description: String(d.description || d.note || d.remarks || "-").trim() || "-",
          by: norm.by,
        };
      });

      const availableBalance = Number(wallet?.balance ?? wallet?.data?.balance ?? 0);
      const totalCredited = transactions
        .filter((t) => String(t.type || "").toLowerCase() === "credit")
        .reduce((sum, t) => sum + Number(t.amount || 0), 0);
      const totalDebited = transactions
        .filter((t) => String(t.type || "").toLowerCase() === "debit")
        .reduce((sum, t) => sum + Number(t.amount || 0), 0);
      const sessions = [...new Set(transactions.map((t) => t.session).filter(Boolean))];
      const lastUpdated = wallet?.updatedAt || txDocs[0]?.createdAt || new Date().toISOString();

      return res.json({
        success: true,
        data: {
          student: {
            name: studentName,
            className,
            section,
            admissionNo,
          },
          wallet: {
            balance: availableBalance,
            status: wallet?.status || "Active",
            lastUpdated,
          },
          summary: {
            availableBalance,
            totalCredited,
            totalDebited,
            totalTransactions: transactions.length,
            sessions,
          },
          transactions,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load your wallet", error: error.message });
    }
  },

  searchStudents: async (req, res) => {
    try {
      const school = schoolId(req);
      const q = String(req.query.q || "").trim();
      if (q.length < 2) {
        return res.json({ success: true, data: [] });
      }
      const filter = { school, isDisabled: { $ne: true } };

      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const regex = new RegExp(escaped, "i");
        filter.$or = [
          { username: regex },
          { firstName: regex },
          { lastName: regex },
          { admissionNo: regex },
          { rollNumber: regex },
          {
            $expr: {
              $regexMatch: {
                input: { $trim: { input: { $concat: [{ $ifNull: ["$firstName", ""] }, " ", { $ifNull: ["$lastName", ""] }] } } },
                regex: escaped,
                options: "i",
              },
            },
          },
        ];

      const allStudents = await StudentAdmission.find(filter)
        .select("username firstName lastName admissionNo rollNumber section class")
        .populate("class", "className class_text name")
        .lean();
      const students = sortByRollAsc(allStudents).slice(0, 30);

      const studentIds = students.map((s) => s._id);
      const wallets = studentIds.length
        ? await StudentBank.find({ school, resource: "wallets", student: { $in: studentIds } })
            .select("student balance status")
            .lean()
        : [];
      const walletMap = new Map(wallets.map((w) => [String(w.student), w]));

      const data = students.map((s) => {
        const wallet = walletMap.get(String(s._id));
        const name = formatStudentName(s);
        const className = s.class?.className || s.class?.class_text || s.class?.name || "";
        return {
          _id: s._id,
          username: s.username || s.admissionNo || "",
          name,
          admissionNo: s.admissionNo || "",
          rollNumber: s.rollNumber || "",
          className,
          section: s.section || "",
          walletBalance: wallet ? Number(wallet.balance || 0) : 0,
          walletStatus: wallet?.status || null,
        };
      });

      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to search students", error: error.message });
    }
  },

  list: async (req, res) => {
    try {
      if (!resources.has(req.params.resource)) {
        return res.status(400).json({ success: false, message: "Invalid student bank resource" });
      }
      const school = schoolId(req);

      if (req.params.resource === "wallets") {
        const search = String(req.query.search || "").trim().toLowerCase();
        const rawRecords = await StudentBank.find({ school, resource: "wallets" })
          .populate({
            path: "student",
            select: "username firstName lastName admissionNo rollNumber section class",
            populate: { path: "class", select: "className class_text name" },
          })
          .sort({ updatedAt: -1 })
          .lean();

        let records = sortByRollAsc(rawRecords.map(normalizeWalletRecord));
        if (search) {
          records = records.filter(
            (r) =>
              r.username.toLowerCase().includes(search) ||
              r.name.toLowerCase().includes(search) ||
              r.admissionNo.toLowerCase().includes(search)
          );
        }

        const summary = {
          totalWallets: records.length,
          activeWallets: records.filter((r) => r.status === "Active").length,
          totalBalance: records.reduce((sum, record) => sum + (Number(record.balance) || 0), 0),
        };
        return res.json({ success: true, data: records, summary });
      }

      const { from, to, session, type, purpose, paymentMethod, search } = req.query || {};
      const txQuery = { school, resource: "transactions" };

      if (from || to) {
        txQuery.createdAt = {};
        if (from) {
          const fromDate = new Date(from);
          if (!Number.isNaN(fromDate.getTime())) txQuery.createdAt.$gte = fromDate;
        }
        if (to) {
          const toDate = new Date(to);
          if (!Number.isNaN(toDate.getTime())) {
            toDate.setHours(23, 59, 59, 999);
            txQuery.createdAt.$lte = toDate;
          }
        }
        if (Object.keys(txQuery.createdAt).length === 0) delete txQuery.createdAt;
      }

      const [rawTransactions, wallets, sessionDocs] = await Promise.all([
        StudentBank.find(txQuery)
          .populate("student", "username firstName lastName admissionNo")
          .sort({ createdAt: -1 })
          .lean(),
        StudentBank.find({ school, resource: "wallets" }).select("balance").lean(),
        MasterConfiguration.find({ school, module: "session", active: { $ne: false } })
          .sort({ createdAt: -1 })
          .select("name data")
          .lean(),
      ]);

      const sessionMap = new Map();
      let defaultSession = "";
      sessionDocs.forEach((cfg) => {
        const name = String(cfg.name || cfg.data?.sessionName || cfg.data?.name || cfg.data?.session || "").trim();
        if (!name) return;
        const isCurrent = Boolean(cfg.data?.isCurrentSession || cfg.data?.isDefault || cfg.data?.isCurrent || cfg.data?.current);
        if (isCurrent && !defaultSession) defaultSession = name;
        if (!sessionMap.has(name)) {
          sessionMap.set(name, { value: name, label: name, isCurrent });
        }
      });

      const sessions = Array.from(sessionMap.values());
      if (!defaultSession) {
        defaultSession = sessions[0]?.value || getAcademicSession();
      }
      if (!sessions.length) {
        sessions.push({ value: defaultSession, label: defaultSession, isCurrent: true });
      }

      let records = rawTransactions.map(normalizeTransactionRecord);

      if (session && session !== "All") {
        records = records.filter((r) => r.session === session);
      }
      if (type) {
        records = records.filter((r) => r.type === type);
      }
      if (purpose) {
        records = records.filter((r) => r.purpose === purpose);
      }
      if (paymentMethod) {
        records = records.filter((r) => r.paymentMethod === paymentMethod);
      }
      if (search && String(search).trim()) {
        const q = String(search).trim().toLowerCase();
        records = records.filter(
          (r) =>
            String(r.txnNo || "").toLowerCase().includes(q) ||
            String(r.username || "").toLowerCase().includes(q) ||
            String(r.name || "").toLowerCase().includes(q) ||
            String(r.reference || "").toLowerCase().includes(q)
        );
      }

      const summary = {
        totalWallets: wallets.length,
        balanceHeld: wallets.reduce((sum, w) => sum + Number(w.balance || 0), 0),
        totalTransactions: records.length,
        totalCredits: records
          .filter((record) => record.type === "Credit")
          .reduce((sum, record) => sum + Number(record.amount || 0), 0),
        totalDebits: records
          .filter((record) => record.type === "Debit")
          .reduce((sum, record) => sum + Number(record.amount || 0), 0),
      };
      res.json({ success: true, data: records, summary, sessions, defaultSession });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to load student bank records", error: error.message });
    }
  },

  creditWallet: async (req, res) => {
    try {
      const school = schoolId(req);
      const { studentId, student, amount, purpose = "Top-up", paymentMethod = "", referenceNo = "", description = "" } = req.body || {};
      const targetStudentId = studentId || student;

      if (!targetStudentId) {
        return res.status(400).json({ success: false, message: "Student is required" });
      }

      const numericAmount = Number(amount);
      if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
        return res.status(400).json({ success: false, message: "Amount must be greater than 0" });
      }

      if (!ALLOWED_PURPOSES.has(purpose)) {
        return res.status(400).json({ success: false, message: "Invalid purpose selected" });
      }

      if (paymentMethod) {
        if (String(paymentMethod).toLowerCase() === "wallet") {
          return res.status(400).json({
            success: false,
            message: "The wallet method is excluded — you can't fund a wallet from a wallet.",
          });
        }
        if (!ALLOWED_PAYMENT_METHODS.has(paymentMethod)) {
          return res.status(400).json({ success: false, message: "Invalid payment method selected" });
        }
      }

      const studentDoc = await StudentAdmission.findOne({ _id: targetStudentId, school })
        .populate("class", "className class_text name")
        .lean();

      if (!studentDoc) {
        return res.status(404).json({ success: false, message: "Student not found" });
      }

      const studentName = formatStudentName(studentDoc);
      const username = studentDoc.username || studentDoc.admissionNo || "";
      const className = studentDoc.class?.className || studentDoc.class?.class_text || studentDoc.class?.name || "";

      const walletData = {
        studentName,
        username,
        admissionNo: studentDoc.admissionNo || "",
        className,
        section: studentDoc.section || "",
        lastPurpose: purpose,
        lastPaymentMethod: paymentMethod || "",
        lastReferenceNo: String(referenceNo || "").trim(),
      };

      const wallet = await StudentBank.findOneAndUpdate(
        { school, resource: "wallets", student: studentDoc._id },
        {
          $inc: { balance: numericAmount },
          $set: {
            data: walletData,
            status: "Active",
          },
          $setOnInsert: {
            school,
            resource: "wallets",
            student: studentDoc._id,
            createdBy: req.user.id,
          },
        },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      )
        .populate({
          path: "student",
          select: "username firstName lastName admissionNo rollNumber section class",
          populate: { path: "class", select: "className class_text name" },
        })
        .lean();

      const txnNo = `TXN-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
      const activeSession = req.body?.session || req.headers["x-academic-session"] || getAcademicSession();
      const actorName = req.user?.name || req.user?.username || req.user?.email || req.user?.role || "Admin";

      const transaction = await StudentBank.create({
        school,
        resource: "transactions",
        student: studentDoc._id,
        balance: wallet.balance,
        status: "Completed",
        createdBy: req.user.id,
        data: {
          txnNo,
          walletId: wallet._id,
          studentName,
          username,
          admissionNo: studentDoc.admissionNo || "",
          className,
          type: "Credit",
          amount: numericAmount,
          purpose,
          paymentMethod: paymentMethod || "",
          reference: String(referenceNo || "").trim(),
          referenceNo: String(referenceNo || "").trim(),
          description: String(description || "").trim(),
          balanceAfter: wallet.balance,
          session: activeSession,
          by: actorName,
          date: new Date().toISOString(),
        },
      });

      res.status(201).json({
        success: true,
        data: normalizeWalletRecord(wallet),
        transaction,
        message: `₹${numericAmount.toLocaleString("en-IN")} credited to ${studentName || username}'s wallet`,
      });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to credit student wallet", error: error.message });
    }
  },

  updateWalletStatus: async (req, res) => {
    try {
      const school = schoolId(req);
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }

      const wallet = await StudentBank.findOneAndUpdate(
        { _id: req.params.id, school, resource: "wallets" },
        { $set: { status } },
        { new: true }
      )
        .populate({
          path: "student",
          select: "username firstName lastName admissionNo rollNumber section class",
          populate: { path: "class", select: "className class_text name" },
        })
        .lean();

      if (!wallet) {
        return res.status(404).json({ success: false, message: "Wallet not found" });
      }

      res.json({
        success: true,
        data: normalizeWalletRecord(wallet),
        message: `Wallet marked as ${status}`,
      });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to update wallet status", error: error.message });
    }
  },

  getWalletTransactions: async (req, res) => {
    try {
      const school = schoolId(req);
      const wallet = await StudentBank.findOne({ _id: req.params.id, school, resource: "wallets" }).lean();
      if (!wallet) {
        return res.status(404).json({ success: false, message: "Wallet not found" });
      }

      const filter = { school, resource: "transactions" };
      if (wallet.student) {
        filter.student = wallet.student;
      } else {
        filter["data.walletId"] = wallet._id;
      }

      const transactions = await StudentBank.find(filter).sort({ createdAt: -1 }).lean();
      res.json({ success: true, data: transactions });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to load wallet transactions", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      if (!resources.has(req.params.resource)) {
        return res.status(400).json({ success: false, message: "Invalid student bank resource" });
      }
      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Bank data is required" });
      }
      const amount = Number(req.body.amount || 0);
      const balance = req.params.resource === "wallets" ? Number(req.body.balance || 0) : 0;
      const record = await StudentBank.create({
        school: schoolId(req),
        resource: req.params.resource,
        student: req.body.student || null,
        data: req.body,
        balance,
        status: req.body.status || "Active",
        createdBy: req.user.id,
      });
      res.status(201).json({
        success: true,
        data: record,
        message: `${req.params.resource === "wallets" ? "Wallet" : "Transaction"} created`,
        amount,
      });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to create student bank record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const updates = { data: req.body, status: req.body.status };
      if (req.params.resource === "wallets" && req.body.balance !== undefined) {
        updates.balance = Number(req.body.balance);
      }
      const record = await StudentBank.findOneAndUpdate(
        { _id: req.params.id, school: schoolId(req), resource: req.params.resource },
        updates,
        { new: true }
      );
      if (!record) {
        return res.status(404).json({ success: false, message: "Student bank record not found" });
      }
      res.json({ success: true, data: record });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to update student bank record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const record = await StudentBank.findOneAndDelete({
        _id: req.params.id,
        school: schoolId(req),
        resource: req.params.resource,
      });
      if (!record) {
        return res.status(404).json({ success: false, message: "Student bank record not found" });
      }
      res.json({ success: true, data: record._id });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to remove student bank record", error: error.message });
    }
  },
};
