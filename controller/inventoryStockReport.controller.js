const InventoryResource = require("../model/inventoryResource.model");
const School = require("../model/role/school.model");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const getInventoryStockReport = async (req, res) => {
  try {
    const schoolId = resolveSchoolId(req);
    if (!schoolId) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const [schoolDoc, resources] = await Promise.all([
      School.findById(schoolId)
        .select("school_name address email phone school_image city state")
        .lean(),
      InventoryResource.find({
        school: schoolId,
        resource: { $in: ["add-item", "item-category"] },
      })
        .sort({ createdAt: 1 })
        .lean(),
    ]);

    const categoryMap = new Map();
    const itemDocs = [];

    for (const doc of resources) {
      if (doc.resource === "item-category") {
        const catName = String(doc.data?.name || doc.data?.categoryName || "").trim();
        if (catName) {
          categoryMap.set(String(doc._id), catName);
        }
      } else if (doc.resource === "add-item") {
        itemDocs.push(doc);
      }
    }

    const search = String(req.query?.search || "").trim().toLowerCase();

    const rows = [];
    for (const doc of itemDocs) {
      const d = doc.data || {};
      const itemName = String(d.itemName || d.name || "").trim();
      const category = String(
        d.categoryName || d.category || categoryMap.get(String(d.categoryId || "")) || ""
      ).trim();

      if (search) {
        const matchesItem = itemName.toLowerCase().includes(search);
        const matchesCat = category.toLowerCase().includes(search);
        if (!matchesItem && !matchesCat) continue;
      }

      const quantity = Number(d.quantity ?? 0) || 0;
      const purchasePrice = Number(d.purchasePrice ?? d.costPrice ?? 0) || 0;
      const sellingPrice = Number(d.sellingPrice ?? d.sellPrice ?? d.price ?? 0) || 0;
      const totalPurchaseValue = Number((quantity * purchasePrice).toFixed(2));
      const totalSellValue = Number((quantity * sellingPrice).toFixed(2));
      const totalProfit = Number((totalSellValue - totalPurchaseValue).toFixed(2));

      rows.push({
        _id: String(doc._id),
        itemCode: String(d.itemCode || "").trim(),
        itemName,
        category,
        quantity,
        purchasePrice,
        sellingPrice,
        totalPurchaseValue,
        totalSellValue,
        totalProfit,
        status: doc.status || "Active",
      });
    }

    const totals = rows.reduce(
      (acc, r) => {
        acc.quantity += r.quantity;
        acc.purchasePrice += r.purchasePrice;
        acc.sellingPrice += r.sellingPrice;
        acc.totalPurchaseValue += r.totalPurchaseValue;
        acc.totalSellValue += r.totalSellValue;
        acc.totalProfit += r.totalProfit;
        return acc;
      },
      {
        quantity: 0,
        purchasePrice: 0,
        sellingPrice: 0,
        totalPurchaseValue: 0,
        totalSellValue: 0,
        totalProfit: 0,
      }
    );

    return res.json({
      success: true,
      data: rows,
      totals,
      totalSellStockValue: totals.totalSellValue,
      school: schoolDoc
        ? {
            school_name: schoolDoc.school_name || "",
            address: schoolDoc.address || "",
            email: schoolDoc.email || "",
            phone: schoolDoc.phone || "",
            school_image: schoolDoc.school_image || "",
            city: schoolDoc.city || "",
            state: schoolDoc.state || "",
          }
        : null,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load inventory stock report",
      error: error.message,
    });
  }
};

module.exports = {
  getInventoryStockReport,
};
