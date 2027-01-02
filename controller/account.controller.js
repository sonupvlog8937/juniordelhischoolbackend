const Account = require("../model/account.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Class = require("../model/class.model");
const StudentFeeReceipt = require("../model/studentFee/studentFeeReceipt.model");
const StudentRegistration = require("../model/schoolActivity/studentRegistration.model");
const InventoryResource = require("../model/inventoryResource.model");
const Section = require("../model/section.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const { sortByRollAsc } = require("../utils/studentRollSort");

const resources = new Set([
  "payment-requests",
  "event-collections",
  "income-category",
  "expense-category",
  "account-head",
  "income",
  "expenses",
  "income-report",
  "expense-report",
  "daily-monthly-report",
  "overall-summary",
  "group-wise-overall",
]);

const PAYMENT_REQUEST_STATUSES = new Set(["Pending", "Paid", "Failed", "Cancelled"]);
const EVENT_COLLECTION_STATUSES = new Set(["Open", "Closed"]);

const schoolId = (req) => req.user?.schoolId || req.user?.school;

const formatStudentName = (s) => [s.firstName, s.lastName].filter(Boolean).join(" ").trim();

module.exports = {
  searchStudents: async (req, res) => {
    try {
      const school = schoolId(req);
      const q = String(req.query.q || "").trim();
      if (q.length < 2) {
        return res.json({ success: true, data: [] });
      }

      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "i");

      const students = await StudentAdmission.find({
        school,
        isDisabled: { $ne: true },
        $or: [
          { username: regex },
          { firstName: regex },
          { lastName: regex },
          { admissionNo: regex },
          { rollNumber: regex },
          {
            $expr: {
              $regexMatch: {
                input: {
                  $trim: {
                    input: {
                      $concat: [{ $ifNull: ["$firstName", ""] }, " ", { $ifNull: ["$lastName", ""] }],
                    },
                  },
                },
                regex: escaped,
                options: "i",
              },
            },
          },
        ],
      })
        .select("username firstName lastName admissionNo rollNumber email mobileNumber smsNumber whatsappNumber section class")
        .populate("class", "className class_text name")
        .lean();

      const data = sortByRollAsc(students).slice(0, 25).map((s) => ({
        _id: s._id,
        username: s.username || s.admissionNo || "",
        name: formatStudentName(s),
        rollNumber: s.rollNumber || "",
        email: s.email || "",
        phone: s.mobileNumber || s.smsNumber || s.whatsappNumber || "",
        className: s.class?.className || s.class?.class_text || s.class?.name || "",
        section: s.section || "",
      }));

      return res.json({ success: true, data });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to search students", error: error.message });
    }
  },

  list: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid account resource" });
      }

      const school = schoolId(req);
      const allRecords = await Account.find({ school, resource }).sort({ createdAt: -1 }).lean();

      if (resource === "payment-requests") {
        const { search = "", status = "" } = req.query || {};
        let filtered = allRecords;

        if (status && PAYMENT_REQUEST_STATUSES.has(status)) {
          filtered = filtered.filter((item) => item.status === status);
        }

        if (String(search).trim()) {
          const q = String(search).trim().toLowerCase();
          filtered = filtered.filter((item) => {
            const d = item.data || {};
            return (
              String(d.purpose || "").toLowerCase().includes(q) ||
              String(d.payerName || "").toLowerCase().includes(q) ||
              String(d.payerEmail || "").toLowerCase().includes(q) ||
              String(d.payerPhone || "").toLowerCase().includes(q) ||
              String(d.remarks || "").toLowerCase().includes(q) ||
              String(d.requestCode || "").toLowerCase().includes(q)
            );
          });
        }

        const paidItems = allRecords.filter((item) => item.status === "Paid");
        const pendingItems = allRecords.filter((item) => item.status === "Pending");
        const failedItems = allRecords.filter((item) => item.status === "Failed");

        const summary = {
          collectedAmount: paidItems.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0),
          paidCount: paidItems.length,
          pendingAmount: pendingItems.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0),
          pendingCount: pendingItems.length,
          failedCount: failedItems.length,
          totalRequests: allRecords.length,
          totalAmount: allRecords.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0),
        };

        return res.json({ success: true, data: filtered, summary });
      }

      if (resource === "income-report" || resource === "expense-report") {
        const isExpense = resource === "expense-report";
        const dataResource = isExpense ? "expenses" : "income";
        const catResource = isExpense ? "expense-category" : "income-category";

        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          paymentMethod = "",
          groupByCategory = "false",
        } = req.query || {};

        const [txDocs, categoryDocs] = await Promise.all([
          Account.find({ school, resource: dataResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
          Account.find({ school, resource: catResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
        ]);

        const categories = categoryDocs
          .map((c) => ({
            _id: String(c._id),
            name: c.data?.name || c.data?.head || c.data?.categoryName || "",
          }))
          .filter((c) => c.name);

        let filtered = txDocs;

        if (startDate || endDate) {
          filtered = filtered.filter((item) => {
            const rawDate = item.data?.date || item.createdAt;
            if (!rawDate) return false;
            const d = new Date(rawDate);
            if (Number.isNaN(d.getTime())) return false;
            if (startDate) {
              const s = new Date(startDate);
              if (!Number.isNaN(s.getTime()) && d < s) return false;
            }
            if (endDate) {
              const e = new Date(endDate);
              e.setHours(23, 59, 59, 999);
              if (!Number.isNaN(e.getTime()) && d > e) return false;
            }
            return true;
          });
        }

        if (categoryId) {
          filtered = filtered.filter((item) => String(item.data?.accountTypeId || "") === String(categoryId));
        }

        if (paymentMethod) {
          filtered = filtered.filter((item) => String(item.data?.paymentMethod || "") === String(paymentMethod));
        }

        const totalAmount = filtered.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0);

        if (groupByCategory === "true") {
          const groupMap = new Map();
          filtered.forEach((item) => {
            const head = item.data?.accountTypeName || "Uncategorized";
            if (!groupMap.has(head)) {
              groupMap.set(head, { _id: head, head, totalAmount: 0, count: 0 });
            }
            const g = groupMap.get(head);
            g.totalAmount += Number(item.data?.amount || 0);
            g.count += 1;
          });
          const grouped = Array.from(groupMap.values());
          return res.json({
            success: true,
            data: grouped,
            categories,
            summary: { totalRecords: grouped.length, totalAmount },
          });
        }

        return res.json({
          success: true,
          data: filtered,
          categories,
          summary: { totalRecords: filtered.length, totalAmount },
        });
      }

      if (resource === "daily-monthly-report") {
        const { mode = "daily", startDate = "", endDate = "" } = req.query || {};
        const isMonthly = mode === "monthly";

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) {
          end.setHours(23, 59, 59, 999);
        }

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toBucketKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          const yyyy = d.getFullYear();
          const mm = String(d.getMonth() + 1).padStart(2, "0");
          const dd = String(d.getDate()).padStart(2, "0");
          return isMonthly ? `${yyyy}-${mm}` : `${yyyy}-${mm}-${dd}`;
        };

        const formatBucketLabel = (key) => {
          if (isMonthly) {
            const [yyyy, mm] = key.split("-");
            const d = new Date(Number(yyyy), Number(mm) - 1, 1);
            return d.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
          }
          const [yyyy, mm, dd] = key.split("-");
          return `${dd}-${mm}-${yyyy}`;
        };

        const [feeReceipts, registrations, invSell, invPurchase, otherIncomes, expenses] = await Promise.all([
          StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt").lean(),
          StudentRegistration.find({ school }).select("registrationFee createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean(),
          Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean(),
          Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean(),
        ]);

        const bucketMap = new Map();
        const addAmount = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toBucketKey(rawDate);
          if (!key) return;
          if (!bucketMap.has(key)) {
            bucketMap.set(key, {
              _id: key,
              sortKey: key,
              dateLabel: formatBucketLabel(key),
              feeIncome: 0,
              registrationFee: 0,
              inventoryIncome: 0,
              otherIncome: 0,
              totalIncome: 0,
              expense: 0,
              inventoryExpense: 0,
              totalExpense: 0,
              balance: 0,
            });
          }
          bucketMap.get(key)[field] += num;
        };

        feeReceipts.forEach((r) => addAmount(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid));
        registrations.forEach((r) => addAmount(r.createdAt, "registrationFee", r.registrationFee));
        invSell.forEach((r) => addAmount(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        otherIncomes.forEach((r) => addAmount(r.data?.date || r.createdAt, "otherIncome", r.data?.amount));
        expenses.forEach((r) => addAmount(r.data?.date || r.createdAt, "expense", r.data?.amount));
        invPurchase.forEach((r) => addAmount(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        const rows = Array.from(bucketMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => {
            const totalIncome = row.feeIncome + row.registrationFee + row.inventoryIncome + row.otherIncome;
            const totalExpense = row.expense + row.inventoryExpense;
            return {
              ...row,
              totalIncome,
              totalExpense,
              balance: totalIncome - totalExpense,
            };
          });

        const summary = {
          totalRecords: rows.length,
          totalIncome: rows.reduce((s, r) => s + r.totalIncome, 0),
          totalExpense: rows.reduce((s, r) => s + r.totalExpense, 0),
          balance: rows.reduce((s, r) => s + r.balance, 0),
        };

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "overall-summary") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toDateKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return "";
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        };

        const formatDateStr = (key) => {
          if (!key) return "-";
          const [y, m, d] = key.split("-");
          return `${d}-${m}-${y}`;
        };

        const isCashMethod = (m) => String(m || "").toLowerCase() === "cash";

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false"
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentMethod paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false"
            ? StudentRegistration.find({ school }).select("registrationFee paymentMethod currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const incomeRows = [];
        const expenseRows = [];

        // Group Fee Receipts by Date
        if (includeFee !== "false" && !categoryId) {
          const feeDayMap = new Map();
          feeReceipts.forEach((r) => {
            if (className && String(r.className || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            const rawDate = r.paymentDate || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(r.amountPaid || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            if (!feeDayMap.has(key)) {
              feeDayMap.set(key, { key, cash: 0, online: 0, amount: 0 });
            }
            const entry = feeDayMap.get(key);
            if (isCashMethod(r.paymentMethod)) entry.cash += amt;
            else entry.online += amt;
            entry.amount += amt;
          });

          Array.from(feeDayMap.values())
            .sort((a, b) => a.key.localeCompare(b.key))
            .forEach((item) => {
              incomeRows.push({
                _id: `fee-${item.key}`,
                sortKey: item.key,
                date: formatDateStr(item.key),
                category: "Fee",
                subCategory: "",
                description: "",
                type: "Fee",
                cashAmount: item.cash,
                onlineAmount: item.online,
                mode: item.cash && item.online ? `Cash ${item.cash} + Online ${item.online}` : item.cash ? "Cash" : "Online",
                amount: item.amount,
              });
            });

          registrations.forEach((r) => {
            if (className && String(r.currentClass || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.registrationFee || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const cash = isCashMethod(r.paymentMethod) ? amt : 0;
            const online = cash ? 0 : amt;
            incomeRows.push({
              _id: `reg-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Registration Fee",
              subCategory: "",
              description: "",
              type: "Fee",
              cashAmount: cash,
              onlineAmount: online,
              mode: r.paymentMethod || (cash ? "Cash" : "Online"),
              amount: amt,
            });
          });
        }

        // Inventory Income & Expense
        if (includeInventory !== "false" && !categoryId) {
          invSell.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `invs-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          invPurchase.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `invp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        // Account Incomes & Expenses
        if (includeAccount !== "false") {
          accountIncomes.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `inc-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Income",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Income",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          accountExpenses.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `exp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Expense",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        incomeRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
        expenseRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

        const incomeCash = incomeRows.reduce((s, r) => s + r.cashAmount, 0);
        const incomeOnline = incomeRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalIncome = incomeCash + incomeOnline;

        const expenseCash = expenseRows.reduce((s, r) => s + r.cashAmount, 0);
        const expenseOnline = expenseRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalExpense = expenseCash + expenseOnline;

        return res.json({
          success: true,
          data: { incomeRows, expenseRows },
          summary: {
            totalIncome,
            incomeCash,
            incomeOnline,
            totalExpense,
            expenseCash,
            expenseOnline,
            totalBalance: totalIncome - totalExpense,
          },
        });
      }

      if (resource === "group-wise-overall") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toMonthKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        };

        const formatMonthLabel = (key) => {
          const [yyyy, mm] = key.split("-");
          const d = new Date(Number(yyyy), Number(mm) - 1, 1);
          return `${d.toLocaleDateString("en-US", { month: "long" })} ${yyyy.slice(-2)}`;
        };

        const monthMap = new Map();
        const ensureMonth = (key) => {
          if (!monthMap.has(key)) {
            monthMap.set(key, {
              _id: key,
              sortKey: key,
              monthYear: formatMonthLabel(key),
              income: 0,
              expense: 0,
              feeIncome: 0,
              inventoryIncome: 0,
              inventoryExpense: 0,
              balance: 0,
            });
          }
          return monthMap.get(key);
        };

        if (start && end && !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start <= end) {
          const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
          const endMonth = new Date(end.getFullYear(), end.getMonth(), 1);
          while (cursor <= endMonth) {
            const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
            ensureMonth(key);
            cursor.setMonth(cursor.getMonth() + 1);
          }
        }

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false" && !categoryId
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false" && !categoryId
            ? StudentRegistration.find({ school }).select("registrationFee currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const addAmt = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toMonthKey(rawDate);
          if (!key) return;
          ensureMonth(key)[field] += num;
        };

        feeReceipts.forEach((r) => {
          if (className && String(r.className || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid);
        });

        registrations.forEach((r) => {
          if (className && String(r.currentClass || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.createdAt, "feeIncome", r.registrationFee);
        });

        invSell.forEach((r) => addAmt(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        invPurchase.forEach((r) => addAmt(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        accountIncomes.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "income", r.data?.amount);
        });

        accountExpenses.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "expense", r.data?.amount);
        });

        const rows = Array.from(monthMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => ({
            ...row,
            balance: row.income + row.feeIncome + row.inventoryIncome - (row.expense + row.inventoryExpense),
          }));

        const summary = rows.reduce(
          (acc, r) => ({
            income: acc.income + r.income,
            expense: acc.expense + r.expense,
            feeIncome: acc.feeIncome + r.feeIncome,
            inventoryIncome: acc.inventoryIncome + r.inventoryIncome,
            inventoryExpense: acc.inventoryExpense + r.inventoryExpense,
            balance: acc.balance + r.balance,
          }),
          { income: 0, expense: 0, feeIncome: 0, inventoryIncome: 0, inventoryExpense: 0, balance: 0 }
        );

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "account-head") {
        const { status = "", search = "" } = req.query || {};
        const [incomeDocs, expenseDocs] = await Promise.all([
          Account.find({ school, resource: "income" }).select("data").lean(),
          Account.find({ school, resource: "expenses" }).select("data").lean(),
        ]);

        const txMap = new Map();
        const addTx = (doc, sign) => {
          const headId = String(doc.data?.accountHeadId || doc.data?.accountId || "");
          if (!headId) return;
          txMap.set(headId, (txMap.get(headId) || 0) + sign * Number(doc.data?.amount || 0));
        };
        incomeDocs.forEach((d) => addTx(d, 1));
        expenseDocs.forEach((d) => addTx(d, -1));

        let enriched = allRecords.map((item) => {
          const d = item.data || {};
          const openingBalance = Number(d.openingBalance || 0);
          const transactionBalance = Number(txMap.get(String(item._id)) || 0);
          return {
            ...item,
            data: {
              ...d,
              accountName: d.accountName || d.name || "",
              openingBalance,
              transactionBalance,
              totalBalance: openingBalance + transactionBalance,
              accountType: d.accountType || "pettycash",
              accountNumber: d.accountNumber || "",
              ifscCode: d.ifscCode || "",
              note: d.note || "",
              isDefault: Boolean(d.isDefault),
            },
          };
        });

        if (status === "Active" || status === "Inactive") {
          enriched = enriched.filter((item) => (item.status || "Active") === status);
        }

        if (String(search).trim()) {
          const q = String(search).trim().toLowerCase();
          enriched = enriched.filter((item) =>
            String(item.data?.accountName || "").toLowerCase().includes(q)
          );
        }

        const summary = {
          totalRecords: allRecords.length,
          active: allRecords.filter((item) => (item.status || "Active") === "Active").length,
          totalBalance: enriched.reduce((sum, item) => sum + Number(item.data?.totalBalance || 0), 0),
        };

        return res.json({ success: true, data: enriched, summary });
      }

      if (resource === "income" || resource === "expenses") {
        const { status = "", startDate = "", endDate = "", name = "", accountHead = "" } = req.query || {};
        let filtered = allRecords;

        if (status === "Active" || status === "Inactive") {
          filtered = filtered.filter((item) => (item.status || "Active") === status);
        }

        if (startDate || endDate) {
          filtered = filtered.filter((item) => {
            const rawDate = item.data?.date || item.createdAt;
            if (!rawDate) return false;
            const d = new Date(rawDate);
            if (Number.isNaN(d.getTime())) return false;
            if (startDate) {
              const s = new Date(startDate);
              if (!Number.isNaN(s.getTime()) && d < s) return false;
            }
            if (endDate) {
              const e = new Date(endDate);
              e.setHours(23, 59, 59, 999);
              if (!Number.isNaN(e.getTime()) && d > e) return false;
            }
            return true;
          });
        }

        if (String(name).trim()) {
          const q = String(name).trim().toLowerCase();
          filtered = filtered.filter((item) =>
            String(item.data?.sourceName || item.data?.name || "").toLowerCase().includes(q)
          );
        }

        if (String(accountHead).trim()) {
          const q = String(accountHead).trim().toLowerCase();
          filtered = filtered.filter((item) =>
            String(item.data?.accountHeadName || "").toLowerCase().includes(q)
          );
        }

        const summary = {
          totalRecords: filtered.length,
          totalAmount: filtered.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0),
        };

        return res.json({ success: true, data: filtered, summary });
      }

      if (resource === "income-report" || resource === "expense-report") {
        const isExpense = resource === "expense-report";
        const dataResource = isExpense ? "expenses" : "income";
        const catResource = isExpense ? "expense-category" : "income-category";

        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          paymentMethod = "",
          groupByCategory = "false",
        } = req.query || {};

        const [txDocs, categoryDocs] = await Promise.all([
          Account.find({ school, resource: dataResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
          Account.find({ school, resource: catResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
        ]);

        const categories = categoryDocs
          .map((c) => ({
            _id: String(c._id),
            name: c.data?.name || c.data?.head || c.data?.categoryName || "",
          }))
          .filter((c) => c.name);

        let filtered = txDocs;

        if (startDate || endDate) {
          filtered = filtered.filter((item) => {
            const rawDate = item.data?.date || item.createdAt;
            if (!rawDate) return false;
            const d = new Date(rawDate);
            if (Number.isNaN(d.getTime())) return false;
            if (startDate) {
              const s = new Date(startDate);
              if (!Number.isNaN(s.getTime()) && d < s) return false;
            }
            if (endDate) {
              const e = new Date(endDate);
              e.setHours(23, 59, 59, 999);
              if (!Number.isNaN(e.getTime()) && d > e) return false;
            }
            return true;
          });
        }

        if (categoryId) {
          filtered = filtered.filter((item) => String(item.data?.accountTypeId || "") === String(categoryId));
        }

        if (paymentMethod) {
          filtered = filtered.filter((item) => String(item.data?.paymentMethod || "") === String(paymentMethod));
        }

        const totalAmount = filtered.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0);

        if (groupByCategory === "true") {
          const groupMap = new Map();
          filtered.forEach((item) => {
            const head = item.data?.accountTypeName || "Uncategorized";
            if (!groupMap.has(head)) {
              groupMap.set(head, { _id: head, head, totalAmount: 0, count: 0 });
            }
            const g = groupMap.get(head);
            g.totalAmount += Number(item.data?.amount || 0);
            g.count += 1;
          });
          const grouped = Array.from(groupMap.values());
          return res.json({
            success: true,
            data: grouped,
            categories,
            summary: { totalRecords: grouped.length, totalAmount },
          });
        }

        return res.json({
          success: true,
          data: filtered,
          categories,
          summary: { totalRecords: filtered.length, totalAmount },
        });
      }

      if (resource === "daily-monthly-report") {
        const { mode = "daily", startDate = "", endDate = "" } = req.query || {};
        const isMonthly = mode === "monthly";

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) {
          end.setHours(23, 59, 59, 999);
        }

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toBucketKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          const yyyy = d.getFullYear();
          const mm = String(d.getMonth() + 1).padStart(2, "0");
          const dd = String(d.getDate()).padStart(2, "0");
          return isMonthly ? `${yyyy}-${mm}` : `${yyyy}-${mm}-${dd}`;
        };

        const formatBucketLabel = (key) => {
          if (isMonthly) {
            const [yyyy, mm] = key.split("-");
            const d = new Date(Number(yyyy), Number(mm) - 1, 1);
            return d.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
          }
          const [yyyy, mm, dd] = key.split("-");
          return `${dd}-${mm}-${yyyy}`;
        };

        const [feeReceipts, registrations, invSell, invPurchase, otherIncomes, expenses] = await Promise.all([
          StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt").lean(),
          StudentRegistration.find({ school }).select("registrationFee createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean(),
          Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean(),
          Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean(),
        ]);

        const bucketMap = new Map();
        const addAmount = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toBucketKey(rawDate);
          if (!key) return;
          if (!bucketMap.has(key)) {
            bucketMap.set(key, {
              _id: key,
              sortKey: key,
              dateLabel: formatBucketLabel(key),
              feeIncome: 0,
              registrationFee: 0,
              inventoryIncome: 0,
              otherIncome: 0,
              totalIncome: 0,
              expense: 0,
              inventoryExpense: 0,
              totalExpense: 0,
              balance: 0,
            });
          }
          bucketMap.get(key)[field] += num;
        };

        feeReceipts.forEach((r) => addAmount(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid));
        registrations.forEach((r) => addAmount(r.createdAt, "registrationFee", r.registrationFee));
        invSell.forEach((r) => addAmount(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        otherIncomes.forEach((r) => addAmount(r.data?.date || r.createdAt, "otherIncome", r.data?.amount));
        expenses.forEach((r) => addAmount(r.data?.date || r.createdAt, "expense", r.data?.amount));
        invPurchase.forEach((r) => addAmount(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        const rows = Array.from(bucketMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => {
            const totalIncome = row.feeIncome + row.registrationFee + row.inventoryIncome + row.otherIncome;
            const totalExpense = row.expense + row.inventoryExpense;
            return {
              ...row,
              totalIncome,
              totalExpense,
              balance: totalIncome - totalExpense,
            };
          });

        const summary = {
          totalRecords: rows.length,
          totalIncome: rows.reduce((s, r) => s + r.totalIncome, 0),
          totalExpense: rows.reduce((s, r) => s + r.totalExpense, 0),
          balance: rows.reduce((s, r) => s + r.balance, 0),
        };

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "overall-summary") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toDateKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return "";
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        };

        const formatDateStr = (key) => {
          if (!key) return "-";
          const [y, m, d] = key.split("-");
          return `${d}-${m}-${y}`;
        };

        const isCashMethod = (m) => String(m || "").toLowerCase() === "cash";

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false"
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentMethod paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false"
            ? StudentRegistration.find({ school }).select("registrationFee paymentMethod currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const incomeRows = [];
        const expenseRows = [];

        // Group Fee Receipts by Date
        if (includeFee !== "false" && !categoryId) {
          const feeDayMap = new Map();
          feeReceipts.forEach((r) => {
            if (className && String(r.className || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            const rawDate = r.paymentDate || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(r.amountPaid || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            if (!feeDayMap.has(key)) {
              feeDayMap.set(key, { key, cash: 0, online: 0, amount: 0 });
            }
            const entry = feeDayMap.get(key);
            if (isCashMethod(r.paymentMethod)) entry.cash += amt;
            else entry.online += amt;
            entry.amount += amt;
          });

          Array.from(feeDayMap.values())
            .sort((a, b) => a.key.localeCompare(b.key))
            .forEach((item) => {
              incomeRows.push({
                _id: `fee-${item.key}`,
                sortKey: item.key,
                date: formatDateStr(item.key),
                category: "Fee",
                subCategory: "",
                description: "",
                type: "Fee",
                cashAmount: item.cash,
                onlineAmount: item.online,
                mode: item.cash && item.online ? `Cash ${item.cash} + Online ${item.online}` : item.cash ? "Cash" : "Online",
                amount: item.amount,
              });
            });

          registrations.forEach((r) => {
            if (className && String(r.currentClass || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.registrationFee || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const cash = isCashMethod(r.paymentMethod) ? amt : 0;
            const online = cash ? 0 : amt;
            incomeRows.push({
              _id: `reg-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Registration Fee",
              subCategory: "",
              description: "",
              type: "Fee",
              cashAmount: cash,
              onlineAmount: online,
              mode: r.paymentMethod || (cash ? "Cash" : "Online"),
              amount: amt,
            });
          });
        }

        // Inventory Income & Expense
        if (includeInventory !== "false" && !categoryId) {
          invSell.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `invs-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          invPurchase.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `invp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        // Account Incomes & Expenses
        if (includeAccount !== "false") {
          accountIncomes.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `inc-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Income",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Income",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          accountExpenses.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `exp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Expense",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        incomeRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
        expenseRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

        const incomeCash = incomeRows.reduce((s, r) => s + r.cashAmount, 0);
        const incomeOnline = incomeRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalIncome = incomeCash + incomeOnline;

        const expenseCash = expenseRows.reduce((s, r) => s + r.cashAmount, 0);
        const expenseOnline = expenseRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalExpense = expenseCash + expenseOnline;

        return res.json({
          success: true,
          data: { incomeRows, expenseRows },
          summary: {
            totalIncome,
            incomeCash,
            incomeOnline,
            totalExpense,
            expenseCash,
            expenseOnline,
            totalBalance: totalIncome - totalExpense,
          },
        });
      }

      if (resource === "group-wise-overall") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toMonthKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        };

        const formatMonthLabel = (key) => {
          const [yyyy, mm] = key.split("-");
          const d = new Date(Number(yyyy), Number(mm) - 1, 1);
          return `${d.toLocaleDateString("en-US", { month: "long" })} ${yyyy.slice(-2)}`;
        };

        const monthMap = new Map();
        const ensureMonth = (key) => {
          if (!monthMap.has(key)) {
            monthMap.set(key, {
              _id: key,
              sortKey: key,
              monthYear: formatMonthLabel(key),
              income: 0,
              expense: 0,
              feeIncome: 0,
              inventoryIncome: 0,
              inventoryExpense: 0,
              balance: 0,
            });
          }
          return monthMap.get(key);
        };

        if (start && end && !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start <= end) {
          const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
          const endMonth = new Date(end.getFullYear(), end.getMonth(), 1);
          while (cursor <= endMonth) {
            const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
            ensureMonth(key);
            cursor.setMonth(cursor.getMonth() + 1);
          }
        }

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false" && !categoryId
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false" && !categoryId
            ? StudentRegistration.find({ school }).select("registrationFee currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const addAmt = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toMonthKey(rawDate);
          if (!key) return;
          ensureMonth(key)[field] += num;
        };

        feeReceipts.forEach((r) => {
          if (className && String(r.className || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid);
        });

        registrations.forEach((r) => {
          if (className && String(r.currentClass || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.createdAt, "feeIncome", r.registrationFee);
        });

        invSell.forEach((r) => addAmt(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        invPurchase.forEach((r) => addAmt(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        accountIncomes.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "income", r.data?.amount);
        });

        accountExpenses.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "expense", r.data?.amount);
        });

        const rows = Array.from(monthMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => ({
            ...row,
            balance: row.income + row.feeIncome + row.inventoryIncome - (row.expense + row.inventoryExpense),
          }));

        const summary = rows.reduce(
          (acc, r) => ({
            income: acc.income + r.income,
            expense: acc.expense + r.expense,
            feeIncome: acc.feeIncome + r.feeIncome,
            inventoryIncome: acc.inventoryIncome + r.inventoryIncome,
            inventoryExpense: acc.inventoryExpense + r.inventoryExpense,
            balance: acc.balance + r.balance,
          }),
          { income: 0, expense: 0, feeIncome: 0, inventoryIncome: 0, inventoryExpense: 0, balance: 0 }
        );

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "income-category" || resource === "expense-category") {
        const { status = "" } = req.query || {};
        let filtered = allRecords;
        if (status === "Active" || status === "Inactive") {
          filtered = filtered.filter((item) => (item.status || "Active") === status);
        }
        const summary = {
          totalRecords: allRecords.length,
          active: allRecords.filter((item) => (item.status || "Active") === "Active").length,
          inactive: allRecords.filter((item) => item.status === "Inactive").length,
        };
        return res.json({ success: true, data: filtered, summary });
      }

      if (resource === "income-report" || resource === "expense-report") {
        const isExpense = resource === "expense-report";
        const dataResource = isExpense ? "expenses" : "income";
        const catResource = isExpense ? "expense-category" : "income-category";

        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          paymentMethod = "",
          groupByCategory = "false",
        } = req.query || {};

        const [txDocs, categoryDocs] = await Promise.all([
          Account.find({ school, resource: dataResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
          Account.find({ school, resource: catResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
        ]);

        const categories = categoryDocs
          .map((c) => ({
            _id: String(c._id),
            name: c.data?.name || c.data?.head || c.data?.categoryName || "",
          }))
          .filter((c) => c.name);

        let filtered = txDocs;

        if (startDate || endDate) {
          filtered = filtered.filter((item) => {
            const rawDate = item.data?.date || item.createdAt;
            if (!rawDate) return false;
            const d = new Date(rawDate);
            if (Number.isNaN(d.getTime())) return false;
            if (startDate) {
              const s = new Date(startDate);
              if (!Number.isNaN(s.getTime()) && d < s) return false;
            }
            if (endDate) {
              const e = new Date(endDate);
              e.setHours(23, 59, 59, 999);
              if (!Number.isNaN(e.getTime()) && d > e) return false;
            }
            return true;
          });
        }

        if (categoryId) {
          filtered = filtered.filter((item) => String(item.data?.accountTypeId || "") === String(categoryId));
        }

        if (paymentMethod) {
          filtered = filtered.filter((item) => String(item.data?.paymentMethod || "") === String(paymentMethod));
        }

        const totalAmount = filtered.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0);

        if (groupByCategory === "true") {
          const groupMap = new Map();
          filtered.forEach((item) => {
            const head = item.data?.accountTypeName || "Uncategorized";
            if (!groupMap.has(head)) {
              groupMap.set(head, { _id: head, head, totalAmount: 0, count: 0 });
            }
            const g = groupMap.get(head);
            g.totalAmount += Number(item.data?.amount || 0);
            g.count += 1;
          });
          const grouped = Array.from(groupMap.values());
          return res.json({
            success: true,
            data: grouped,
            categories,
            summary: { totalRecords: grouped.length, totalAmount },
          });
        }

        return res.json({
          success: true,
          data: filtered,
          categories,
          summary: { totalRecords: filtered.length, totalAmount },
        });
      }

      if (resource === "daily-monthly-report") {
        const { mode = "daily", startDate = "", endDate = "" } = req.query || {};
        const isMonthly = mode === "monthly";

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) {
          end.setHours(23, 59, 59, 999);
        }

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toBucketKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          const yyyy = d.getFullYear();
          const mm = String(d.getMonth() + 1).padStart(2, "0");
          const dd = String(d.getDate()).padStart(2, "0");
          return isMonthly ? `${yyyy}-${mm}` : `${yyyy}-${mm}-${dd}`;
        };

        const formatBucketLabel = (key) => {
          if (isMonthly) {
            const [yyyy, mm] = key.split("-");
            const d = new Date(Number(yyyy), Number(mm) - 1, 1);
            return d.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
          }
          const [yyyy, mm, dd] = key.split("-");
          return `${dd}-${mm}-${yyyy}`;
        };

        const [feeReceipts, registrations, invSell, invPurchase, otherIncomes, expenses] = await Promise.all([
          StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt").lean(),
          StudentRegistration.find({ school }).select("registrationFee createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean(),
          Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean(),
          Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean(),
        ]);

        const bucketMap = new Map();
        const addAmount = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toBucketKey(rawDate);
          if (!key) return;
          if (!bucketMap.has(key)) {
            bucketMap.set(key, {
              _id: key,
              sortKey: key,
              dateLabel: formatBucketLabel(key),
              feeIncome: 0,
              registrationFee: 0,
              inventoryIncome: 0,
              otherIncome: 0,
              totalIncome: 0,
              expense: 0,
              inventoryExpense: 0,
              totalExpense: 0,
              balance: 0,
            });
          }
          bucketMap.get(key)[field] += num;
        };

        feeReceipts.forEach((r) => addAmount(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid));
        registrations.forEach((r) => addAmount(r.createdAt, "registrationFee", r.registrationFee));
        invSell.forEach((r) => addAmount(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        otherIncomes.forEach((r) => addAmount(r.data?.date || r.createdAt, "otherIncome", r.data?.amount));
        expenses.forEach((r) => addAmount(r.data?.date || r.createdAt, "expense", r.data?.amount));
        invPurchase.forEach((r) => addAmount(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        const rows = Array.from(bucketMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => {
            const totalIncome = row.feeIncome + row.registrationFee + row.inventoryIncome + row.otherIncome;
            const totalExpense = row.expense + row.inventoryExpense;
            return {
              ...row,
              totalIncome,
              totalExpense,
              balance: totalIncome - totalExpense,
            };
          });

        const summary = {
          totalRecords: rows.length,
          totalIncome: rows.reduce((s, r) => s + r.totalIncome, 0),
          totalExpense: rows.reduce((s, r) => s + r.totalExpense, 0),
          balance: rows.reduce((s, r) => s + r.balance, 0),
        };

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "overall-summary") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toDateKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return "";
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        };

        const formatDateStr = (key) => {
          if (!key) return "-";
          const [y, m, d] = key.split("-");
          return `${d}-${m}-${y}`;
        };

        const isCashMethod = (m) => String(m || "").toLowerCase() === "cash";

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false"
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentMethod paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false"
            ? StudentRegistration.find({ school }).select("registrationFee paymentMethod currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const incomeRows = [];
        const expenseRows = [];

        // Group Fee Receipts by Date
        if (includeFee !== "false" && !categoryId) {
          const feeDayMap = new Map();
          feeReceipts.forEach((r) => {
            if (className && String(r.className || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            const rawDate = r.paymentDate || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(r.amountPaid || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            if (!feeDayMap.has(key)) {
              feeDayMap.set(key, { key, cash: 0, online: 0, amount: 0 });
            }
            const entry = feeDayMap.get(key);
            if (isCashMethod(r.paymentMethod)) entry.cash += amt;
            else entry.online += amt;
            entry.amount += amt;
          });

          Array.from(feeDayMap.values())
            .sort((a, b) => a.key.localeCompare(b.key))
            .forEach((item) => {
              incomeRows.push({
                _id: `fee-${item.key}`,
                sortKey: item.key,
                date: formatDateStr(item.key),
                category: "Fee",
                subCategory: "",
                description: "",
                type: "Fee",
                cashAmount: item.cash,
                onlineAmount: item.online,
                mode: item.cash && item.online ? `Cash ${item.cash} + Online ${item.online}` : item.cash ? "Cash" : "Online",
                amount: item.amount,
              });
            });

          registrations.forEach((r) => {
            if (className && String(r.currentClass || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.registrationFee || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const cash = isCashMethod(r.paymentMethod) ? amt : 0;
            const online = cash ? 0 : amt;
            incomeRows.push({
              _id: `reg-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Registration Fee",
              subCategory: "",
              description: "",
              type: "Fee",
              cashAmount: cash,
              onlineAmount: online,
              mode: r.paymentMethod || (cash ? "Cash" : "Online"),
              amount: amt,
            });
          });
        }

        // Inventory Income & Expense
        if (includeInventory !== "false" && !categoryId) {
          invSell.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `invs-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          invPurchase.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `invp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        // Account Incomes & Expenses
        if (includeAccount !== "false") {
          accountIncomes.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `inc-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Income",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Income",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          accountExpenses.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `exp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Expense",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        incomeRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
        expenseRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

        const incomeCash = incomeRows.reduce((s, r) => s + r.cashAmount, 0);
        const incomeOnline = incomeRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalIncome = incomeCash + incomeOnline;

        const expenseCash = expenseRows.reduce((s, r) => s + r.cashAmount, 0);
        const expenseOnline = expenseRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalExpense = expenseCash + expenseOnline;

        return res.json({
          success: true,
          data: { incomeRows, expenseRows },
          summary: {
            totalIncome,
            incomeCash,
            incomeOnline,
            totalExpense,
            expenseCash,
            expenseOnline,
            totalBalance: totalIncome - totalExpense,
          },
        });
      }

      if (resource === "group-wise-overall") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toMonthKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        };

        const formatMonthLabel = (key) => {
          const [yyyy, mm] = key.split("-");
          const d = new Date(Number(yyyy), Number(mm) - 1, 1);
          return `${d.toLocaleDateString("en-US", { month: "long" })} ${yyyy.slice(-2)}`;
        };

        const monthMap = new Map();
        const ensureMonth = (key) => {
          if (!monthMap.has(key)) {
            monthMap.set(key, {
              _id: key,
              sortKey: key,
              monthYear: formatMonthLabel(key),
              income: 0,
              expense: 0,
              feeIncome: 0,
              inventoryIncome: 0,
              inventoryExpense: 0,
              balance: 0,
            });
          }
          return monthMap.get(key);
        };

        if (start && end && !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start <= end) {
          const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
          const endMonth = new Date(end.getFullYear(), end.getMonth(), 1);
          while (cursor <= endMonth) {
            const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
            ensureMonth(key);
            cursor.setMonth(cursor.getMonth() + 1);
          }
        }

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false" && !categoryId
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false" && !categoryId
            ? StudentRegistration.find({ school }).select("registrationFee currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const addAmt = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toMonthKey(rawDate);
          if (!key) return;
          ensureMonth(key)[field] += num;
        };

        feeReceipts.forEach((r) => {
          if (className && String(r.className || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid);
        });

        registrations.forEach((r) => {
          if (className && String(r.currentClass || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.createdAt, "feeIncome", r.registrationFee);
        });

        invSell.forEach((r) => addAmt(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        invPurchase.forEach((r) => addAmt(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        accountIncomes.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "income", r.data?.amount);
        });

        accountExpenses.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "expense", r.data?.amount);
        });

        const rows = Array.from(monthMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => ({
            ...row,
            balance: row.income + row.feeIncome + row.inventoryIncome - (row.expense + row.inventoryExpense),
          }));

        const summary = rows.reduce(
          (acc, r) => ({
            income: acc.income + r.income,
            expense: acc.expense + r.expense,
            feeIncome: acc.feeIncome + r.feeIncome,
            inventoryIncome: acc.inventoryIncome + r.inventoryIncome,
            inventoryExpense: acc.inventoryExpense + r.inventoryExpense,
            balance: acc.balance + r.balance,
          }),
          { income: 0, expense: 0, feeIncome: 0, inventoryIncome: 0, inventoryExpense: 0, balance: 0 }
        );

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "account-head") {
        const { status = "", search = "" } = req.query || {};
        const [incomeDocs, expenseDocs] = await Promise.all([
          Account.find({ school, resource: "income" }).select("data").lean(),
          Account.find({ school, resource: "expenses" }).select("data").lean(),
        ]);

        const txMap = new Map();
        const addTx = (doc, sign) => {
          const headId = String(doc.data?.accountHeadId || doc.data?.accountId || "");
          if (!headId) return;
          txMap.set(headId, (txMap.get(headId) || 0) + sign * Number(doc.data?.amount || 0));
        };
        incomeDocs.forEach((d) => addTx(d, 1));
        expenseDocs.forEach((d) => addTx(d, -1));

        let enriched = allRecords.map((item) => {
          const d = item.data || {};
          const openingBalance = Number(d.openingBalance || 0);
          const transactionBalance = Number(txMap.get(String(item._id)) || 0);
          return {
            ...item,
            data: {
              ...d,
              accountName: d.accountName || d.name || "",
              openingBalance,
              transactionBalance,
              totalBalance: openingBalance + transactionBalance,
              accountType: d.accountType || "pettycash",
              accountNumber: d.accountNumber || "",
              ifscCode: d.ifscCode || "",
              note: d.note || "",
              isDefault: Boolean(d.isDefault),
            },
          };
        });

        if (status === "Active" || status === "Inactive") {
          enriched = enriched.filter((item) => (item.status || "Active") === status);
        }

        if (String(search).trim()) {
          const q = String(search).trim().toLowerCase();
          enriched = enriched.filter((item) =>
            String(item.data?.accountName || "").toLowerCase().includes(q)
          );
        }

        const summary = {
          totalRecords: allRecords.length,
          active: allRecords.filter((item) => (item.status || "Active") === "Active").length,
          totalBalance: enriched.reduce((sum, item) => sum + Number(item.data?.totalBalance || 0), 0),
        };

        return res.json({ success: true, data: enriched, summary });
      }

      if (resource === "income" || resource === "expenses") {
        const { status = "", startDate = "", endDate = "", name = "", accountHead = "" } = req.query || {};
        let filtered = allRecords;

        if (status === "Active" || status === "Inactive") {
          filtered = filtered.filter((item) => (item.status || "Active") === status);
        }

        if (startDate || endDate) {
          filtered = filtered.filter((item) => {
            const rawDate = item.data?.date || item.createdAt;
            if (!rawDate) return false;
            const d = new Date(rawDate);
            if (Number.isNaN(d.getTime())) return false;
            if (startDate) {
              const s = new Date(startDate);
              if (!Number.isNaN(s.getTime()) && d < s) return false;
            }
            if (endDate) {
              const e = new Date(endDate);
              e.setHours(23, 59, 59, 999);
              if (!Number.isNaN(e.getTime()) && d > e) return false;
            }
            return true;
          });
        }

        if (String(name).trim()) {
          const q = String(name).trim().toLowerCase();
          filtered = filtered.filter((item) =>
            String(item.data?.sourceName || item.data?.name || "").toLowerCase().includes(q)
          );
        }

        if (String(accountHead).trim()) {
          const q = String(accountHead).trim().toLowerCase();
          filtered = filtered.filter((item) =>
            String(item.data?.accountHeadName || "").toLowerCase().includes(q)
          );
        }

        const summary = {
          totalRecords: filtered.length,
          totalAmount: filtered.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0),
        };

        return res.json({ success: true, data: filtered, summary });
      }

      if (resource === "income-report" || resource === "expense-report") {
        const isExpense = resource === "expense-report";
        const dataResource = isExpense ? "expenses" : "income";
        const catResource = isExpense ? "expense-category" : "income-category";

        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          paymentMethod = "",
          groupByCategory = "false",
        } = req.query || {};

        const [txDocs, categoryDocs] = await Promise.all([
          Account.find({ school, resource: dataResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
          Account.find({ school, resource: catResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
        ]);

        const categories = categoryDocs
          .map((c) => ({
            _id: String(c._id),
            name: c.data?.name || c.data?.head || c.data?.categoryName || "",
          }))
          .filter((c) => c.name);

        let filtered = txDocs;

        if (startDate || endDate) {
          filtered = filtered.filter((item) => {
            const rawDate = item.data?.date || item.createdAt;
            if (!rawDate) return false;
            const d = new Date(rawDate);
            if (Number.isNaN(d.getTime())) return false;
            if (startDate) {
              const s = new Date(startDate);
              if (!Number.isNaN(s.getTime()) && d < s) return false;
            }
            if (endDate) {
              const e = new Date(endDate);
              e.setHours(23, 59, 59, 999);
              if (!Number.isNaN(e.getTime()) && d > e) return false;
            }
            return true;
          });
        }

        if (categoryId) {
          filtered = filtered.filter((item) => String(item.data?.accountTypeId || "") === String(categoryId));
        }

        if (paymentMethod) {
          filtered = filtered.filter((item) => String(item.data?.paymentMethod || "") === String(paymentMethod));
        }

        const totalAmount = filtered.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0);

        if (groupByCategory === "true") {
          const groupMap = new Map();
          filtered.forEach((item) => {
            const head = item.data?.accountTypeName || "Uncategorized";
            if (!groupMap.has(head)) {
              groupMap.set(head, { _id: head, head, totalAmount: 0, count: 0 });
            }
            const g = groupMap.get(head);
            g.totalAmount += Number(item.data?.amount || 0);
            g.count += 1;
          });
          const grouped = Array.from(groupMap.values());
          return res.json({
            success: true,
            data: grouped,
            categories,
            summary: { totalRecords: grouped.length, totalAmount },
          });
        }

        return res.json({
          success: true,
          data: filtered,
          categories,
          summary: { totalRecords: filtered.length, totalAmount },
        });
      }

      if (resource === "daily-monthly-report") {
        const { mode = "daily", startDate = "", endDate = "" } = req.query || {};
        const isMonthly = mode === "monthly";

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) {
          end.setHours(23, 59, 59, 999);
        }

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toBucketKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          const yyyy = d.getFullYear();
          const mm = String(d.getMonth() + 1).padStart(2, "0");
          const dd = String(d.getDate()).padStart(2, "0");
          return isMonthly ? `${yyyy}-${mm}` : `${yyyy}-${mm}-${dd}`;
        };

        const formatBucketLabel = (key) => {
          if (isMonthly) {
            const [yyyy, mm] = key.split("-");
            const d = new Date(Number(yyyy), Number(mm) - 1, 1);
            return d.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
          }
          const [yyyy, mm, dd] = key.split("-");
          return `${dd}-${mm}-${yyyy}`;
        };

        const [feeReceipts, registrations, invSell, invPurchase, otherIncomes, expenses] = await Promise.all([
          StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt").lean(),
          StudentRegistration.find({ school }).select("registrationFee createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean(),
          Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean(),
          Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean(),
        ]);

        const bucketMap = new Map();
        const addAmount = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toBucketKey(rawDate);
          if (!key) return;
          if (!bucketMap.has(key)) {
            bucketMap.set(key, {
              _id: key,
              sortKey: key,
              dateLabel: formatBucketLabel(key),
              feeIncome: 0,
              registrationFee: 0,
              inventoryIncome: 0,
              otherIncome: 0,
              totalIncome: 0,
              expense: 0,
              inventoryExpense: 0,
              totalExpense: 0,
              balance: 0,
            });
          }
          bucketMap.get(key)[field] += num;
        };

        feeReceipts.forEach((r) => addAmount(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid));
        registrations.forEach((r) => addAmount(r.createdAt, "registrationFee", r.registrationFee));
        invSell.forEach((r) => addAmount(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        otherIncomes.forEach((r) => addAmount(r.data?.date || r.createdAt, "otherIncome", r.data?.amount));
        expenses.forEach((r) => addAmount(r.data?.date || r.createdAt, "expense", r.data?.amount));
        invPurchase.forEach((r) => addAmount(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        const rows = Array.from(bucketMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => {
            const totalIncome = row.feeIncome + row.registrationFee + row.inventoryIncome + row.otherIncome;
            const totalExpense = row.expense + row.inventoryExpense;
            return {
              ...row,
              totalIncome,
              totalExpense,
              balance: totalIncome - totalExpense,
            };
          });

        const summary = {
          totalRecords: rows.length,
          totalIncome: rows.reduce((s, r) => s + r.totalIncome, 0),
          totalExpense: rows.reduce((s, r) => s + r.totalExpense, 0),
          balance: rows.reduce((s, r) => s + r.balance, 0),
        };

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "overall-summary") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toDateKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return "";
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        };

        const formatDateStr = (key) => {
          if (!key) return "-";
          const [y, m, d] = key.split("-");
          return `${d}-${m}-${y}`;
        };

        const isCashMethod = (m) => String(m || "").toLowerCase() === "cash";

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false"
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentMethod paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false"
            ? StudentRegistration.find({ school }).select("registrationFee paymentMethod currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const incomeRows = [];
        const expenseRows = [];

        // Group Fee Receipts by Date
        if (includeFee !== "false" && !categoryId) {
          const feeDayMap = new Map();
          feeReceipts.forEach((r) => {
            if (className && String(r.className || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            const rawDate = r.paymentDate || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(r.amountPaid || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            if (!feeDayMap.has(key)) {
              feeDayMap.set(key, { key, cash: 0, online: 0, amount: 0 });
            }
            const entry = feeDayMap.get(key);
            if (isCashMethod(r.paymentMethod)) entry.cash += amt;
            else entry.online += amt;
            entry.amount += amt;
          });

          Array.from(feeDayMap.values())
            .sort((a, b) => a.key.localeCompare(b.key))
            .forEach((item) => {
              incomeRows.push({
                _id: `fee-${item.key}`,
                sortKey: item.key,
                date: formatDateStr(item.key),
                category: "Fee",
                subCategory: "",
                description: "",
                type: "Fee",
                cashAmount: item.cash,
                onlineAmount: item.online,
                mode: item.cash && item.online ? `Cash ${item.cash} + Online ${item.online}` : item.cash ? "Cash" : "Online",
                amount: item.amount,
              });
            });

          registrations.forEach((r) => {
            if (className && String(r.currentClass || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.registrationFee || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const cash = isCashMethod(r.paymentMethod) ? amt : 0;
            const online = cash ? 0 : amt;
            incomeRows.push({
              _id: `reg-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Registration Fee",
              subCategory: "",
              description: "",
              type: "Fee",
              cashAmount: cash,
              onlineAmount: online,
              mode: r.paymentMethod || (cash ? "Cash" : "Online"),
              amount: amt,
            });
          });
        }

        // Inventory Income & Expense
        if (includeInventory !== "false" && !categoryId) {
          invSell.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `invs-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          invPurchase.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `invp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        // Account Incomes & Expenses
        if (includeAccount !== "false") {
          accountIncomes.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `inc-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Income",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Income",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          accountExpenses.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `exp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Expense",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        incomeRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
        expenseRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

        const incomeCash = incomeRows.reduce((s, r) => s + r.cashAmount, 0);
        const incomeOnline = incomeRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalIncome = incomeCash + incomeOnline;

        const expenseCash = expenseRows.reduce((s, r) => s + r.cashAmount, 0);
        const expenseOnline = expenseRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalExpense = expenseCash + expenseOnline;

        return res.json({
          success: true,
          data: { incomeRows, expenseRows },
          summary: {
            totalIncome,
            incomeCash,
            incomeOnline,
            totalExpense,
            expenseCash,
            expenseOnline,
            totalBalance: totalIncome - totalExpense,
          },
        });
      }

      if (resource === "group-wise-overall") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toMonthKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        };

        const formatMonthLabel = (key) => {
          const [yyyy, mm] = key.split("-");
          const d = new Date(Number(yyyy), Number(mm) - 1, 1);
          return `${d.toLocaleDateString("en-US", { month: "long" })} ${yyyy.slice(-2)}`;
        };

        const monthMap = new Map();
        const ensureMonth = (key) => {
          if (!monthMap.has(key)) {
            monthMap.set(key, {
              _id: key,
              sortKey: key,
              monthYear: formatMonthLabel(key),
              income: 0,
              expense: 0,
              feeIncome: 0,
              inventoryIncome: 0,
              inventoryExpense: 0,
              balance: 0,
            });
          }
          return monthMap.get(key);
        };

        if (start && end && !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start <= end) {
          const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
          const endMonth = new Date(end.getFullYear(), end.getMonth(), 1);
          while (cursor <= endMonth) {
            const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
            ensureMonth(key);
            cursor.setMonth(cursor.getMonth() + 1);
          }
        }

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false" && !categoryId
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false" && !categoryId
            ? StudentRegistration.find({ school }).select("registrationFee currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const addAmt = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toMonthKey(rawDate);
          if (!key) return;
          ensureMonth(key)[field] += num;
        };

        feeReceipts.forEach((r) => {
          if (className && String(r.className || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid);
        });

        registrations.forEach((r) => {
          if (className && String(r.currentClass || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.createdAt, "feeIncome", r.registrationFee);
        });

        invSell.forEach((r) => addAmt(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        invPurchase.forEach((r) => addAmt(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        accountIncomes.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "income", r.data?.amount);
        });

        accountExpenses.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "expense", r.data?.amount);
        });

        const rows = Array.from(monthMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => ({
            ...row,
            balance: row.income + row.feeIncome + row.inventoryIncome - (row.expense + row.inventoryExpense),
          }));

        const summary = rows.reduce(
          (acc, r) => ({
            income: acc.income + r.income,
            expense: acc.expense + r.expense,
            feeIncome: acc.feeIncome + r.feeIncome,
            inventoryIncome: acc.inventoryIncome + r.inventoryIncome,
            inventoryExpense: acc.inventoryExpense + r.inventoryExpense,
            balance: acc.balance + r.balance,
          }),
          { income: 0, expense: 0, feeIncome: 0, inventoryIncome: 0, inventoryExpense: 0, balance: 0 }
        );

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "event-collections") {
        const { search = "", status = "" } = req.query || {};
        let filtered = allRecords;

        if (status && EVENT_COLLECTION_STATUSES.has(status)) {
          filtered = filtered.filter((item) => item.status === status);
        }

        if (String(search).trim()) {
          const q = String(search).trim().toLowerCase();
          filtered = filtered.filter((item) => {
            const d = item.data || {};
            return (
              String(d.title || "").toLowerCase().includes(q) ||
              String(d.details || "").toLowerCase().includes(q) ||
              String(d.remarks || "").toLowerCase().includes(q) ||
              String(d.collectionCode || "").toLowerCase().includes(q)
            );
          });
        }

        const collectedAmount = filtered.reduce((sum, item) => sum + Number(item.data?.collectedAmount || 0), 0);
        const paymentsCount = filtered.reduce((sum, item) => sum + Number(item.data?.paymentsCount || 0), 0);
        const openCollections = allRecords.filter((item) => item.status === "Open").length;

        const summary = {
          collectedAmount,
          paymentsCount,
          openCollections,
          totalCollections: allRecords.length,
        };

        return res.json({ success: true, data: filtered, summary });
      }

      if (resource === "income-report" || resource === "expense-report") {
        const isExpense = resource === "expense-report";
        const dataResource = isExpense ? "expenses" : "income";
        const catResource = isExpense ? "expense-category" : "income-category";

        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          paymentMethod = "",
          groupByCategory = "false",
        } = req.query || {};

        const [txDocs, categoryDocs] = await Promise.all([
          Account.find({ school, resource: dataResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
          Account.find({ school, resource: catResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
        ]);

        const categories = categoryDocs
          .map((c) => ({
            _id: String(c._id),
            name: c.data?.name || c.data?.head || c.data?.categoryName || "",
          }))
          .filter((c) => c.name);

        let filtered = txDocs;

        if (startDate || endDate) {
          filtered = filtered.filter((item) => {
            const rawDate = item.data?.date || item.createdAt;
            if (!rawDate) return false;
            const d = new Date(rawDate);
            if (Number.isNaN(d.getTime())) return false;
            if (startDate) {
              const s = new Date(startDate);
              if (!Number.isNaN(s.getTime()) && d < s) return false;
            }
            if (endDate) {
              const e = new Date(endDate);
              e.setHours(23, 59, 59, 999);
              if (!Number.isNaN(e.getTime()) && d > e) return false;
            }
            return true;
          });
        }

        if (categoryId) {
          filtered = filtered.filter((item) => String(item.data?.accountTypeId || "") === String(categoryId));
        }

        if (paymentMethod) {
          filtered = filtered.filter((item) => String(item.data?.paymentMethod || "") === String(paymentMethod));
        }

        const totalAmount = filtered.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0);

        if (groupByCategory === "true") {
          const groupMap = new Map();
          filtered.forEach((item) => {
            const head = item.data?.accountTypeName || "Uncategorized";
            if (!groupMap.has(head)) {
              groupMap.set(head, { _id: head, head, totalAmount: 0, count: 0 });
            }
            const g = groupMap.get(head);
            g.totalAmount += Number(item.data?.amount || 0);
            g.count += 1;
          });
          const grouped = Array.from(groupMap.values());
          return res.json({
            success: true,
            data: grouped,
            categories,
            summary: { totalRecords: grouped.length, totalAmount },
          });
        }

        return res.json({
          success: true,
          data: filtered,
          categories,
          summary: { totalRecords: filtered.length, totalAmount },
        });
      }

      if (resource === "daily-monthly-report") {
        const { mode = "daily", startDate = "", endDate = "" } = req.query || {};
        const isMonthly = mode === "monthly";

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) {
          end.setHours(23, 59, 59, 999);
        }

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toBucketKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          const yyyy = d.getFullYear();
          const mm = String(d.getMonth() + 1).padStart(2, "0");
          const dd = String(d.getDate()).padStart(2, "0");
          return isMonthly ? `${yyyy}-${mm}` : `${yyyy}-${mm}-${dd}`;
        };

        const formatBucketLabel = (key) => {
          if (isMonthly) {
            const [yyyy, mm] = key.split("-");
            const d = new Date(Number(yyyy), Number(mm) - 1, 1);
            return d.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
          }
          const [yyyy, mm, dd] = key.split("-");
          return `${dd}-${mm}-${yyyy}`;
        };

        const [feeReceipts, registrations, invSell, invPurchase, otherIncomes, expenses] = await Promise.all([
          StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt").lean(),
          StudentRegistration.find({ school }).select("registrationFee createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean(),
          Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean(),
          Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean(),
        ]);

        const bucketMap = new Map();
        const addAmount = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toBucketKey(rawDate);
          if (!key) return;
          if (!bucketMap.has(key)) {
            bucketMap.set(key, {
              _id: key,
              sortKey: key,
              dateLabel: formatBucketLabel(key),
              feeIncome: 0,
              registrationFee: 0,
              inventoryIncome: 0,
              otherIncome: 0,
              totalIncome: 0,
              expense: 0,
              inventoryExpense: 0,
              totalExpense: 0,
              balance: 0,
            });
          }
          bucketMap.get(key)[field] += num;
        };

        feeReceipts.forEach((r) => addAmount(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid));
        registrations.forEach((r) => addAmount(r.createdAt, "registrationFee", r.registrationFee));
        invSell.forEach((r) => addAmount(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        otherIncomes.forEach((r) => addAmount(r.data?.date || r.createdAt, "otherIncome", r.data?.amount));
        expenses.forEach((r) => addAmount(r.data?.date || r.createdAt, "expense", r.data?.amount));
        invPurchase.forEach((r) => addAmount(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        const rows = Array.from(bucketMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => {
            const totalIncome = row.feeIncome + row.registrationFee + row.inventoryIncome + row.otherIncome;
            const totalExpense = row.expense + row.inventoryExpense;
            return {
              ...row,
              totalIncome,
              totalExpense,
              balance: totalIncome - totalExpense,
            };
          });

        const summary = {
          totalRecords: rows.length,
          totalIncome: rows.reduce((s, r) => s + r.totalIncome, 0),
          totalExpense: rows.reduce((s, r) => s + r.totalExpense, 0),
          balance: rows.reduce((s, r) => s + r.balance, 0),
        };

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "overall-summary") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toDateKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return "";
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        };

        const formatDateStr = (key) => {
          if (!key) return "-";
          const [y, m, d] = key.split("-");
          return `${d}-${m}-${y}`;
        };

        const isCashMethod = (m) => String(m || "").toLowerCase() === "cash";

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false"
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentMethod paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false"
            ? StudentRegistration.find({ school }).select("registrationFee paymentMethod currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const incomeRows = [];
        const expenseRows = [];

        // Group Fee Receipts by Date
        if (includeFee !== "false" && !categoryId) {
          const feeDayMap = new Map();
          feeReceipts.forEach((r) => {
            if (className && String(r.className || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            const rawDate = r.paymentDate || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(r.amountPaid || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            if (!feeDayMap.has(key)) {
              feeDayMap.set(key, { key, cash: 0, online: 0, amount: 0 });
            }
            const entry = feeDayMap.get(key);
            if (isCashMethod(r.paymentMethod)) entry.cash += amt;
            else entry.online += amt;
            entry.amount += amt;
          });

          Array.from(feeDayMap.values())
            .sort((a, b) => a.key.localeCompare(b.key))
            .forEach((item) => {
              incomeRows.push({
                _id: `fee-${item.key}`,
                sortKey: item.key,
                date: formatDateStr(item.key),
                category: "Fee",
                subCategory: "",
                description: "",
                type: "Fee",
                cashAmount: item.cash,
                onlineAmount: item.online,
                mode: item.cash && item.online ? `Cash ${item.cash} + Online ${item.online}` : item.cash ? "Cash" : "Online",
                amount: item.amount,
              });
            });

          registrations.forEach((r) => {
            if (className && String(r.currentClass || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.registrationFee || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const cash = isCashMethod(r.paymentMethod) ? amt : 0;
            const online = cash ? 0 : amt;
            incomeRows.push({
              _id: `reg-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Registration Fee",
              subCategory: "",
              description: "",
              type: "Fee",
              cashAmount: cash,
              onlineAmount: online,
              mode: r.paymentMethod || (cash ? "Cash" : "Online"),
              amount: amt,
            });
          });
        }

        // Inventory Income & Expense
        if (includeInventory !== "false" && !categoryId) {
          invSell.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `invs-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          invPurchase.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `invp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        // Account Incomes & Expenses
        if (includeAccount !== "false") {
          accountIncomes.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `inc-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Income",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Income",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          accountExpenses.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `exp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Expense",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        incomeRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
        expenseRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

        const incomeCash = incomeRows.reduce((s, r) => s + r.cashAmount, 0);
        const incomeOnline = incomeRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalIncome = incomeCash + incomeOnline;

        const expenseCash = expenseRows.reduce((s, r) => s + r.cashAmount, 0);
        const expenseOnline = expenseRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalExpense = expenseCash + expenseOnline;

        return res.json({
          success: true,
          data: { incomeRows, expenseRows },
          summary: {
            totalIncome,
            incomeCash,
            incomeOnline,
            totalExpense,
            expenseCash,
            expenseOnline,
            totalBalance: totalIncome - totalExpense,
          },
        });
      }

      if (resource === "group-wise-overall") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toMonthKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        };

        const formatMonthLabel = (key) => {
          const [yyyy, mm] = key.split("-");
          const d = new Date(Number(yyyy), Number(mm) - 1, 1);
          return `${d.toLocaleDateString("en-US", { month: "long" })} ${yyyy.slice(-2)}`;
        };

        const monthMap = new Map();
        const ensureMonth = (key) => {
          if (!monthMap.has(key)) {
            monthMap.set(key, {
              _id: key,
              sortKey: key,
              monthYear: formatMonthLabel(key),
              income: 0,
              expense: 0,
              feeIncome: 0,
              inventoryIncome: 0,
              inventoryExpense: 0,
              balance: 0,
            });
          }
          return monthMap.get(key);
        };

        if (start && end && !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start <= end) {
          const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
          const endMonth = new Date(end.getFullYear(), end.getMonth(), 1);
          while (cursor <= endMonth) {
            const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
            ensureMonth(key);
            cursor.setMonth(cursor.getMonth() + 1);
          }
        }

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false" && !categoryId
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false" && !categoryId
            ? StudentRegistration.find({ school }).select("registrationFee currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const addAmt = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toMonthKey(rawDate);
          if (!key) return;
          ensureMonth(key)[field] += num;
        };

        feeReceipts.forEach((r) => {
          if (className && String(r.className || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid);
        });

        registrations.forEach((r) => {
          if (className && String(r.currentClass || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.createdAt, "feeIncome", r.registrationFee);
        });

        invSell.forEach((r) => addAmt(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        invPurchase.forEach((r) => addAmt(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        accountIncomes.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "income", r.data?.amount);
        });

        accountExpenses.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "expense", r.data?.amount);
        });

        const rows = Array.from(monthMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => ({
            ...row,
            balance: row.income + row.feeIncome + row.inventoryIncome - (row.expense + row.inventoryExpense),
          }));

        const summary = rows.reduce(
          (acc, r) => ({
            income: acc.income + r.income,
            expense: acc.expense + r.expense,
            feeIncome: acc.feeIncome + r.feeIncome,
            inventoryIncome: acc.inventoryIncome + r.inventoryIncome,
            inventoryExpense: acc.inventoryExpense + r.inventoryExpense,
            balance: acc.balance + r.balance,
          }),
          { income: 0, expense: 0, feeIncome: 0, inventoryIncome: 0, inventoryExpense: 0, balance: 0 }
        );

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "account-head") {
        const { status = "", search = "" } = req.query || {};
        const [incomeDocs, expenseDocs] = await Promise.all([
          Account.find({ school, resource: "income" }).select("data").lean(),
          Account.find({ school, resource: "expenses" }).select("data").lean(),
        ]);

        const txMap = new Map();
        const addTx = (doc, sign) => {
          const headId = String(doc.data?.accountHeadId || doc.data?.accountId || "");
          if (!headId) return;
          txMap.set(headId, (txMap.get(headId) || 0) + sign * Number(doc.data?.amount || 0));
        };
        incomeDocs.forEach((d) => addTx(d, 1));
        expenseDocs.forEach((d) => addTx(d, -1));

        let enriched = allRecords.map((item) => {
          const d = item.data || {};
          const openingBalance = Number(d.openingBalance || 0);
          const transactionBalance = Number(txMap.get(String(item._id)) || 0);
          return {
            ...item,
            data: {
              ...d,
              accountName: d.accountName || d.name || "",
              openingBalance,
              transactionBalance,
              totalBalance: openingBalance + transactionBalance,
              accountType: d.accountType || "pettycash",
              accountNumber: d.accountNumber || "",
              ifscCode: d.ifscCode || "",
              note: d.note || "",
              isDefault: Boolean(d.isDefault),
            },
          };
        });

        if (status === "Active" || status === "Inactive") {
          enriched = enriched.filter((item) => (item.status || "Active") === status);
        }

        if (String(search).trim()) {
          const q = String(search).trim().toLowerCase();
          enriched = enriched.filter((item) =>
            String(item.data?.accountName || "").toLowerCase().includes(q)
          );
        }

        const summary = {
          totalRecords: allRecords.length,
          active: allRecords.filter((item) => (item.status || "Active") === "Active").length,
          totalBalance: enriched.reduce((sum, item) => sum + Number(item.data?.totalBalance || 0), 0),
        };

        return res.json({ success: true, data: enriched, summary });
      }

      if (resource === "income" || resource === "expenses") {
        const { status = "", startDate = "", endDate = "", name = "", accountHead = "" } = req.query || {};
        let filtered = allRecords;

        if (status === "Active" || status === "Inactive") {
          filtered = filtered.filter((item) => (item.status || "Active") === status);
        }

        if (startDate || endDate) {
          filtered = filtered.filter((item) => {
            const rawDate = item.data?.date || item.createdAt;
            if (!rawDate) return false;
            const d = new Date(rawDate);
            if (Number.isNaN(d.getTime())) return false;
            if (startDate) {
              const s = new Date(startDate);
              if (!Number.isNaN(s.getTime()) && d < s) return false;
            }
            if (endDate) {
              const e = new Date(endDate);
              e.setHours(23, 59, 59, 999);
              if (!Number.isNaN(e.getTime()) && d > e) return false;
            }
            return true;
          });
        }

        if (String(name).trim()) {
          const q = String(name).trim().toLowerCase();
          filtered = filtered.filter((item) =>
            String(item.data?.sourceName || item.data?.name || "").toLowerCase().includes(q)
          );
        }

        if (String(accountHead).trim()) {
          const q = String(accountHead).trim().toLowerCase();
          filtered = filtered.filter((item) =>
            String(item.data?.accountHeadName || "").toLowerCase().includes(q)
          );
        }

        const summary = {
          totalRecords: filtered.length,
          totalAmount: filtered.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0),
        };

        return res.json({ success: true, data: filtered, summary });
      }

      if (resource === "income-report" || resource === "expense-report") {
        const isExpense = resource === "expense-report";
        const dataResource = isExpense ? "expenses" : "income";
        const catResource = isExpense ? "expense-category" : "income-category";

        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          paymentMethod = "",
          groupByCategory = "false",
        } = req.query || {};

        const [txDocs, categoryDocs] = await Promise.all([
          Account.find({ school, resource: dataResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
          Account.find({ school, resource: catResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
        ]);

        const categories = categoryDocs
          .map((c) => ({
            _id: String(c._id),
            name: c.data?.name || c.data?.head || c.data?.categoryName || "",
          }))
          .filter((c) => c.name);

        let filtered = txDocs;

        if (startDate || endDate) {
          filtered = filtered.filter((item) => {
            const rawDate = item.data?.date || item.createdAt;
            if (!rawDate) return false;
            const d = new Date(rawDate);
            if (Number.isNaN(d.getTime())) return false;
            if (startDate) {
              const s = new Date(startDate);
              if (!Number.isNaN(s.getTime()) && d < s) return false;
            }
            if (endDate) {
              const e = new Date(endDate);
              e.setHours(23, 59, 59, 999);
              if (!Number.isNaN(e.getTime()) && d > e) return false;
            }
            return true;
          });
        }

        if (categoryId) {
          filtered = filtered.filter((item) => String(item.data?.accountTypeId || "") === String(categoryId));
        }

        if (paymentMethod) {
          filtered = filtered.filter((item) => String(item.data?.paymentMethod || "") === String(paymentMethod));
        }

        const totalAmount = filtered.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0);

        if (groupByCategory === "true") {
          const groupMap = new Map();
          filtered.forEach((item) => {
            const head = item.data?.accountTypeName || "Uncategorized";
            if (!groupMap.has(head)) {
              groupMap.set(head, { _id: head, head, totalAmount: 0, count: 0 });
            }
            const g = groupMap.get(head);
            g.totalAmount += Number(item.data?.amount || 0);
            g.count += 1;
          });
          const grouped = Array.from(groupMap.values());
          return res.json({
            success: true,
            data: grouped,
            categories,
            summary: { totalRecords: grouped.length, totalAmount },
          });
        }

        return res.json({
          success: true,
          data: filtered,
          categories,
          summary: { totalRecords: filtered.length, totalAmount },
        });
      }

      if (resource === "daily-monthly-report") {
        const { mode = "daily", startDate = "", endDate = "" } = req.query || {};
        const isMonthly = mode === "monthly";

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) {
          end.setHours(23, 59, 59, 999);
        }

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toBucketKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          const yyyy = d.getFullYear();
          const mm = String(d.getMonth() + 1).padStart(2, "0");
          const dd = String(d.getDate()).padStart(2, "0");
          return isMonthly ? `${yyyy}-${mm}` : `${yyyy}-${mm}-${dd}`;
        };

        const formatBucketLabel = (key) => {
          if (isMonthly) {
            const [yyyy, mm] = key.split("-");
            const d = new Date(Number(yyyy), Number(mm) - 1, 1);
            return d.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
          }
          const [yyyy, mm, dd] = key.split("-");
          return `${dd}-${mm}-${yyyy}`;
        };

        const [feeReceipts, registrations, invSell, invPurchase, otherIncomes, expenses] = await Promise.all([
          StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt").lean(),
          StudentRegistration.find({ school }).select("registrationFee createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean(),
          Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean(),
          Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean(),
        ]);

        const bucketMap = new Map();
        const addAmount = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toBucketKey(rawDate);
          if (!key) return;
          if (!bucketMap.has(key)) {
            bucketMap.set(key, {
              _id: key,
              sortKey: key,
              dateLabel: formatBucketLabel(key),
              feeIncome: 0,
              registrationFee: 0,
              inventoryIncome: 0,
              otherIncome: 0,
              totalIncome: 0,
              expense: 0,
              inventoryExpense: 0,
              totalExpense: 0,
              balance: 0,
            });
          }
          bucketMap.get(key)[field] += num;
        };

        feeReceipts.forEach((r) => addAmount(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid));
        registrations.forEach((r) => addAmount(r.createdAt, "registrationFee", r.registrationFee));
        invSell.forEach((r) => addAmount(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        otherIncomes.forEach((r) => addAmount(r.data?.date || r.createdAt, "otherIncome", r.data?.amount));
        expenses.forEach((r) => addAmount(r.data?.date || r.createdAt, "expense", r.data?.amount));
        invPurchase.forEach((r) => addAmount(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        const rows = Array.from(bucketMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => {
            const totalIncome = row.feeIncome + row.registrationFee + row.inventoryIncome + row.otherIncome;
            const totalExpense = row.expense + row.inventoryExpense;
            return {
              ...row,
              totalIncome,
              totalExpense,
              balance: totalIncome - totalExpense,
            };
          });

        const summary = {
          totalRecords: rows.length,
          totalIncome: rows.reduce((s, r) => s + r.totalIncome, 0),
          totalExpense: rows.reduce((s, r) => s + r.totalExpense, 0),
          balance: rows.reduce((s, r) => s + r.balance, 0),
        };

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "overall-summary") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toDateKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return "";
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        };

        const formatDateStr = (key) => {
          if (!key) return "-";
          const [y, m, d] = key.split("-");
          return `${d}-${m}-${y}`;
        };

        const isCashMethod = (m) => String(m || "").toLowerCase() === "cash";

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false"
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentMethod paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false"
            ? StudentRegistration.find({ school }).select("registrationFee paymentMethod currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const incomeRows = [];
        const expenseRows = [];

        // Group Fee Receipts by Date
        if (includeFee !== "false" && !categoryId) {
          const feeDayMap = new Map();
          feeReceipts.forEach((r) => {
            if (className && String(r.className || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            const rawDate = r.paymentDate || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(r.amountPaid || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            if (!feeDayMap.has(key)) {
              feeDayMap.set(key, { key, cash: 0, online: 0, amount: 0 });
            }
            const entry = feeDayMap.get(key);
            if (isCashMethod(r.paymentMethod)) entry.cash += amt;
            else entry.online += amt;
            entry.amount += amt;
          });

          Array.from(feeDayMap.values())
            .sort((a, b) => a.key.localeCompare(b.key))
            .forEach((item) => {
              incomeRows.push({
                _id: `fee-${item.key}`,
                sortKey: item.key,
                date: formatDateStr(item.key),
                category: "Fee",
                subCategory: "",
                description: "",
                type: "Fee",
                cashAmount: item.cash,
                onlineAmount: item.online,
                mode: item.cash && item.online ? `Cash ${item.cash} + Online ${item.online}` : item.cash ? "Cash" : "Online",
                amount: item.amount,
              });
            });

          registrations.forEach((r) => {
            if (className && String(r.currentClass || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.registrationFee || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const cash = isCashMethod(r.paymentMethod) ? amt : 0;
            const online = cash ? 0 : amt;
            incomeRows.push({
              _id: `reg-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Registration Fee",
              subCategory: "",
              description: "",
              type: "Fee",
              cashAmount: cash,
              onlineAmount: online,
              mode: r.paymentMethod || (cash ? "Cash" : "Online"),
              amount: amt,
            });
          });
        }

        // Inventory Income & Expense
        if (includeInventory !== "false" && !categoryId) {
          invSell.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `invs-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          invPurchase.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `invp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        // Account Incomes & Expenses
        if (includeAccount !== "false") {
          accountIncomes.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `inc-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Income",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Income",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          accountExpenses.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `exp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Expense",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        incomeRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
        expenseRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

        const incomeCash = incomeRows.reduce((s, r) => s + r.cashAmount, 0);
        const incomeOnline = incomeRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalIncome = incomeCash + incomeOnline;

        const expenseCash = expenseRows.reduce((s, r) => s + r.cashAmount, 0);
        const expenseOnline = expenseRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalExpense = expenseCash + expenseOnline;

        return res.json({
          success: true,
          data: { incomeRows, expenseRows },
          summary: {
            totalIncome,
            incomeCash,
            incomeOnline,
            totalExpense,
            expenseCash,
            expenseOnline,
            totalBalance: totalIncome - totalExpense,
          },
        });
      }

      if (resource === "group-wise-overall") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toMonthKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        };

        const formatMonthLabel = (key) => {
          const [yyyy, mm] = key.split("-");
          const d = new Date(Number(yyyy), Number(mm) - 1, 1);
          return `${d.toLocaleDateString("en-US", { month: "long" })} ${yyyy.slice(-2)}`;
        };

        const monthMap = new Map();
        const ensureMonth = (key) => {
          if (!monthMap.has(key)) {
            monthMap.set(key, {
              _id: key,
              sortKey: key,
              monthYear: formatMonthLabel(key),
              income: 0,
              expense: 0,
              feeIncome: 0,
              inventoryIncome: 0,
              inventoryExpense: 0,
              balance: 0,
            });
          }
          return monthMap.get(key);
        };

        if (start && end && !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start <= end) {
          const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
          const endMonth = new Date(end.getFullYear(), end.getMonth(), 1);
          while (cursor <= endMonth) {
            const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
            ensureMonth(key);
            cursor.setMonth(cursor.getMonth() + 1);
          }
        }

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false" && !categoryId
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false" && !categoryId
            ? StudentRegistration.find({ school }).select("registrationFee currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const addAmt = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toMonthKey(rawDate);
          if (!key) return;
          ensureMonth(key)[field] += num;
        };

        feeReceipts.forEach((r) => {
          if (className && String(r.className || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid);
        });

        registrations.forEach((r) => {
          if (className && String(r.currentClass || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.createdAt, "feeIncome", r.registrationFee);
        });

        invSell.forEach((r) => addAmt(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        invPurchase.forEach((r) => addAmt(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        accountIncomes.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "income", r.data?.amount);
        });

        accountExpenses.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "expense", r.data?.amount);
        });

        const rows = Array.from(monthMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => ({
            ...row,
            balance: row.income + row.feeIncome + row.inventoryIncome - (row.expense + row.inventoryExpense),
          }));

        const summary = rows.reduce(
          (acc, r) => ({
            income: acc.income + r.income,
            expense: acc.expense + r.expense,
            feeIncome: acc.feeIncome + r.feeIncome,
            inventoryIncome: acc.inventoryIncome + r.inventoryIncome,
            inventoryExpense: acc.inventoryExpense + r.inventoryExpense,
            balance: acc.balance + r.balance,
          }),
          { income: 0, expense: 0, feeIncome: 0, inventoryIncome: 0, inventoryExpense: 0, balance: 0 }
        );

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "income-category" || resource === "expense-category") {
        const { status = "" } = req.query || {};
        let filtered = allRecords;
        if (status === "Active" || status === "Inactive") {
          filtered = filtered.filter((item) => (item.status || "Active") === status);
        }
        const summary = {
          totalRecords: allRecords.length,
          active: allRecords.filter((item) => (item.status || "Active") === "Active").length,
          inactive: allRecords.filter((item) => item.status === "Inactive").length,
        };
        return res.json({ success: true, data: filtered, summary });
      }

      if (resource === "income-report" || resource === "expense-report") {
        const isExpense = resource === "expense-report";
        const dataResource = isExpense ? "expenses" : "income";
        const catResource = isExpense ? "expense-category" : "income-category";

        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          paymentMethod = "",
          groupByCategory = "false",
        } = req.query || {};

        const [txDocs, categoryDocs] = await Promise.all([
          Account.find({ school, resource: dataResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
          Account.find({ school, resource: catResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
        ]);

        const categories = categoryDocs
          .map((c) => ({
            _id: String(c._id),
            name: c.data?.name || c.data?.head || c.data?.categoryName || "",
          }))
          .filter((c) => c.name);

        let filtered = txDocs;

        if (startDate || endDate) {
          filtered = filtered.filter((item) => {
            const rawDate = item.data?.date || item.createdAt;
            if (!rawDate) return false;
            const d = new Date(rawDate);
            if (Number.isNaN(d.getTime())) return false;
            if (startDate) {
              const s = new Date(startDate);
              if (!Number.isNaN(s.getTime()) && d < s) return false;
            }
            if (endDate) {
              const e = new Date(endDate);
              e.setHours(23, 59, 59, 999);
              if (!Number.isNaN(e.getTime()) && d > e) return false;
            }
            return true;
          });
        }

        if (categoryId) {
          filtered = filtered.filter((item) => String(item.data?.accountTypeId || "") === String(categoryId));
        }

        if (paymentMethod) {
          filtered = filtered.filter((item) => String(item.data?.paymentMethod || "") === String(paymentMethod));
        }

        const totalAmount = filtered.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0);

        if (groupByCategory === "true") {
          const groupMap = new Map();
          filtered.forEach((item) => {
            const head = item.data?.accountTypeName || "Uncategorized";
            if (!groupMap.has(head)) {
              groupMap.set(head, { _id: head, head, totalAmount: 0, count: 0 });
            }
            const g = groupMap.get(head);
            g.totalAmount += Number(item.data?.amount || 0);
            g.count += 1;
          });
          const grouped = Array.from(groupMap.values());
          return res.json({
            success: true,
            data: grouped,
            categories,
            summary: { totalRecords: grouped.length, totalAmount },
          });
        }

        return res.json({
          success: true,
          data: filtered,
          categories,
          summary: { totalRecords: filtered.length, totalAmount },
        });
      }

      if (resource === "daily-monthly-report") {
        const { mode = "daily", startDate = "", endDate = "" } = req.query || {};
        const isMonthly = mode === "monthly";

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) {
          end.setHours(23, 59, 59, 999);
        }

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toBucketKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          const yyyy = d.getFullYear();
          const mm = String(d.getMonth() + 1).padStart(2, "0");
          const dd = String(d.getDate()).padStart(2, "0");
          return isMonthly ? `${yyyy}-${mm}` : `${yyyy}-${mm}-${dd}`;
        };

        const formatBucketLabel = (key) => {
          if (isMonthly) {
            const [yyyy, mm] = key.split("-");
            const d = new Date(Number(yyyy), Number(mm) - 1, 1);
            return d.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
          }
          const [yyyy, mm, dd] = key.split("-");
          return `${dd}-${mm}-${yyyy}`;
        };

        const [feeReceipts, registrations, invSell, invPurchase, otherIncomes, expenses] = await Promise.all([
          StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt").lean(),
          StudentRegistration.find({ school }).select("registrationFee createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean(),
          Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean(),
          Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean(),
        ]);

        const bucketMap = new Map();
        const addAmount = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toBucketKey(rawDate);
          if (!key) return;
          if (!bucketMap.has(key)) {
            bucketMap.set(key, {
              _id: key,
              sortKey: key,
              dateLabel: formatBucketLabel(key),
              feeIncome: 0,
              registrationFee: 0,
              inventoryIncome: 0,
              otherIncome: 0,
              totalIncome: 0,
              expense: 0,
              inventoryExpense: 0,
              totalExpense: 0,
              balance: 0,
            });
          }
          bucketMap.get(key)[field] += num;
        };

        feeReceipts.forEach((r) => addAmount(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid));
        registrations.forEach((r) => addAmount(r.createdAt, "registrationFee", r.registrationFee));
        invSell.forEach((r) => addAmount(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        otherIncomes.forEach((r) => addAmount(r.data?.date || r.createdAt, "otherIncome", r.data?.amount));
        expenses.forEach((r) => addAmount(r.data?.date || r.createdAt, "expense", r.data?.amount));
        invPurchase.forEach((r) => addAmount(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        const rows = Array.from(bucketMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => {
            const totalIncome = row.feeIncome + row.registrationFee + row.inventoryIncome + row.otherIncome;
            const totalExpense = row.expense + row.inventoryExpense;
            return {
              ...row,
              totalIncome,
              totalExpense,
              balance: totalIncome - totalExpense,
            };
          });

        const summary = {
          totalRecords: rows.length,
          totalIncome: rows.reduce((s, r) => s + r.totalIncome, 0),
          totalExpense: rows.reduce((s, r) => s + r.totalExpense, 0),
          balance: rows.reduce((s, r) => s + r.balance, 0),
        };

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "overall-summary") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toDateKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return "";
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        };

        const formatDateStr = (key) => {
          if (!key) return "-";
          const [y, m, d] = key.split("-");
          return `${d}-${m}-${y}`;
        };

        const isCashMethod = (m) => String(m || "").toLowerCase() === "cash";

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false"
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentMethod paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false"
            ? StudentRegistration.find({ school }).select("registrationFee paymentMethod currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const incomeRows = [];
        const expenseRows = [];

        // Group Fee Receipts by Date
        if (includeFee !== "false" && !categoryId) {
          const feeDayMap = new Map();
          feeReceipts.forEach((r) => {
            if (className && String(r.className || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            const rawDate = r.paymentDate || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(r.amountPaid || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            if (!feeDayMap.has(key)) {
              feeDayMap.set(key, { key, cash: 0, online: 0, amount: 0 });
            }
            const entry = feeDayMap.get(key);
            if (isCashMethod(r.paymentMethod)) entry.cash += amt;
            else entry.online += amt;
            entry.amount += amt;
          });

          Array.from(feeDayMap.values())
            .sort((a, b) => a.key.localeCompare(b.key))
            .forEach((item) => {
              incomeRows.push({
                _id: `fee-${item.key}`,
                sortKey: item.key,
                date: formatDateStr(item.key),
                category: "Fee",
                subCategory: "",
                description: "",
                type: "Fee",
                cashAmount: item.cash,
                onlineAmount: item.online,
                mode: item.cash && item.online ? `Cash ${item.cash} + Online ${item.online}` : item.cash ? "Cash" : "Online",
                amount: item.amount,
              });
            });

          registrations.forEach((r) => {
            if (className && String(r.currentClass || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.registrationFee || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const cash = isCashMethod(r.paymentMethod) ? amt : 0;
            const online = cash ? 0 : amt;
            incomeRows.push({
              _id: `reg-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Registration Fee",
              subCategory: "",
              description: "",
              type: "Fee",
              cashAmount: cash,
              onlineAmount: online,
              mode: r.paymentMethod || (cash ? "Cash" : "Online"),
              amount: amt,
            });
          });
        }

        // Inventory Income & Expense
        if (includeInventory !== "false" && !categoryId) {
          invSell.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `invs-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          invPurchase.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `invp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        // Account Incomes & Expenses
        if (includeAccount !== "false") {
          accountIncomes.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `inc-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Income",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Income",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          accountExpenses.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `exp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Expense",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        incomeRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
        expenseRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

        const incomeCash = incomeRows.reduce((s, r) => s + r.cashAmount, 0);
        const incomeOnline = incomeRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalIncome = incomeCash + incomeOnline;

        const expenseCash = expenseRows.reduce((s, r) => s + r.cashAmount, 0);
        const expenseOnline = expenseRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalExpense = expenseCash + expenseOnline;

        return res.json({
          success: true,
          data: { incomeRows, expenseRows },
          summary: {
            totalIncome,
            incomeCash,
            incomeOnline,
            totalExpense,
            expenseCash,
            expenseOnline,
            totalBalance: totalIncome - totalExpense,
          },
        });
      }

      if (resource === "group-wise-overall") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toMonthKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        };

        const formatMonthLabel = (key) => {
          const [yyyy, mm] = key.split("-");
          const d = new Date(Number(yyyy), Number(mm) - 1, 1);
          return `${d.toLocaleDateString("en-US", { month: "long" })} ${yyyy.slice(-2)}`;
        };

        const monthMap = new Map();
        const ensureMonth = (key) => {
          if (!monthMap.has(key)) {
            monthMap.set(key, {
              _id: key,
              sortKey: key,
              monthYear: formatMonthLabel(key),
              income: 0,
              expense: 0,
              feeIncome: 0,
              inventoryIncome: 0,
              inventoryExpense: 0,
              balance: 0,
            });
          }
          return monthMap.get(key);
        };

        if (start && end && !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start <= end) {
          const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
          const endMonth = new Date(end.getFullYear(), end.getMonth(), 1);
          while (cursor <= endMonth) {
            const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
            ensureMonth(key);
            cursor.setMonth(cursor.getMonth() + 1);
          }
        }

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false" && !categoryId
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false" && !categoryId
            ? StudentRegistration.find({ school }).select("registrationFee currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const addAmt = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toMonthKey(rawDate);
          if (!key) return;
          ensureMonth(key)[field] += num;
        };

        feeReceipts.forEach((r) => {
          if (className && String(r.className || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid);
        });

        registrations.forEach((r) => {
          if (className && String(r.currentClass || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.createdAt, "feeIncome", r.registrationFee);
        });

        invSell.forEach((r) => addAmt(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        invPurchase.forEach((r) => addAmt(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        accountIncomes.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "income", r.data?.amount);
        });

        accountExpenses.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "expense", r.data?.amount);
        });

        const rows = Array.from(monthMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => ({
            ...row,
            balance: row.income + row.feeIncome + row.inventoryIncome - (row.expense + row.inventoryExpense),
          }));

        const summary = rows.reduce(
          (acc, r) => ({
            income: acc.income + r.income,
            expense: acc.expense + r.expense,
            feeIncome: acc.feeIncome + r.feeIncome,
            inventoryIncome: acc.inventoryIncome + r.inventoryIncome,
            inventoryExpense: acc.inventoryExpense + r.inventoryExpense,
            balance: acc.balance + r.balance,
          }),
          { income: 0, expense: 0, feeIncome: 0, inventoryIncome: 0, inventoryExpense: 0, balance: 0 }
        );

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "account-head") {
        const { status = "", search = "" } = req.query || {};
        const [incomeDocs, expenseDocs] = await Promise.all([
          Account.find({ school, resource: "income" }).select("data").lean(),
          Account.find({ school, resource: "expenses" }).select("data").lean(),
        ]);

        const txMap = new Map();
        const addTx = (doc, sign) => {
          const headId = String(doc.data?.accountHeadId || doc.data?.accountId || "");
          if (!headId) return;
          txMap.set(headId, (txMap.get(headId) || 0) + sign * Number(doc.data?.amount || 0));
        };
        incomeDocs.forEach((d) => addTx(d, 1));
        expenseDocs.forEach((d) => addTx(d, -1));

        let enriched = allRecords.map((item) => {
          const d = item.data || {};
          const openingBalance = Number(d.openingBalance || 0);
          const transactionBalance = Number(txMap.get(String(item._id)) || 0);
          return {
            ...item,
            data: {
              ...d,
              accountName: d.accountName || d.name || "",
              openingBalance,
              transactionBalance,
              totalBalance: openingBalance + transactionBalance,
              accountType: d.accountType || "pettycash",
              accountNumber: d.accountNumber || "",
              ifscCode: d.ifscCode || "",
              note: d.note || "",
              isDefault: Boolean(d.isDefault),
            },
          };
        });

        if (status === "Active" || status === "Inactive") {
          enriched = enriched.filter((item) => (item.status || "Active") === status);
        }

        if (String(search).trim()) {
          const q = String(search).trim().toLowerCase();
          enriched = enriched.filter((item) =>
            String(item.data?.accountName || "").toLowerCase().includes(q)
          );
        }

        const summary = {
          totalRecords: allRecords.length,
          active: allRecords.filter((item) => (item.status || "Active") === "Active").length,
          totalBalance: enriched.reduce((sum, item) => sum + Number(item.data?.totalBalance || 0), 0),
        };

        return res.json({ success: true, data: enriched, summary });
      }

      if (resource === "income" || resource === "expenses") {
        const { status = "", startDate = "", endDate = "", name = "", accountHead = "" } = req.query || {};
        let filtered = allRecords;

        if (status === "Active" || status === "Inactive") {
          filtered = filtered.filter((item) => (item.status || "Active") === status);
        }

        if (startDate || endDate) {
          filtered = filtered.filter((item) => {
            const rawDate = item.data?.date || item.createdAt;
            if (!rawDate) return false;
            const d = new Date(rawDate);
            if (Number.isNaN(d.getTime())) return false;
            if (startDate) {
              const s = new Date(startDate);
              if (!Number.isNaN(s.getTime()) && d < s) return false;
            }
            if (endDate) {
              const e = new Date(endDate);
              e.setHours(23, 59, 59, 999);
              if (!Number.isNaN(e.getTime()) && d > e) return false;
            }
            return true;
          });
        }

        if (String(name).trim()) {
          const q = String(name).trim().toLowerCase();
          filtered = filtered.filter((item) =>
            String(item.data?.sourceName || item.data?.name || "").toLowerCase().includes(q)
          );
        }

        if (String(accountHead).trim()) {
          const q = String(accountHead).trim().toLowerCase();
          filtered = filtered.filter((item) =>
            String(item.data?.accountHeadName || "").toLowerCase().includes(q)
          );
        }

        const summary = {
          totalRecords: filtered.length,
          totalAmount: filtered.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0),
        };

        return res.json({ success: true, data: filtered, summary });
      }

      if (resource === "income-report" || resource === "expense-report") {
        const isExpense = resource === "expense-report";
        const dataResource = isExpense ? "expenses" : "income";
        const catResource = isExpense ? "expense-category" : "income-category";

        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          paymentMethod = "",
          groupByCategory = "false",
        } = req.query || {};

        const [txDocs, categoryDocs] = await Promise.all([
          Account.find({ school, resource: dataResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
          Account.find({ school, resource: catResource, status: "Active" }).sort({ createdAt: -1 }).lean(),
        ]);

        const categories = categoryDocs
          .map((c) => ({
            _id: String(c._id),
            name: c.data?.name || c.data?.head || c.data?.categoryName || "",
          }))
          .filter((c) => c.name);

        let filtered = txDocs;

        if (startDate || endDate) {
          filtered = filtered.filter((item) => {
            const rawDate = item.data?.date || item.createdAt;
            if (!rawDate) return false;
            const d = new Date(rawDate);
            if (Number.isNaN(d.getTime())) return false;
            if (startDate) {
              const s = new Date(startDate);
              if (!Number.isNaN(s.getTime()) && d < s) return false;
            }
            if (endDate) {
              const e = new Date(endDate);
              e.setHours(23, 59, 59, 999);
              if (!Number.isNaN(e.getTime()) && d > e) return false;
            }
            return true;
          });
        }

        if (categoryId) {
          filtered = filtered.filter((item) => String(item.data?.accountTypeId || "") === String(categoryId));
        }

        if (paymentMethod) {
          filtered = filtered.filter((item) => String(item.data?.paymentMethod || "") === String(paymentMethod));
        }

        const totalAmount = filtered.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0);

        if (groupByCategory === "true") {
          const groupMap = new Map();
          filtered.forEach((item) => {
            const head = item.data?.accountTypeName || "Uncategorized";
            if (!groupMap.has(head)) {
              groupMap.set(head, { _id: head, head, totalAmount: 0, count: 0 });
            }
            const g = groupMap.get(head);
            g.totalAmount += Number(item.data?.amount || 0);
            g.count += 1;
          });
          const grouped = Array.from(groupMap.values());
          return res.json({
            success: true,
            data: grouped,
            categories,
            summary: { totalRecords: grouped.length, totalAmount },
          });
        }

        return res.json({
          success: true,
          data: filtered,
          categories,
          summary: { totalRecords: filtered.length, totalAmount },
        });
      }

      if (resource === "daily-monthly-report") {
        const { mode = "daily", startDate = "", endDate = "" } = req.query || {};
        const isMonthly = mode === "monthly";

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) {
          end.setHours(23, 59, 59, 999);
        }

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toBucketKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          const yyyy = d.getFullYear();
          const mm = String(d.getMonth() + 1).padStart(2, "0");
          const dd = String(d.getDate()).padStart(2, "0");
          return isMonthly ? `${yyyy}-${mm}` : `${yyyy}-${mm}-${dd}`;
        };

        const formatBucketLabel = (key) => {
          if (isMonthly) {
            const [yyyy, mm] = key.split("-");
            const d = new Date(Number(yyyy), Number(mm) - 1, 1);
            return d.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
          }
          const [yyyy, mm, dd] = key.split("-");
          return `${dd}-${mm}-${yyyy}`;
        };

        const [feeReceipts, registrations, invSell, invPurchase, otherIncomes, expenses] = await Promise.all([
          StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt").lean(),
          StudentRegistration.find({ school }).select("registrationFee createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean(),
          InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean(),
          Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean(),
          Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean(),
        ]);

        const bucketMap = new Map();
        const addAmount = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toBucketKey(rawDate);
          if (!key) return;
          if (!bucketMap.has(key)) {
            bucketMap.set(key, {
              _id: key,
              sortKey: key,
              dateLabel: formatBucketLabel(key),
              feeIncome: 0,
              registrationFee: 0,
              inventoryIncome: 0,
              otherIncome: 0,
              totalIncome: 0,
              expense: 0,
              inventoryExpense: 0,
              totalExpense: 0,
              balance: 0,
            });
          }
          bucketMap.get(key)[field] += num;
        };

        feeReceipts.forEach((r) => addAmount(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid));
        registrations.forEach((r) => addAmount(r.createdAt, "registrationFee", r.registrationFee));
        invSell.forEach((r) => addAmount(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        otherIncomes.forEach((r) => addAmount(r.data?.date || r.createdAt, "otherIncome", r.data?.amount));
        expenses.forEach((r) => addAmount(r.data?.date || r.createdAt, "expense", r.data?.amount));
        invPurchase.forEach((r) => addAmount(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        const rows = Array.from(bucketMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => {
            const totalIncome = row.feeIncome + row.registrationFee + row.inventoryIncome + row.otherIncome;
            const totalExpense = row.expense + row.inventoryExpense;
            return {
              ...row,
              totalIncome,
              totalExpense,
              balance: totalIncome - totalExpense,
            };
          });

        const summary = {
          totalRecords: rows.length,
          totalIncome: rows.reduce((s, r) => s + r.totalIncome, 0),
          totalExpense: rows.reduce((s, r) => s + r.totalExpense, 0),
          balance: rows.reduce((s, r) => s + r.balance, 0),
        };

        return res.json({ success: true, data: rows, summary });
      }

      if (resource === "overall-summary") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toDateKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return "";
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        };

        const formatDateStr = (key) => {
          if (!key) return "-";
          const [y, m, d] = key.split("-");
          return `${d}-${m}-${y}`;
        };

        const isCashMethod = (m) => String(m || "").toLowerCase() === "cash";

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false"
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentMethod paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false"
            ? StudentRegistration.find({ school }).select("registrationFee paymentMethod currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false"
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const incomeRows = [];
        const expenseRows = [];

        // Group Fee Receipts by Date
        if (includeFee !== "false" && !categoryId) {
          const feeDayMap = new Map();
          feeReceipts.forEach((r) => {
            if (className && String(r.className || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            const rawDate = r.paymentDate || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(r.amountPaid || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            if (!feeDayMap.has(key)) {
              feeDayMap.set(key, { key, cash: 0, online: 0, amount: 0 });
            }
            const entry = feeDayMap.get(key);
            if (isCashMethod(r.paymentMethod)) entry.cash += amt;
            else entry.online += amt;
            entry.amount += amt;
          });

          Array.from(feeDayMap.values())
            .sort((a, b) => a.key.localeCompare(b.key))
            .forEach((item) => {
              incomeRows.push({
                _id: `fee-${item.key}`,
                sortKey: item.key,
                date: formatDateStr(item.key),
                category: "Fee",
                subCategory: "",
                description: "",
                type: "Fee",
                cashAmount: item.cash,
                onlineAmount: item.online,
                mode: item.cash && item.online ? `Cash ${item.cash} + Online ${item.online}` : item.cash ? "Cash" : "Online",
                amount: item.amount,
              });
            });

          registrations.forEach((r) => {
            if (className && String(r.currentClass || "") !== className) return;
            if (section && String(r.section || "") !== section) return;
            if (session && String(r.session || "") !== session) return;
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.registrationFee || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const cash = isCashMethod(r.paymentMethod) ? amt : 0;
            const online = cash ? 0 : amt;
            incomeRows.push({
              _id: `reg-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Registration Fee",
              subCategory: "",
              description: "",
              type: "Fee",
              cashAmount: cash,
              onlineAmount: online,
              mode: r.paymentMethod || (cash ? "Cash" : "Online"),
              amount: amt,
            });
          });
        }

        // Inventory Income & Expense
        if (includeInventory !== "false" && !categoryId) {
          invSell.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `invs-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          invPurchase.forEach((r) => {
            if (!inRange(r.createdAt)) return;
            const amt = Number(r.data?.totalAmount || r.data?.paidAmount || r.data?.amount || 0);
            if (!amt) return;
            const key = toDateKey(r.createdAt);
            const pm = r.data?.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `invp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: "Inventory",
              subCategory: r.data?.itemName || "",
              description: r.data?.description || "",
              type: "Inventory Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        // Account Incomes & Expenses
        if (includeAccount !== "false") {
          accountIncomes.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            incomeRows.push({
              _id: `inc-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Income",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Income",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });

          accountExpenses.forEach((r) => {
            const d = r.data || {};
            if (categoryId && String(d.accountTypeId || "") !== categoryId) return;
            const rawDate = d.date || r.createdAt;
            if (!inRange(rawDate)) return;
            const amt = Number(d.amount || 0);
            if (!amt) return;
            const key = toDateKey(rawDate);
            const pm = d.paymentMethod || "Cash";
            const cash = isCashMethod(pm) ? amt : 0;
            expenseRows.push({
              _id: `exp-${r._id}`,
              sortKey: key,
              date: formatDateStr(key),
              category: d.accountTypeName || "Other Expense",
              subCategory: d.sourceName || d.name || "",
              description: d.description || "",
              type: "Other Expense",
              cashAmount: cash,
              onlineAmount: cash ? 0 : amt,
              mode: pm,
              amount: amt,
            });
          });
        }

        incomeRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
        expenseRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

        const incomeCash = incomeRows.reduce((s, r) => s + r.cashAmount, 0);
        const incomeOnline = incomeRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalIncome = incomeCash + incomeOnline;

        const expenseCash = expenseRows.reduce((s, r) => s + r.cashAmount, 0);
        const expenseOnline = expenseRows.reduce((s, r) => s + r.onlineAmount, 0);
        const totalExpense = expenseCash + expenseOnline;

        return res.json({
          success: true,
          data: { incomeRows, expenseRows },
          summary: {
            totalIncome,
            incomeCash,
            incomeOnline,
            totalExpense,
            expenseCash,
            expenseOnline,
            totalBalance: totalIncome - totalExpense,
          },
        });
      }

      if (resource === "group-wise-overall") {
        const {
          startDate = "",
          endDate = "",
          categoryId = "",
          className = "",
          section = "",
          session = "",
          includeFee = "true",
          includeInventory = "true",
          includeAccount = "true",
        } = req.query || {};

        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;
        if (end && !Number.isNaN(end.getTime())) end.setHours(23, 59, 59, 999);

        const inRange = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return false;
          if (start && !Number.isNaN(start.getTime()) && d < start) return false;
          if (end && !Number.isNaN(end.getTime()) && d > end) return false;
          return true;
        };

        const toMonthKey = (rawDate) => {
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return null;
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        };

        const formatMonthLabel = (key) => {
          const [yyyy, mm] = key.split("-");
          const d = new Date(Number(yyyy), Number(mm) - 1, 1);
          return `${d.toLocaleDateString("en-US", { month: "long" })} ${yyyy.slice(-2)}`;
        };

        const monthMap = new Map();
        const ensureMonth = (key) => {
          if (!monthMap.has(key)) {
            monthMap.set(key, {
              _id: key,
              sortKey: key,
              monthYear: formatMonthLabel(key),
              income: 0,
              expense: 0,
              feeIncome: 0,
              inventoryIncome: 0,
              inventoryExpense: 0,
              balance: 0,
            });
          }
          return monthMap.get(key);
        };

        if (start && end && !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start <= end) {
          const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
          const endMonth = new Date(end.getFullYear(), end.getMonth(), 1);
          while (cursor <= endMonth) {
            const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
            ensureMonth(key);
            cursor.setMonth(cursor.getMonth() + 1);
          }
        }

        const [feeReceipts, registrations, invSell, invPurchase, accountIncomes, accountExpenses] = await Promise.all([
          includeFee !== "false" && !categoryId
            ? StudentFeeReceipt.find({ school }).select("amountPaid paymentDate createdAt className section session").lean()
            : Promise.resolve([]),
          includeFee !== "false" && !categoryId
            ? StudentRegistration.find({ school }).select("registrationFee currentClass section session createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["sell", "sell-collection"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeInventory !== "false" && !categoryId
            ? InventoryResource.find({ school, resource: { $in: ["purchase", "return-invoice"] } }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "income", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
          includeAccount !== "false"
            ? Account.find({ school, resource: "expenses", status: "Active" }).select("data createdAt").lean()
            : Promise.resolve([]),
        ]);

        const addAmt = (rawDate, field, amt) => {
          const num = Number(amt || 0);
          if (!num || !inRange(rawDate)) return;
          const key = toMonthKey(rawDate);
          if (!key) return;
          ensureMonth(key)[field] += num;
        };

        feeReceipts.forEach((r) => {
          if (className && String(r.className || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.paymentDate || r.createdAt, "feeIncome", r.amountPaid);
        });

        registrations.forEach((r) => {
          if (className && String(r.currentClass || "") !== className) return;
          if (section && String(r.section || "") !== section) return;
          if (session && String(r.session || "") !== session) return;
          addAmt(r.createdAt, "feeIncome", r.registrationFee);
        });

        invSell.forEach((r) => addAmt(r.createdAt, "inventoryIncome", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));
        invPurchase.forEach((r) => addAmt(r.createdAt, "inventoryExpense", r.data?.totalAmount || r.data?.paidAmount || r.data?.amount));

        accountIncomes.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "income", r.data?.amount);
        });

        accountExpenses.forEach((r) => {
          if (categoryId && String(r.data?.accountTypeId || "") !== categoryId) return;
          addAmt(r.data?.date || r.createdAt, "expense", r.data?.amount);
        });

        const rows = Array.from(monthMap.values())
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          .map((row) => ({
            ...row,
            balance: row.income + row.feeIncome + row.inventoryIncome - (row.expense + row.inventoryExpense),
          }));

        const summary = rows.reduce(
          (acc, r) => ({
            income: acc.income + r.income,
            expense: acc.expense + r.expense,
            feeIncome: acc.feeIncome + r.feeIncome,
            inventoryIncome: acc.inventoryIncome + r.inventoryIncome,
            inventoryExpense: acc.inventoryExpense + r.inventoryExpense,
            balance: acc.balance + r.balance,
          }),
          { income: 0, expense: 0, feeIncome: 0, inventoryIncome: 0, inventoryExpense: 0, balance: 0 }
        );

        return res.json({ success: true, data: rows, summary });
      }

      const summary = {
        totalRecords: allRecords.length,
        active: allRecords.filter((item) => item.status === "Active").length,
        pending: allRecords.filter((item) => item.status === "Pending").length,
        totalAmount: allRecords.reduce((sum, item) => sum + Number(item.data?.amount || 0), 0),
      };

      return res.json({ success: true, data: allRecords, summary });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load account records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid account resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Account data is required" });
      }

      if (resource === "payment-requests") {
        const {
          purpose = "",
          amount,
          remarks = "",
          studentId = null,
          studentName = "",
          studentUsername = "",
          payerName = "",
          payerEmail = "",
          payerPhone = "",
          sendEmail = false,
          gateway = "Payment Link",
        } = req.body;

        if (!String(purpose).trim()) {
          return res.status(400).json({ success: false, message: "Purpose is required" });
        }
        const numericAmount = Number(amount);
        if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
          return res.status(400).json({ success: false, message: "Amount must be greater than 0" });
        }
        if (sendEmail && !String(payerEmail).trim()) {
          return res.status(400).json({ success: false, message: "Payer email is required to send payment link" });
        }

        const requestCode = `PR-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
        const payload = {
          requestCode,
          purpose: String(purpose).trim(),
          amount: numericAmount,
          remarks: String(remarks || "").trim(),
          studentId: studentId || null,
          studentName: String(studentName || "").trim(),
          studentUsername: String(studentUsername || "").trim(),
          payerName: String(payerName || studentName || "").trim(),
          payerEmail: String(payerEmail || "").trim(),
          payerPhone: String(payerPhone || "").trim(),
          sendEmail: Boolean(sendEmail),
          gateway: gateway || "Payment Link",
          paymentLink: `/pay/${requestCode}`,
        };

        const record = await Account.create({
          school: schoolId(req),
          resource,
          data: payload,
          status: "Pending",
          createdBy: req.user.id,
        });

        return res.status(201).json({
          success: true,
          data: record,
          message: sendEmail
            ? `Payment request created & link prepared for ${payload.payerEmail}`
            : "Payment request created",
        });
      }

      if (resource === "event-collections") {
        const {
          title = "",
          details = "",
          posterImage = "",
          pricingMode = "fixed",
          amount = 0,
          amountOptions = [],
          askStudentDetails = true,
          classesOffered = [],
          emailMandatory = false,
          onePaymentPerMobile = false,
          maxPayments = "",
          lastDateTime = "",
          incomeHeadId = "",
          incomeHeadName = "",
          remarks = "",
        } = req.body;

        if (!String(title).trim()) {
          return res.status(400).json({ success: false, message: "Title is required" });
        }

        const numericAmount = Number(amount || 0);
        if (pricingMode === "fixed" && (!Number.isFinite(numericAmount) || numericAmount <= 0)) {
          return res.status(400).json({ success: false, message: "Amount must be greater than 0" });
        }

        const cleanOptions = Array.isArray(amountOptions)
          ? amountOptions
              .map((opt) => ({
                label: String(opt?.label || "").trim(),
                amount: Number(opt?.amount || 0),
              }))
              .filter((opt) => opt.label && Number.isFinite(opt.amount) && opt.amount > 0)
          : [];

        if (pricingMode === "options" && cleanOptions.length === 0) {
          return res.status(400).json({ success: false, message: "Add at least one valid amount option" });
        }

        const collectionCode = `EC-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
        const payload = {
          collectionCode,
          title: String(title).trim(),
          details: String(details || "").trim(),
          posterImage: String(posterImage || ""),
          pricingMode,
          amount: pricingMode === "fixed" ? numericAmount : 0,
          amountOptions: cleanOptions,
          askStudentDetails: Boolean(askStudentDetails),
          classesOffered: Array.isArray(classesOffered) ? classesOffered : [],
          emailMandatory: Boolean(emailMandatory),
          onePaymentPerMobile: Boolean(onePaymentPerMobile),
          maxPayments: maxPayments ? Number(maxPayments) : null,
          lastDateTime: lastDateTime || "",
          incomeHeadId: incomeHeadId || "",
          incomeHeadName: String(incomeHeadName || "").trim(),
          remarks: String(remarks || "").trim(),
          collectedAmount: 0,
          paymentsCount: 0,
          publicLink: `/collect/${collectionCode}`,
        };

        const record = await Account.create({
          school: schoolId(req),
          resource,
          data: payload,
          status: "Open",
          createdBy: req.user.id,
        });

        return res.status(201).json({
          success: true,
          data: record,
          message: "Event collection link created",
        });
      }

      if (resource === "income-category" || resource === "expense-category") {
        const name = String(req.body.name || req.body.head || req.body.categoryName || "").trim();
        if (!name) {
          return res.status(400).json({ success: false, message: "Category name is required" });
        }
        const record = await Account.create({
          school: schoolId(req),
          resource,
          data: { name, head: name, categoryName: name },
          status: req.body.status || "Active",
          createdBy: req.user.id,
        });
        return res.status(201).json({
          success: true,
          data: record,
          message: `${resource === "income-category" ? "Income" : "Expense"} category added`,
        });
      }

      if (resource === "account-head") {
        const accountName = String(req.body.accountName || req.body.name || "").trim();
        const openingBalance = Number(req.body.openingBalance ?? 0);
        const accountType = String(req.body.accountType || "").trim();

        if (!accountName) {
          return res.status(400).json({ success: false, message: "Account Name is required" });
        }
        if (!Number.isFinite(openingBalance)) {
          return res.status(400).json({ success: false, message: "Valid Opening Balance is required" });
        }
        if (!["pettycash", "bank"].includes(accountType)) {
          return res.status(400).json({ success: false, message: "Account Type must be Petty Cash or Bank" });
        }

        const payload = {
          accountName,
          name: accountName,
          openingBalance,
          accountType,
          accountNumber: String(req.body.accountNumber || "").trim(),
          ifscCode: String(req.body.ifscCode || "").trim(),
          note: String(req.body.note || "").trim(),
          isDefault: Boolean(req.body.isDefault),
        };

        const record = await Account.create({
          school: schoolId(req),
          resource,
          data: payload,
          status: req.body.status || "Active",
          createdBy: req.user.id,
        });

        return res.status(201).json({
          success: true,
          data: record,
          message: "Account created successfully",
        });
      }

      if (resource === "income" || resource === "expenses") {
        const sourceName = String(req.body.sourceName || req.body.name || "").trim();
        const accountHeadId = String(req.body.accountHeadId || "").trim();
        const paymentMethod = String(req.body.paymentMethod || "").trim();
        const amount = Number(req.body.amount || 0);
        const date = String(req.body.date || "").trim();

        if (!sourceName) {
          return res.status(400).json({
            success: false,
            message: `${resource === "expenses" ? "Expense Source Name" : "Source Name"} is required`,
          });
        }
        if (!accountHeadId) {
          return res.status(400).json({
            success: false,
            message: `${resource === "expenses" ? "Bank Head" : "Account Head"} is required`,
          });
        }
        if (!paymentMethod) {
          return res.status(400).json({ success: false, message: "Payment Method is required" });
        }
        if (!Number.isFinite(amount) || amount <= 0) {
          return res.status(400).json({ success: false, message: "Amount must be greater than 0" });
        }
        if (!date) {
          return res.status(400).json({ success: false, message: "Date is required" });
        }

        const payload = {
          sourceName,
          name: sourceName,
          accountHeadId,
          accountHeadName: String(req.body.accountHeadName || "").trim(),
          accountTypeId: String(req.body.accountTypeId || "").trim(),
          accountTypeName: String(req.body.accountTypeName || "").trim(),
          paymentMethod,
          amount,
          date,
          description: String(req.body.description || "").trim(),
        };

        const record = await Account.create({
          school: schoolId(req),
          resource,
          data: payload,
          status: req.body.status || "Active",
          createdBy: req.user.id,
        });

        return res.status(201).json({
          success: true,
          data: record,
          message: `${resource === "expenses" ? "Expense" : "Income"} added successfully`,
        });
      }

      const record = await Account.create({
        school: schoolId(req),
        resource,
        data: req.body,
        status: req.body.status || "Active",
        createdBy: req.user.id,
      });

      return res.status(201).json({ success: true, data: record, message: "Account record created" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to create account record", error: error.message });
    }
  },

  updatePaymentRequestStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!PAYMENT_REQUEST_STATUSES.has(status)) {
        return res.status(400).json({ success: false, message: "Invalid payment request status" });
      }

      const record = await Account.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: "payment-requests" },
        { $set: { status } },
        { new: true }
      ).lean();

      if (!record) {
        return res.status(404).json({ success: false, message: "Payment request not found" });
      }

      return res.json({ success: true, data: record, message: `Marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update payment request status", error: error.message });
    }
  },

  getEventCollectionOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      const [classes, heads] = await Promise.all([
        Class.find({ school }).sort({ class_num: 1, class_text: 1 }).select("class_text class_num").lean(),
        Account.find({ school, resource: { $in: ["account-head", "income-category"] }, status: { $ne: "Inactive" } })
          .sort({ createdAt: -1 })
          .select("resource data")
          .lean(),
      ]);

      const classList = classes
        .map((c) => c.class_text)
        .filter(Boolean);

      const incomeHeads = heads
        .map((h) => ({
          _id: String(h._id),
          name: h.data?.name || h.data?.headName || h.data?.categoryName || h.data?.title || "",
        }))
        .filter((h) => h.name);

      return res.json({ success: true, data: { classes: classList, incomeHeads } });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load event collection options", error: error.message });
    }
  },

  updateEventCollectionStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!EVENT_COLLECTION_STATUSES.has(status)) {
        return res.status(400).json({ success: false, message: "Status must be Open or Closed" });
      }

      const record = await Account.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: "event-collections" },
        { $set: { status } },
        { new: true }
      ).lean();

      if (!record) {
        return res.status(404).json({ success: false, message: "Event collection not found" });
      }

      return res.json({ success: true, data: record, message: `Collection marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update collection status", error: error.message });
    }
  },

  updateCategoryStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }
      const record = await Account.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: { $in: ["income-category", "expense-category"] } },
        { $set: { status } },
        { new: true }
      ).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: "Category not found" });
      }
      return res.json({ success: true, data: record, message: `Category marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update category status", error: error.message });
    }
  },

  updateAccountHeadStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }
      const record = await Account.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: "account-head" },
        { $set: { status } },
        { new: true }
      ).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: "Account not found" });
      }
      return res.json({ success: true, data: record, message: `Account marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update account status", error: error.message });
    }
  },

  setDefaultAccountHead: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      const target = await Account.findOne({ _id: id, school, resource: "account-head" });
      if (!target) {
        return res.status(404).json({ success: false, message: "Account not found" });
      }

      await Account.updateMany(
        { school, resource: "account-head", _id: { $ne: id } },
        { $set: { "data.isDefault": false } }
      );
      const updated = await Account.findOneAndUpdate(
        { _id: id, school, resource: "account-head" },
        { $set: { "data.isDefault": true } },
        { new: true }
      ).lean();

      return res.json({ success: true, data: updated, message: "Default account updated" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to set default account", error: error.message });
    }
  },

  getIncomeOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      const [heads, categories] = await Promise.all([
        Account.find({ school, resource: "account-head", status: "Active" }).sort({ createdAt: -1 }).lean(),
        Account.find({ school, resource: "income-category", status: "Active" }).sort({ createdAt: -1 }).lean(),
      ]);

      const accountHeads = heads.map((h) => ({
        _id: String(h._id),
        accountName: h.data?.accountName || h.data?.name || "",
        accountType: h.data?.accountType || "",
        isDefault: Boolean(h.data?.isDefault),
      })).filter((h) => h.accountName);

      const accountTypes = categories.map((c) => ({
        _id: String(c._id),
        name: c.data?.name || c.data?.head || c.data?.categoryName || "",
      })).filter((c) => c.name);

      return res.json({
        success: true,
        data: {
          accountHeads,
          accountTypes,
          paymentMethods: ["Cash", "Online", "Cheque", "UPI"],
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load income options", error: error.message });
    }
  },

  updateIncomeStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }
      const record = await Account.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: "income" },
        { $set: { status } },
        { new: true }
      ).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: "Income record not found" });
      }
      return res.json({ success: true, data: record, message: `Income marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update income status", error: error.message });
    }
  },

  getExpenseOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      const [heads, categories] = await Promise.all([
        Account.find({ school, resource: "account-head", status: "Active" }).sort({ createdAt: -1 }).lean(),
        Account.find({ school, resource: "expense-category", status: "Active" }).sort({ createdAt: -1 }).lean(),
      ]);

      const accountHeads = heads.map((h) => ({
        _id: String(h._id),
        accountName: h.data?.accountName || h.data?.name || "",
        accountType: h.data?.accountType || "",
        isDefault: Boolean(h.data?.isDefault),
      })).filter((h) => h.accountName);

      const accountTypes = categories.map((c) => ({
        _id: String(c._id),
        name: c.data?.name || c.data?.head || c.data?.categoryName || "",
      })).filter((c) => c.name);

      return res.json({
        success: true,
        data: {
          accountHeads,
          accountTypes,
          paymentMethods: ["Cash", "Online", "Cheque", "UPI"],
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load expense options", error: error.message });
    }
  },

  updateExpenseStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }
      const record = await Account.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: "expenses" },
        { $set: { status } },
        { new: true }
      ).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: "Expense record not found" });
      }
      return res.json({ success: true, data: record, message: `Expense marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update expense status", error: error.message });
    }
  },

  getOverallSummaryOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      const [categories, classes, sections, sessionDocs] = await Promise.all([
        Account.find({ school, resource: { $in: ["income-category", "expense-category"] }, status: "Active" })
          .sort({ createdAt: -1 })
          .lean(),
        Class.find({ school }).sort({ class_num: 1, class_text: 1 }).select("class_text").lean(),
        Section.find({ school }).sort({ name: 1 }).select("name sectionName").lean(),
        MasterConfiguration.find({ school, module: "session", active: { $ne: false } })
          .sort({ createdAt: -1 })
          .select("name data")
          .lean(),
      ]);

      const sessionNames = sessionDocs
        .map((s) => s.name || s.data?.sessionName || s.data?.name || "")
        .filter(Boolean);
      const currentSessionDoc = sessionDocs.find((s) => {
        const d = s.data || {};
        return Boolean(d.isCurrentSession || d.isDefault || d.isCurrent || d.current);
      });
      const defaultSession =
        (currentSessionDoc &&
          (currentSessionDoc.name || currentSessionDoc.data?.sessionName || currentSessionDoc.data?.name)) ||
        sessionNames[0] ||
        "";

      return res.json({
        success: true,
        data: {
          categories: categories
            .map((c) => ({
              _id: String(c._id),
              name: c.data?.name || c.data?.head || c.data?.categoryName || "",
              kind: c.resource === "income-category" ? "Income" : "Expense",
            }))
            .filter((c) => c.name),
          classes: classes.map((c) => c.class_text).filter(Boolean),
          sections: sections.map((s) => s.name || s.sectionName).filter(Boolean),
          sessions: sessionNames,
          defaultSession,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load summary options", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid account resource" });
      }

      const record = await Account.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource },
        { data: req.body, status: req.body.status },
        { new: true }
      );

      if (!record) {
        return res.status(404).json({ success: false, message: "Account record not found" });
      }

      return res.json({ success: true, data: record });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update account record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid account resource" });
      }

      const record = await Account.findOneAndDelete({ _id: id, school: schoolId(req), resource });
      if (!record) {
        return res.status(404).json({ success: false, message: "Account record not found" });
      }

      return res.json({ success: true, data: record._id });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to remove account record", error: error.message });
    }
  },
};
