const School = require("../model/role/school.model");
const InventoryResource = require("../model/inventoryResource.model");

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

      const [schoolDoc, supplierDocs] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        InventoryResource.find({ school, resource: "supplier-list" }).select("_id data").lean(),
      ]);

      const suppliers = supplierDocs
        .map((s) => ({
          _id: String(s._id),
          name: String(s.data?.name || s.data?.supplierName || s.data?.company || "").trim(),
          company: String(s.data?.company || s.data?.companyName || "").trim(),
          contact: String(s.data?.contact || s.data?.phone || s.data?.mobile || "").trim(),
        }))
        .filter((s) => s.name);

      return res.json({
        success: true,
        data: {
          schoolInfo: schoolDoc || {},
          suppliers,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load purchase summary report options",
        error: error.message,
      });
    }
  },

  searchReport: async (req, res) => {
    try {
      const school = schoolId(req);
      const { startDate = "", endDate = "", supplier = "", balanceMin = "" } = req.query || {};

      const supplierFilter = String(supplier || "").trim().toLowerCase();
      const hasMin = balanceMin !== "" && Number.isFinite(Number(balanceMin));
      const minBal = hasMin ? Number(balanceMin) : null;

      const [purchaseDocs, supplierDocs] = await Promise.all([
        InventoryResource.find({ school, resource: "purchase" }).sort({ createdAt: -1 }).lean(),
        InventoryResource.find({ school, resource: "supplier-list" }).select("_id data").lean(),
      ]);

      const supplierMap = new Map();
      for (const s of supplierDocs) {
        const nm = String(s.data?.name || s.data?.supplierName || "").trim();
        supplierMap.set(String(s._id), {
          name: nm,
          company: String(s.data?.company || s.data?.companyName || "").trim(),
          contact: String(s.data?.contact || s.data?.phone || s.data?.mobile || "").trim(),
        });
        if (nm) {
          supplierMap.set(nm.toLowerCase(), supplierMap.get(String(s._id)));
        }
      }

      const fromTime = startDate ? new Date(`${startDate}T00:00:00.000Z`).getTime() : null;
      const toTime = endDate ? new Date(`${endDate}T23:59:59.999Z`).getTime() : null;

      let totalPurchase = 0;
      let paymentPaid = 0;
      let totalBalance = 0;
      const rows = [];

      for (const doc of purchaseDocs) {
        const d = doc.data || {};
        const dt = new Date(d.date || doc.createdAt);
        const dtMs = dt.getTime();
        if (fromTime && !Number.isNaN(dtMs) && dtMs < fromTime) continue;
        if (toTime && !Number.isNaN(dtMs) && dtMs > toTime) continue;

        const supMeta =
          supplierMap.get(String(d.supplierId || "")) ||
          supplierMap.get(String(d.supplierName || d.supplier || "").trim().toLowerCase()) ||
          {};

        const supName = String(d.supplierName || d.supplier || supMeta.name || "").trim();
        if (supplierFilter && !supName.toLowerCase().includes(supplierFilter)) continue;

        const total = Number(d.totalAmount ?? d.grandTotal ?? d.total ?? 0);
        const totalPaid = Number(d.paidAmount ?? d.amountPaid ?? 0);
        const balance =
          d.balance !== undefined ? Math.max(0, Number(d.balance)) : Math.max(0, total - totalPaid);

        if (hasMin && balance < minBal) continue;

        totalPurchase += total;
        paymentPaid += totalPaid;
        totalBalance += balance;

        rows.push({
          _id: String(doc._id),
          invoice: d.invoiceNo || d.billNo || String(doc._id).slice(-4),
          date: formatDateDMY(d.date || doc.createdAt),
          name: supName,
          company: d.company || supMeta.company || "",
          contact: d.contact || d.phone || supMeta.contact || "",
          total,
          totalPaid,
          balance,
        });
      }

      return res.json({
        success: true,
        data: {
          summary: {
            totalPurchase,
            paymentPaid,
            totalBalance,
          },
          records: rows,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load purchase summary report",
        error: error.message,
      });
    }
  },
};
