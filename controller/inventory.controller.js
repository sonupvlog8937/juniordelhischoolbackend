const mongoose = require("mongoose");
const InventoryResource = require("../model/inventoryResource.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Class = require("../model/class.model");
const Section = require("../model/section.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const { getAcademicSession } = require("../utils/academicSession");
const { sortByRollAsc } = require("../utils/studentRollSort");

const resources = new Set([
  "item-category",
  "add-item",
  "item-bundle",
  "supplier-list",
  "purchase",
  "sell",
  "sell-collection",
  "cancelled-invoice",
  "return-invoice",
  "item-receive-sell"
]);

const schoolId = (req) => req.user?.schoolId || req.user?.school;

module.exports = {
  list: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid inventory resource" });
      }

      let records = await InventoryResource.find({ school: schoolId(req), resource }).sort({ createdAt: -1 }).lean();
      if (resource === "sell") {
        const {
          startDate = "",
          endDate = "",
          username = "",
          className = "",
          section = "",
          rollNo = "",
          admissionNo = "",
          studentName = "",
        } = req.query || {};

        if (startDate || endDate) {
          records = records.filter((item) => {
            const d = new Date(item.data?.date || item.createdAt);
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
        if (String(username).trim()) {
          const q = String(username).trim().toLowerCase();
          records = records.filter((r) => String(r.data?.username || "").toLowerCase().includes(q));
        }
        if (className) {
          records = records.filter((r) => String(r.data?.className || "") === className);
        }
        if (section) {
          records = records.filter((r) => String(r.data?.section || "") === section);
        }
        if (String(rollNo).trim()) {
          const q = String(rollNo).trim().toLowerCase();
          records = records.filter((r) => String(r.data?.rollNumber || "").toLowerCase().includes(q));
        }
        if (String(admissionNo).trim()) {
          const q = String(admissionNo).trim().toLowerCase();
          records = records.filter((r) => String(r.data?.admissionNo || "").toLowerCase().includes(q));
        }
        if (String(studentName).trim()) {
          const q = String(studentName).trim().toLowerCase();
          records = records.filter((r) => String(r.data?.studentName || "").toLowerCase().includes(q));
        }
      }
      if (resource === "cancelled-invoice" || resource === "return-invoice") {
        const { startDate = "", endDate = "", invoiceNo = "" } = req.query || {};
        if (startDate || endDate) {
          records = records.filter((item) => {
            const d = new Date(item.data?.date || item.createdAt);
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
        if (resource === "cancelled-invoice" && String(invoiceNo).trim()) {
          const q = String(invoiceNo).trim().toLowerCase();
          records = records.filter((r) =>
            String(r.data?.invoiceNo || r.data?.billNo || "").toLowerCase().includes(q)
          );
        }
      }
      if ((resource === "item-category" || resource === "add-item" || resource === "supplier-list" || resource === "purchase") && (req.query?.status === "Active" || req.query?.status === "Inactive")) {
        records = records.filter((item) => (item.status || "Active") === req.query.status);
      }
      if (resource === "purchase" && (req.query?.startDate || req.query?.endDate)) {
        const { startDate, endDate } = req.query;
        records = records.filter((item) => {
          const d = new Date(item.data?.date || item.createdAt);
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
      if (resource === "add-item" && String(req.query?.search || "").trim()) {
        const q = String(req.query.search).trim().toLowerCase();
        records = records.filter((item) =>
          String(item.data?.itemName || item.data?.name || "").toLowerCase().includes(q)
        );
      }
      const summary = {
        totalRecords: records.length,
        active: records.filter((item) => item.status === "Active").length,
        pending: records.filter((item) => item.status === "Pending").length,
        totalItems: records.reduce((sum, item) => sum + Number(item.data?.quantity || 0), 0),
      };

      return res.json({ success: true, data: records, summary });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load inventory records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid inventory resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Inventory data is required" });
      }

      if (resource === "item-category") {
        const name = String(req.body.name || req.body.categoryName || "").trim();
        if (!name) {
          return res.status(400).json({ success: false, message: "Item Category is required" });
        }
        const record = await InventoryResource.create({
          school: schoolId(req),
          resource,
          data: { name, categoryName: name },
          status: req.body.status || "Active",
          createdBy: req.user.id,
        });
        return res.status(201).json({ success: true, data: record, message: "Item category added" });
      }

      if (resource === "add-item") {
        const itemName = String(req.body.itemName || req.body.name || "").trim();
        const quantity = Number(req.body.quantity ?? 0);
        const purchasePrice = Number(req.body.purchasePrice ?? req.body.costPrice ?? req.body.unitPrice ?? 0);
        const sellingPrice = Number(req.body.sellingPrice ?? 0);
        const categoryId = String(req.body.categoryId || "").trim();
        const categoryName = String(req.body.categoryName || "").trim();

        if (!itemName) {
          return res.status(400).json({ success: false, message: "Item Name is required" });
        }
        if (!Number.isFinite(quantity) || quantity < 0) {
          return res.status(400).json({ success: false, message: "Valid Quantity is required" });
        }
        if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
          return res.status(400).json({ success: false, message: "Valid Selling Price is required" });
        }
        if (!Number.isFinite(purchasePrice) || purchasePrice < 0) {
          return res.status(400).json({ success: false, message: "Valid Purchase Price is required" });
        }
        if (!categoryId && !categoryName) {
          return res.status(400).json({ success: false, message: "Item Category is required" });
        }

        const itemCode = String(req.body.itemCode || "").trim() || `ITM-${Date.now().toString().slice(-6)}`;
        const record = await InventoryResource.create({
          school: schoolId(req),
          resource,
          data: {
            itemName,
            name: itemName,
            quantity,
            purchasePrice,
            sellingPrice,
            categoryId,
            categoryName,
            description: String(req.body.description || "").trim(),
            itemCode,
          },
          status: req.body.status || "Active",
          createdBy: req.user.id,
        });
        return res.status(201).json({ success: true, data: record, message: "Item added successfully" });
      }

      if (resource === "item-bundle") {
        const bundleName = String(req.body.bundleName || req.body.name || "").trim();
        const items = Array.isArray(req.body.items) ? req.body.items : [];
        if (!bundleName) {
          return res.status(400).json({ success: false, message: "Bundle Name is required" });
        }
        if (items.length === 0) {
          return res.status(400).json({ success: false, message: "Please select at least one Item" });
        }
        const itemNames = items.map((i) => i.name || i.itemName || "").filter(Boolean).join(", ");
        const record = await InventoryResource.create({
          school: schoolId(req),
          resource,
          data: {
            bundleName,
            name: bundleName,
            items,
            itemNames,
          },
          status: req.body.status || "Active",
          createdBy: req.user.id,
        });
        return res.status(201).json({ success: true, data: record, message: "Item bundle created" });
      }

      if (resource === "supplier-list") {
        const name = String(req.body.name || "").trim();
        if (!name) {
          return res.status(400).json({ success: false, message: "Supplier Name is required" });
        }
        const record = await InventoryResource.create({
          school: schoolId(req),
          resource,
          data: {
            name,
            companyName: String(req.body.companyName || "").trim(),
            companyAddress: String(req.body.companyAddress || "").trim(),
            email: String(req.body.email || "").trim(),
            phoneNo: String(req.body.phoneNo || "").trim(),
            description: String(req.body.description || "").trim(),
          },
          status: req.body.status || "Active",
          createdBy: req.user.id,
        });
        return res.status(201).json({ success: true, data: record, message: "Supplier added successfully" });
      }

      if (resource === "purchase") {
        const supplierName = String(req.body.supplierName || "").trim();
        const date = String(req.body.date || "").trim();
        const items = Array.isArray(req.body.items) ? req.body.items : [];
        if (!supplierName) {
          return res.status(400).json({ success: false, message: "Supplier Name is required" });
        }
        if (!date) {
          return res.status(400).json({ success: false, message: "Date is required" });
        }
        const validItems = items
          .map((it) => ({
            itemId: String(it.itemId || ""),
            itemName: String(it.itemName || "").trim(),
            unitPrice: Number(it.unitPrice || 0),
            quantity: Number(it.quantity || 0),
          }))
          .filter((it) => it.itemName && it.quantity > 0);

        if (validItems.length === 0) {
          return res.status(400).json({ success: false, message: "Add at least one valid item with quantity > 0" });
        }

        const sumTotal = validItems.reduce((s, it) => s + it.unitPrice * it.quantity, 0);
        const discountType = req.body.discountType === "Percentage" ? "Percentage" : "Amount";
        const discount = Number(req.body.discount || 0);
        const discountAmt = discountType === "Percentage" ? (sumTotal * discount) / 100 : discount;
        const totalAmount = Math.max(0, sumTotal - discountAmt);

        const record = await InventoryResource.create({
          school: schoolId(req),
          resource,
          data: {
            supplierId: String(req.body.supplierId || ""),
            supplierName,
            date,
            invoiceNumber: String(req.body.invoiceNumber || "").trim(),
            discountType,
            discount,
            sumTotal,
            totalAmount,
            items: validItems,
          },
          status: req.body.status || "Active",
          createdBy: req.user.id,
        });

        // Increment purchased quantities on add-item records
        await Promise.all(
          validItems
            .filter((it) => it.itemId)
            .map((it) =>
              InventoryResource.findOneAndUpdate(
                { _id: it.itemId, school: schoolId(req), resource: "add-item" },
                { $inc: { "data.quantity": it.quantity } }
              )
            )
        );

        return res.status(201).json({ success: true, data: record, message: "Purchase recorded successfully" });
      }

      if (resource === "sell") {
        const studentId = String(req.body.studentId || "").trim();
        const date = String(req.body.date || "").trim();
        const items = Array.isArray(req.body.items) ? req.body.items : [];

        if (!studentId) {
          return res.status(400).json({ success: false, message: "Student is required" });
        }
        if (!date) {
          return res.status(400).json({ success: false, message: "Date is required" });
        }
        const validItems = items
          .map((it) => ({
            itemId: String(it.itemId || ""),
            itemName: String(it.itemName || "").trim(),
            unitPrice: Number(it.unitPrice || 0),
            quantity: Number(it.quantity || 0),
          }))
          .filter((it) => it.itemName && it.quantity > 0);

        if (validItems.length === 0) {
          return res.status(400).json({ success: false, message: "Add at least one item with quantity > 0" });
        }

        const school = schoolId(req);
        const existingCount = await InventoryResource.countDocuments({ school, resource: "sell" });
        const billNo = Number(req.body.billNo || existingCount + 1);

        const sumTotal = validItems.reduce((s, it) => s + it.unitPrice * it.quantity, 0);
        const discountType = req.body.discountType === "Percentage" ? "Percentage" : "Amount";
        const discount = Number(req.body.discount || 0);
        const discountAmt = discountType === "Percentage" ? (sumTotal * discount) / 100 : discount;
        const totalAmount = Math.max(0, sumTotal - discountAmt);

        const record = await InventoryResource.create({
          school,
          resource,
          data: {
            studentId,
            username: String(req.body.username || ""),
            studentName: String(req.body.studentName || ""),
            className: String(req.body.className || ""),
            section: String(req.body.section || ""),
            rollNumber: String(req.body.rollNumber || ""),
            admissionNo: String(req.body.admissionNo || ""),
            fatherName: String(req.body.fatherName || ""),
            contact: String(req.body.contact || ""),
            billNo,
            date,
            discountType,
            discount,
            sumTotal,
            totalAmount,
            paidAmount: Number(req.body.paidAmount || 0),
            bundleId: String(req.body.bundleId || ""),
            bundleName: String(req.body.bundleName || ""),
            items: validItems,
          },
          status: req.body.status || "Active",
          createdBy: req.user.id,
        });

        await Promise.all(
          validItems
            .filter((it) => it.itemId)
            .map((it) =>
              InventoryResource.findOneAndUpdate(
                { _id: it.itemId, school, resource: "add-item" },
                { $inc: { "data.quantity": -it.quantity } }
              )
            )
        );

        return res.status(201).json({ success: true, data: record, message: `Bill #${billNo} created` });
      }

      if (resource === "return-invoice") {
        const school = schoolId(req);
        const record = await InventoryResource.create({
          school,
          resource,
          data: {
            studentName: String(req.body.studentName || req.body.name || ""),
            username: String(req.body.username || ""),
            invoiceNo: String(req.body.invoiceNo || req.body.billNo || ""),
            itemId: String(req.body.itemId || ""),
            itemName: String(req.body.itemName || req.body.item || ""),
            quantity: Number(req.body.quantity || 0),
            unitPrice: Number(req.body.unitPrice || 0),
            date: String(req.body.date || new Date().toISOString().slice(0, 10)),
          },
          status: req.body.status || "Active",
          createdBy: req.user.id,
        });
        if (req.body.itemId && Number(req.body.quantity) > 0) {
          await InventoryResource.findOneAndUpdate(
            { _id: req.body.itemId, school, resource: "add-item" },
            { $inc: { "data.quantity": Number(req.body.quantity) } }
          );
        }
        return res.status(201).json({ success: true, data: record, message: "Return invoice recorded" });
      }

      const record = await InventoryResource.create({
        school: schoolId(req),
        resource,
        data: req.body,
        status: req.body.status || "Active",
        createdBy: req.user.id,
      });

      return res.status(201).json({ success: true, data: record, message: "Inventory record created" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to create inventory record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid inventory resource" });
      }

      const existing = await InventoryResource.findOne({ _id: id, school: schoolId(req), resource });
      if (!existing) {
        return res.status(404).json({ success: false, message: "Inventory record not found" });
      }

      let nextData =
        resource === "sell" || resource === "purchase" || resource === "add-item"
          ? { ...(existing.data || {}), ...(req.body || {}) }
          : req.body;
      if (resource === "add-item") {
        nextData.itemName = String(nextData.itemName || nextData.name || "").trim();
        nextData.name = nextData.itemName;
        nextData.quantity = Number(nextData.quantity ?? 0);
        nextData.purchasePrice = Number(nextData.purchasePrice ?? nextData.costPrice ?? nextData.unitPrice ?? 0);
        nextData.sellingPrice = Number(nextData.sellingPrice ?? 0);
        nextData.categoryId = String(nextData.categoryId || "");
        nextData.categoryName = String(nextData.categoryName || "");
        nextData.description = String(nextData.description || "").trim();
        if (!nextData.itemName) return res.status(400).json({ success: false, message: "Item Name is required" });
        if (!Number.isFinite(nextData.quantity) || nextData.quantity < 0) return res.status(400).json({ success: false, message: "Valid Quantity is required" });
        if (!Number.isFinite(nextData.purchasePrice) || nextData.purchasePrice < 0) return res.status(400).json({ success: false, message: "Valid Purchase Price is required" });
        if (!Number.isFinite(nextData.sellingPrice) || nextData.sellingPrice < 0) return res.status(400).json({ success: false, message: "Valid Selling Price is required" });
      }
      const updateDoc = { data: nextData };
      if (req.body?.status) updateDoc.status = req.body.status;

      const record = await InventoryResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource },
        updateDoc,
        { new: true }
      );

      return res.json({ success: true, data: record });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update inventory record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid inventory resource" });
      }

      const school = schoolId(req);
      const record = await InventoryResource.findOneAndDelete({ _id: id, school, resource });
      if (!record) {
        return res.status(404).json({ success: false, message: "Inventory record not found" });
      }

      if (resource === "sell") {
        const d = record.data || {};
        const deletedBy = req.user?.name || req.user?.username || req.user?.email || "Admin";
        await InventoryResource.create({
          school,
          resource: "cancelled-invoice",
          data: {
            studentName: d.studentName || "",
            className: d.className || "",
            invoiceNo: String(d.billNo || ""),
            amount: Number(d.totalAmount || 0),
            deletedBy,
            date: new Date().toISOString().slice(0, 10),
            description: req.body?.description || req.query?.description || "",
          },
          status: "Active",
          createdBy: req.user.id,
        });

        if (Array.isArray(d.items) && d.items.length > 0) {
          await Promise.all(
            d.items
              .filter((it) => it.itemId && Number(it.quantity) > 0)
              .map((it) =>
                InventoryResource.findOneAndUpdate(
                  { _id: it.itemId, school, resource: "add-item" },
                  { $inc: { "data.quantity": Number(it.quantity) } }
                )
              )
          );
        }
      }

      return res.json({ success: true, data: record._id });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to remove inventory record", error: error.message });
    }
  },

  updateItemCategoryStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }
      const record = await InventoryResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: "item-category" },
        { $set: { status } },
        { new: true }
      ).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: "Item category not found" });
      }
      return res.json({ success: true, data: record, message: `Item category marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update category status", error: error.message });
    }
  },

  getAddItemOptions: async (req, res) => {
    try {
      const categories = await InventoryResource.find({
        school: schoolId(req),
        resource: "item-category",
        status: "Active",
      })
        .sort({ createdAt: -1 })
        .lean();

      return res.json({
        success: true,
        data: {
          categories: categories
            .map((c) => ({
              _id: String(c._id),
              name: c.data?.name || c.data?.categoryName || "",
            }))
            .filter((c) => c.name),
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load item options", error: error.message });
    }
  },

  updateAddItemStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }
      const record = await InventoryResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: "add-item" },
        { $set: { status } },
        { new: true }
      ).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: "Item not found" });
      }
      return res.json({ success: true, data: record, message: `Item marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update item status", error: error.message });
    }
  },

  getItemBundleOptions: async (req, res) => {
    try {
      const items = await InventoryResource.find({
        school: schoolId(req),
        resource: "add-item",
        status: "Active",
      })
        .sort({ createdAt: -1 })
        .lean();

      return res.json({
        success: true,
        data: {
          items: items
            .map((i) => ({
              _id: String(i._id),
              name: i.data?.itemName || i.data?.name || "",
              sellingPrice: Number(i.data?.sellingPrice ?? 0),
            }))
            .filter((i) => i.name),
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load items", error: error.message });
    }
  },

  updateSupplierStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }
      const record = await InventoryResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: "supplier-list" },
        { $set: { status } },
        { new: true }
      ).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: "Supplier not found" });
      }
      return res.json({ success: true, data: record, message: `Supplier marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update supplier status", error: error.message });
    }
  },

  getPurchaseOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      const [suppliers, items] = await Promise.all([
        InventoryResource.find({ school, resource: "supplier-list", status: "Active" }).sort({ createdAt: -1 }).lean(),
        InventoryResource.find({ school, resource: "add-item", status: "Active" }).sort({ createdAt: -1 }).lean(),
      ]);

      return res.json({
        success: true,
        data: {
          suppliers: suppliers
            .map((s) => ({
              _id: String(s._id),
              name: s.data?.name || "",
              companyName: s.data?.companyName || "",
            }))
            .filter((s) => s.name),
          items: items
            .map((i) => ({
              _id: String(i._id),
              itemName: i.data?.itemName || i.data?.name || "",
              purchasePrice: Number(i.data?.purchasePrice ?? i.data?.costPrice ?? i.data?.unitPrice ?? i.data?.sellingPrice ?? 0),
              sellingPrice: Number(i.data?.sellingPrice ?? 0),
              quantity: Number(i.data?.quantity ?? 0),
            }))
            .filter((i) => i.itemName),
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load purchase options", error: error.message });
    }
  },

  updatePurchaseStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }
      const record = await InventoryResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: "purchase" },
        { $set: { status } },
        { new: true }
      ).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: "Purchase record not found" });
      }
      return res.json({ success: true, data: record, message: `Purchase marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update purchase status", error: error.message });
    }
  },

  getSellOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      const [classes, sections, bundles, items] = await Promise.all([
        Class.find({ school }).sort({ class_num: 1, class_text: 1 }).select("class_text").lean(),
        Section.find({ school }).sort({ name: 1 }).select("name sectionName").lean(),
        InventoryResource.find({ school, resource: "item-bundle", status: "Active" }).sort({ createdAt: -1 }).lean(),
        InventoryResource.find({ school, resource: "add-item", status: "Active" }).sort({ createdAt: -1 }).lean(),
      ]);

      return res.json({
        success: true,
        data: {
          classes: classes.map((c) => c.class_text).filter(Boolean),
          sections: sections.map((s) => s.name || s.sectionName).filter(Boolean),
          bundles: bundles.map((b) => ({
            _id: String(b._id),
            bundleName: b.data?.bundleName || b.data?.name || "",
            items: Array.isArray(b.data?.items) ? b.data.items : [],
          })),
          items: items
            .map((i) => ({
              _id: String(i._id),
              itemName: i.data?.itemName || i.data?.name || "",
              sellingPrice: Number(i.data?.sellingPrice ?? 0),
              quantity: Number(i.data?.quantity ?? 0),
            }))
            .filter((i) => i.itemName),
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load sell options", error: error.message });
    }
  },

  searchSellStudents: async (req, res) => {
    try {
      const school = schoolId(req);
      const q = String(req.query.q || "").trim();
      const filter = { school, isDisabled: { $ne: true } };
      if (q.length > 0) {
        const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const regex = new RegExp(escaped, "i");
        filter.$or = [
          { username: regex },
          { firstName: regex },
          { lastName: regex },
          { admissionNo: regex },
          { rollNumber: regex },
          { fatherName: regex },
          { mobileNumber: regex },
          { smsNumber: regex },
        ];
      }

      const students = await StudentAdmission.find(filter)
        .select("username firstName lastName admissionNo rollNumber fatherName mobileNumber smsNumber section class")
        .populate("class", "class_text className name")
        .lean();

      const data = sortByRollAsc(students).slice(0, 30).map((s) => ({
        _id: String(s._id),
        username: s.username || s.admissionNo || "",
        name: [s.firstName, s.lastName].filter(Boolean).join(" ").trim(),
        className: s.class?.class_text || s.class?.className || s.class?.name || "",
        section: s.section || "",
        rollNumber: s.rollNumber || "",
        admissionNo: s.admissionNo || "",
        fatherName: s.fatherName || "",
        contact: s.mobileNumber || s.smsNumber || "",
      }));

      return res.json({ success: true, data });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to search students", error: error.message });
    }
  },

  getSellById: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid bill ID" });
      }

      const record = await InventoryResource.findOne({ _id: id, school, resource: "sell" }).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: "Sell receipt not found" });
      }

      const billNoStr = String(record.data?.billNo ?? "").trim();
      const returns = billNoStr
        ? await InventoryResource.find({
            school,
            resource: "return-invoice",
            "data.invoiceNo": billNoStr,
          })
            .sort({ createdAt: -1 })
            .lean()
        : [];

      return res.json({ success: true, data: { ...record, returns } });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load sell receipt", error: error.message });
    }
  },

  recordSellPayment: async (req, res) => {
    try {
      const { id } = req.params;
      const amount = Number(req.body?.amount || 0);
      const paymentMethod = String(req.body?.paymentMethod || "Cash");
      const paymentDate = String(req.body?.date || "").trim() || new Date().toISOString();
      const transactionNo =
        String(req.body?.transactionNo || "").trim() ||
        `${Date.now()}${Math.floor(1000 + Math.random() * 9000)}`;
      if (!Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ success: false, message: "Payment amount must be greater than 0" });
      }

      const existing = await InventoryResource.findOne({ _id: id, school: schoolId(req), resource: "sell" });
      if (!existing) {
        return res.status(404).json({ success: false, message: "Sell record not found" });
      }

      const prevPaid = Number(existing.data?.paidAmount || 0);
      const nextPaid = Number((prevPaid + amount).toFixed(2));
      const collectedBy = req.user?.name || req.user?.username || req.user?.email || "Admin";
      const prevPayments = Array.isArray(existing.data?.payments) ? [...existing.data.payments] : [];

      if (prevPayments.length === 0 && prevPaid > 0) {
        prevPayments.push({
          paidOn: existing.data?.lastPaymentDate || existing.data?.date || existing.createdAt,
          amountPaid: prevPaid,
          transactionNo: existing.data?.transactionNo || `${Date.now() - 1000}0001`,
          paymentMethod: existing.data?.paymentMethod || "Cash",
          collectedBy: existing.data?.collectedBy || collectedBy,
        });
      }

      prevPayments.push({
        paidOn: paymentDate,
        amountPaid: amount,
        transactionNo,
        paymentMethod,
        collectedBy,
      });

      existing.data = {
        ...existing.data,
        paidAmount: nextPaid,
        paymentMethod,
        transactionNo,
        collectedBy,
        lastPaymentDate: paymentDate,
        payments: prevPayments,
      };
      existing.markModified("data");
      await existing.save();

      return res.json({ success: true, data: existing, message: `₹${amount} payment recorded` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to record payment", error: error.message });
    }
  },

  cancelSellInvoice: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      const reason = String(req.body?.reason || "Cancelled by admin").trim();

      const existing = await InventoryResource.findOne({ _id: id, school, resource: "sell" });
      if (!existing) {
        return res.status(404).json({ success: false, message: "Sell record not found" });
      }
      if (existing.status === "Inactive") {
        return res.status(400).json({ success: false, message: "Invoice is already cancelled" });
      }

      const d = existing.data || {};
      existing.status = "Inactive";
      existing.data = { ...d, cancelledAt: new Date().toISOString(), cancelReason: reason };
      existing.markModified("data");
      await existing.save();

      const items = Array.isArray(d.items) ? d.items : [];
      await Promise.all(
        items
          .filter((it) => it.itemId && Number(it.quantity) > 0)
          .map((it) =>
            InventoryResource.findOneAndUpdate(
              { _id: it.itemId, school, resource: "add-item" },
              { $inc: { "data.quantity": Number(it.quantity) } }
            )
          )
      );

      await InventoryResource.create({
        school,
        resource: "cancelled-invoice",
        data: {
          invoiceNo: String(d.billNo || ""),
          billNo: String(d.billNo || ""),
          studentName: d.studentName || "",
          username: d.username || "",
          className: d.className || "",
          section: d.section || "",
          totalAmount: Number(d.totalAmount || 0),
          paidAmount: Number(d.paidAmount || 0),
          reason,
          date: new Date().toISOString().slice(0, 10),
        },
        status: "Active",
        createdBy: req.user.id,
      });

      return res.json({ success: true, data: existing, message: `Invoice #${d.billNo || ""} cancelled` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to cancel invoice", error: error.message });
    }
  },

  getSellCollectionReport: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        startDate = "",
        endDate = "",
        username = "",
        className = "",
        section = "",
        rollNo = "",
        admissionNo = "",
        studentName = "",
      } = req.query || {};

      const [sellDocs, sessionDocs] = await Promise.all([
        InventoryResource.find({ school, resource: "sell" }).sort({ createdAt: -1 }).lean(),
        MasterConfiguration.find({ school, module: "session", active: { $ne: false } })
          .sort({ createdAt: -1 })
          .lean(),
      ]);

      let defaultSession = "";
      if (sessionDocs.length > 0) {
        const activeSession = sessionDocs.find((s) => s.data?.isCurrent || s.data?.isDefault) || sessionDocs[0];
        defaultSession = activeSession.name || activeSession.data?.session || activeSession.data?.name || "";
      }

      const missingAdmNos = [
        ...new Set(
          sellDocs
            .filter((doc) => !doc.data?.studentId && doc.data?.admissionNo)
            .map((doc) => String(doc.data.admissionNo).trim())
            .filter(Boolean)
        ),
      ];
      const admIdByNo = new Map();
      if (missingAdmNos.length > 0) {
        const matchedAdms = await StudentAdmission.find({
          school,
          admissionNo: { $in: missingAdmNos },
        })
          .select("_id admissionNo")
          .lean();
        matchedAdms.forEach((a) => {
          if (a.admissionNo) admIdByNo.set(String(a.admissionNo).trim(), String(a._id));
        });
      }

      let rows = sellDocs.map((doc) => {
        const d = doc.data || {};
        const totalAmount = Number(d.totalAmount || 0);
        const paidAmount = Number(d.paidAmount || 0);
        const balance = Math.max(0, Number((totalAmount - paidAmount).toFixed(2)));
        const payDate = d.lastPaymentDate || d.date || doc.createdAt;
        const resolvedSession = d.session || defaultSession || getAcademicSession(new Date(payDate || Date.now()));
        const resolvedStudentId =
          String(d.studentId || "").trim() ||
          admIdByNo.get(String(d.admissionNo || "").trim()) ||
          "";

        return {
          _id: String(doc._id),
          studentId: resolvedStudentId,
          session: resolvedSession,
          username: d.username || "",
          studentName: d.studentName || "",
          className: d.className || "",
          section: d.section || "",
          rollNumber: d.rollNumber || "",
          admissionNo: d.admissionNo || "",
          fatherName: d.fatherName || "",
          contact: d.contact || "",
          billNo: d.billNo ?? "",
          paymentMethod: d.paymentMethod || "Cash",
          date: payDate,
          totalAmount,
          paidAmount,
          balance,
          collectedBy: d.collectedBy || "Admin",
        };
      });

      if (startDate || endDate) {
        rows = rows.filter((item) => {
          const dt = new Date(item.date);
          if (Number.isNaN(dt.getTime())) return false;
          if (startDate && dt < new Date(`${startDate}T00:00:00.000Z`)) return false;
          if (endDate && dt > new Date(`${endDate}T23:59:59.999Z`)) return false;
          return true;
        });
      }

      if (String(username).trim()) {
        const q = String(username).trim().toLowerCase();
        rows = rows.filter((r) => String(r.username || "").toLowerCase().includes(q));
      }
      if (String(className).trim()) {
        const q = String(className).trim().toLowerCase();
        rows = rows.filter((r) => String(r.className || "").toLowerCase() === q);
      }
      if (String(section).trim()) {
        const q = String(section).trim().toLowerCase();
        rows = rows.filter((r) => String(r.section || "").toLowerCase() === q);
      }
      if (String(rollNo).trim()) {
        const q = String(rollNo).trim().toLowerCase();
        rows = rows.filter((r) => String(r.rollNumber || "").toLowerCase().includes(q));
      }
      if (String(admissionNo).trim()) {
        const q = String(admissionNo).trim().toLowerCase();
        rows = rows.filter((r) => String(r.admissionNo || "").toLowerCase().includes(q));
      }
      if (String(studentName).trim()) {
        const q = String(studentName).trim().toLowerCase();
        rows = rows.filter((r) => String(r.studentName || "").toLowerCase().includes(q));
      }

      let cashPaid = 0;
      let upiPaid = 0;
      let chequePaid = 0;
      let grandTotal = 0;

      for (const r of rows) {
        const paid = Number(r.paidAmount || 0);
        const method = String(r.paymentMethod || "").trim().toLowerCase();
        if (method === "cash") cashPaid += paid;
        else if (method === "upi") upiPaid += paid;
        else if (method === "cheque") chequePaid += paid;
        grandTotal += paid;
      }

      return res.json({
        success: true,
        data: rows,
        summary: {
          cashPaid: Number(cashPaid.toFixed(2)),
          upiPaid: Number(upiPaid.toFixed(2)),
          chequePaid: Number(chequePaid.toFixed(2)),
          grandTotal: Number(grandTotal.toFixed(2)),
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load sell collection report", error: error.message });
    }
  },

  getItemReceiveSellReport: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        startDate = "",
        endDate = "",
        transactionType = "Sell",
      } = req.query || {};

      const type = String(transactionType || "Sell").trim();
      const resourceMap = {
        Sell: "sell",
        Purchase: "purchase",
        Return: "return-invoice",
      };
      const targetResource = resourceMap[type] || "sell";

      const query = { school, resource: targetResource };
      if (targetResource === "purchase") {
        query.status = { $ne: "Inactive" };
      }

      let docs = await InventoryResource.find(query).sort({ createdAt: -1 }).lean();

      if (startDate || endDate) {
        docs = docs.filter((item) => {
          const dt = new Date(item.data?.date || item.createdAt);
          if (Number.isNaN(dt.getTime())) return false;
          if (startDate && dt < new Date(`${startDate}T00:00:00.000Z`)) return false;
          if (endDate && dt > new Date(`${endDate}T23:59:59.999Z`)) return false;
          return true;
        });
      }

      const detailed = [];
      for (const doc of docs) {
        const d = doc.data || {};
        const docDate = d.date || doc.createdAt;
        if (targetResource === "return-invoice") {
          const qty = Number(d.quantity || 0);
          const price = Number(d.unitPrice || 0);
          detailed.push({
            _id: String(doc._id),
            invoiceNo: d.invoiceNo || d.billNo || "",
            itemName: d.itemName || d.item || "",
            quantity: qty,
            unitPrice: price,
            totalValue: Number((qty * price).toFixed(2)),
            date: docDate,
            createdBy: d.studentName || "Admin",
          });
        } else {
          const items = Array.isArray(d.items) ? d.items : [];
          items.forEach((it, idx) => {
            const qty = Number(it.quantity || 0);
            const price = Number(it.unitPrice || 0);
            detailed.push({
              _id: `${doc._id}-${idx}`,
              invoiceNo: targetResource === "purchase" ? d.invoiceNumber || "" : d.billNo ?? "",
              itemName: it.itemName || "",
              quantity: qty,
              unitPrice: price,
              totalValue: Number((qty * price).toFixed(2)),
              date: docDate,
              createdBy:
                targetResource === "purchase"
                  ? d.supplierName || "Admin"
                  : d.collectedBy || d.createdByName || "Admin",
            });
          });
        }
      }

      const summaryMap = new Map();
      let grandQuantity = 0;
      let grandValue = 0;

      for (const row of detailed) {
        grandQuantity += row.quantity;
        grandValue += row.totalValue;
        const key = row.itemName || "Unknown";
        const prev = summaryMap.get(key) || {
          itemName: key,
          totalQuantity: 0,
          transactions: 0,
          totalValue: 0,
        };
        prev.totalQuantity += row.quantity;
        prev.transactions += 1;
        prev.totalValue = Number((prev.totalValue + row.totalValue).toFixed(2));
        summaryMap.set(key, prev);
      }

      return res.json({
        success: true,
        data: {
          detailed,
          itemSummary: Array.from(summaryMap.values()),
          grandTotal: {
            totalQuantity: grandQuantity,
            totalValue: Number(grandValue.toFixed(2)),
            recordCount: detailed.length,
          },
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load item receive sell report",
        error: error.message,
      });
    }
  },
};
