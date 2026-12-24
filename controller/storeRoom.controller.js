const StoreRoom = require("../model/storeRoom.model");
const InventoryResource = require("../model/inventoryResource.model");
const Teacher = require("../model/role/teacher.model");
const HumanResource = require("../model/humanResource.model");

const resources = new Set(["dashboard", "rooms", "items", "current-stock", "transactions"]);
const schoolId = (req) => req.user?.schoolId || req.user?.school;

module.exports = {
  getRoomUsers: async (req, res) => {
    try {
      const school = schoolId(req);
      const [teachers, hrStaff] = await Promise.all([
        Teacher.find({ school }).select("name email").lean(),
        HumanResource.find({
          school,
          resource: { $in: ["add-staff", "manage-staff", "staff", "staff-directory"] },
        })
          .select("data")
          .lean(),
      ]);

      const userMap = new Map();
      teachers.forEach((t) => {
        const name = String(t.name || "").trim();
        if (!name) return;
        userMap.set(String(t._id), { _id: String(t._id), name, email: t.email || "", role: "Teacher" });
      });
      hrStaff.forEach((s) => {
        const name = String(s.data?.name || s.data?.staffName || s.data?.employeeName || "").trim();
        if (!name) return;
        userMap.set(String(s._id), { _id: String(s._id), name, email: s.data?.email || "", role: "Staff" });
      });

      const users = Array.from(userMap.values()).sort((a, b) => a.name.localeCompare(b.name));
      return res.json({ success: true, data: users });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load users", error: error.message });
    }
  },

  updateRoomStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }
      const record = await StoreRoom.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: "rooms" },
        { $set: { status } },
        { new: true }
      ).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: "Room not found" });
      }
      return res.json({ success: true, data: record, message: `Room marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update room status", error: error.message });
    }
  },

  getItemOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      const [itemDocs, invCategories] = await Promise.all([
        StoreRoom.find({ school, resource: "items" }).select("data").lean(),
        InventoryResource.find({ school, resource: "item-category", status: "Active" }).select("data").lean(),
      ]);

      const catSet = new Set();
      const unitSet = new Set();

      invCategories.forEach((c) => {
        const name = String(c.data?.name || c.data?.categoryName || c.data?.title || "").trim();
        if (name) catSet.add(name);
      });
      itemDocs.forEach((i) => {
        const cat = String(i.data?.category || "").trim();
        const unit = String(i.data?.unit || "").trim();
        if (cat) catSet.add(cat);
        if (unit) unitSet.add(unit);
      });

      return res.json({
        success: true,
        data: {
          categories: Array.from(catSet).sort(),
          units: Array.from(unitSet).sort(),
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load item options", error: error.message });
    }
  },

  updateItemStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }
      const record = await StoreRoom.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: "items" },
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

  recordTransaction: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        type = "Receive",
        date = new Date().toISOString().slice(0, 10),
        roomId = "",
        toRoomId = "",
        itemId = "",
        quantity,
        reference = "",
        note = "",
      } = req.body || {};

      if (!["Receive", "Issue", "Transfer", "Adjustment"].includes(type)) {
        return res.status(400).json({ success: false, message: "Invalid transaction type" });
      }
      if (!roomId) {
        return res.status(400).json({ success: false, message: "Room is required" });
      }
      if (type === "Transfer" && (!toRoomId || toRoomId === roomId)) {
        return res.status(400).json({ success: false, message: "Select a different destination To Room" });
      }
      if (!itemId) {
        return res.status(400).json({ success: false, message: "Item is required" });
      }
      const qty = Number(quantity);
      if (!Number.isFinite(qty) || qty <= 0) {
        return res.status(400).json({ success: false, message: "Quantity must be greater than 0" });
      }

      const [roomDoc, toRoomDoc, itemDoc] = await Promise.all([
        StoreRoom.findOne({ _id: roomId, school, resource: "rooms" }).lean(),
        type === "Transfer" ? StoreRoom.findOne({ _id: toRoomId, school, resource: "rooms" }).lean() : Promise.resolve(null),
        StoreRoom.findOne({ _id: itemId, school, resource: "items" }).lean(),
      ]);

      if (!roomDoc) return res.status(404).json({ success: false, message: "Room not found" });
      if (type === "Transfer" && !toRoomDoc) return res.status(404).json({ success: false, message: "Destination room not found" });
      if (!itemDoc) return res.status(404).json({ success: false, message: "Item not found" });

      const roomName = roomDoc.data?.name || "";
      const toRoomName = toRoomDoc?.data?.name || "";
      const itemName = itemDoc.data?.name || "";
      const code = itemDoc.data?.code || "";
      const unit = itemDoc.data?.unit || "";
      const minStock = Number(itemDoc.data?.minStock ?? 0);

      const getStockDoc = (rId) =>
        StoreRoom.findOne({
          school,
          resource: "current-stock",
          "data.roomId": String(rId),
          "data.itemId": String(itemId),
        });

      const upsertStock = async (rId, rName, delta, setExact = false) => {
        const existing = await getStockDoc(rId);
        const currentQty = existing ? Number(existing.data?.quantity ?? 0) : 0;
        const nextQty = setExact ? delta : currentQty + delta;
        if (nextQty < 0) {
          throw new Error(`Insufficient stock in ${rName} (available: ${currentQty})`);
        }
        const stockData = {
          roomId: String(rId),
          roomName: rName,
          itemId: String(itemId),
          itemName,
          code,
          unit,
          minStock,
          quantity: nextQty,
        };
        if (existing) {
          existing.data = stockData;
          existing.markModified("data");
          await existing.save();
        } else {
          await StoreRoom.create({
            school,
            resource: "current-stock",
            data: stockData,
            status: "Active",
            createdBy: req.user.id,
          });
        }
      };

      if (type === "Receive") {
        await upsertStock(roomId, roomName, qty);
      } else if (type === "Issue") {
        await upsertStock(roomId, roomName, -qty);
      } else if (type === "Transfer") {
        await upsertStock(roomId, roomName, -qty);
        await upsertStock(toRoomId, toRoomName, qty);
      } else if (type === "Adjustment") {
        await upsertStock(roomId, roomName, qty, true);
      }

      const actorName = req.user?.name || req.user?.username || req.user?.email || req.user?.role || "Admin";
      const tx = await StoreRoom.create({
        school,
        resource: "transactions",
        status: "Completed",
        createdBy: req.user.id,
        data: {
          date,
          type,
          roomId: String(roomId),
          roomName,
          toRoomId: type === "Transfer" ? String(toRoomId) : "",
          toRoomName: type === "Transfer" ? toRoomName : "",
          itemId: String(itemId),
          itemName,
          code,
          unit,
          quantity: qty,
          reference: String(reference || "").trim(),
          note: String(note || "").trim(),
          by: actorName,
        },
      });

      return res.status(201).json({
        success: true,
        data: tx,
        message: `${type} transaction recorded`,
      });
    } catch (error) {
      const status = error.message?.startsWith("Insufficient stock") ? 400 : 500;
      return res.status(status).json({
        success: false,
        message: error.message || "Unable to record transaction",
      });
    }
  },

  list: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid store room resource" });
      }

      if (resource === "dashboard") {
        const [rooms, items, stocks, transactions] = await Promise.all([
          StoreRoom.find({ school: schoolId(req), resource: "rooms" }).lean(),
          StoreRoom.find({ school: schoolId(req), resource: "items" }).lean(),
          StoreRoom.find({ school: schoolId(req), resource: "current-stock" }).lean(),
          StoreRoom.find({ school: schoolId(req), resource: "transactions" }).sort({ createdAt: -1 }).lean(),
        ]);

        const activeRooms = rooms.filter((r) => (r.status || "Active") === "Active").length;
        const activeItems = items.filter((i) => (i.status || "Active") === "Active").length;

        const lowStockList = [];
        let outOfStockCount = 0;

        stocks.forEach((s) => {
          const qty = Number(s.data?.quantity ?? s.data?.qty ?? s.data?.stock ?? 0);
          const minQty = Number(s.data?.minStock ?? s.data?.reorderLevel ?? 5);
          if (qty <= 0) {
            outOfStockCount += 1;
          } else if (qty <= minQty) {
            lowStockList.push({
              _id: s._id,
              itemName: s.data?.itemName || s.data?.name || "-",
              roomName: s.data?.roomName || s.data?.room || "-",
              quantity: qty,
              minStock: minQty,
            });
          }
        });

        const now = new Date();
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

        let todaysTxns = 0;
        let txns30d = 0;
        const transactionsByType = {
          Receive: { count: 0, qty: 0 },
          Issue: { count: 0, qty: 0 },
          Transfer: { count: 0, qty: 0 },
          Adjustment: { count: 0, qty: 0 },
        };

        transactions.forEach((tx) => {
          const d = new Date(tx.data?.date || tx.createdAt);
          if (Number.isNaN(d.getTime())) return;
          if (d >= startOfToday) todaysTxns += 1;
          if (d >= thirtyDaysAgo) {
            txns30d += 1;
            const rawType = String(tx.data?.type || "Receive");
            const matchedType = Object.keys(transactionsByType).find(
              (k) => k.toLowerCase() === rawType.toLowerCase()
            );
            if (matchedType) {
              transactionsByType[matchedType].count += 1;
              transactionsByType[matchedType].qty += Number(tx.data?.quantity ?? tx.data?.qty ?? 0);
            }
          }
        });

        const roomMap = new Map();
        stocks.forEach((s) => {
          const roomName = s.data?.roomName || s.data?.room || "Unassigned";
          const qty = Number(s.data?.quantity ?? s.data?.qty ?? s.data?.stock ?? 0);
          if (!roomMap.has(roomName)) {
            roomMap.set(roomName, { roomName, itemCount: 0, totalQty: 0 });
          }
          const entry = roomMap.get(roomName);
          entry.itemCount += 1;
          entry.totalQty += qty;
        });

        const stockByRoom = Array.from(roomMap.values()).sort((a, b) => b.totalQty - a.totalQty);
        const recentTransactions = transactions.slice(0, 10).map((tx) => ({
          _id: tx._id,
          type: tx.data?.type || "Receive",
          itemName: tx.data?.itemName || tx.data?.name || "-",
          roomName: tx.data?.roomName || tx.data?.room || "-",
          quantity: Number(tx.data?.quantity ?? tx.data?.qty ?? 0),
          date: tx.data?.date || tx.createdAt,
        }));

        return res.json({
          success: true,
          data: {
            kpis: {
              activeRooms,
              activeItems,
              lowStock: lowStockList.length,
              outOfStock: outOfStockCount,
              todaysTxns,
              txns30d,
            },
            transactionsByType,
            stockByRoom,
            lowStockTop: lowStockList.slice(0, 5),
            recentTransactions,
          },
        });
      }

      if (resource === "current-stock") {
        const { search = "", room = "", lowOnly = "false" } = req.query || {};
        const [stocks, rooms, items] = await Promise.all([
          StoreRoom.find({ school: schoolId(req), resource: "current-stock" }).sort({ createdAt: -1 }).lean(),
          StoreRoom.find({ school: schoolId(req), resource: "rooms", status: "Active" }).sort({ createdAt: -1 }).lean(),
          StoreRoom.find({ school: schoolId(req), resource: "items" }).lean(),
        ]);

        const roomOptions = rooms
          .map((r) => ({ _id: String(r._id), name: r.data?.name || "" }))
          .filter((r) => r.name);

        const itemMap = new Map(items.map((i) => [String(i._id), i.data || {}]));

        let enriched = stocks.map((s) => {
          const d = s.data || {};
          const itemMeta = itemMap.get(String(d.itemId || "")) || {};
          const quantity = Number(d.quantity ?? d.qty ?? d.stock ?? 0);
          const minStock = Number(d.minStock ?? itemMeta.minStock ?? 0);
          const stockStatus =
            quantity <= 0 ? "Out of Stock" : quantity <= minStock && minStock > 0 ? "Low Stock" : "In Stock";
          return {
            ...s,
            roomName: d.roomName || d.room || "-",
            roomId: String(d.roomId || ""),
            itemName: d.itemName || itemMeta.name || d.name || "-",
            code: d.code || itemMeta.code || "-",
            unit: d.unit || itemMeta.unit || "-",
            quantity,
            minStock,
            stockStatus,
          };
        });

        if (room) {
          enriched = enriched.filter((s) => s.roomId === room || s.roomName === room);
        }
        if (lowOnly === "true") {
          enriched = enriched.filter((s) => s.stockStatus === "Low Stock" || s.stockStatus === "Out of Stock");
        }
        if (String(search).trim()) {
          const q = String(search).trim().toLowerCase();
          enriched = enriched.filter(
            (s) =>
              s.itemName.toLowerCase().includes(q) ||
              s.code.toLowerCase().includes(q) ||
              s.roomName.toLowerCase().includes(q)
          );
        }

        return res.json({
          success: true,
          data: enriched,
          rooms: roomOptions,
          summary: { totalRecords: enriched.length },
        });
      }

      if (resource === "transactions") {
        const { search = "", type = "", room = "", item = "", startDate = "", endDate = "" } = req.query || {};
        const [txDocs, rooms, items] = await Promise.all([
          StoreRoom.find({ school: schoolId(req), resource: "transactions" }).sort({ createdAt: -1 }).lean(),
          StoreRoom.find({ school: schoolId(req), resource: "rooms", status: "Active" }).sort({ createdAt: -1 }).lean(),
          StoreRoom.find({ school: schoolId(req), resource: "items", status: "Active" }).sort({ createdAt: -1 }).lean(),
        ]);

        const roomOptions = rooms.map((r) => ({ _id: String(r._id), name: r.data?.name || "" })).filter((r) => r.name);
        const itemOptions = items
          .map((i) => ({
            _id: String(i._id),
            name: i.data?.name || "",
            code: i.data?.code || "",
            unit: i.data?.unit || "",
            minStock: Number(i.data?.minStock ?? 0),
          }))
          .filter((i) => i.name);

        let filtered = txDocs;
        if (type) {
          filtered = filtered.filter((t) => String(t.data?.type || "").toLowerCase() === String(type).toLowerCase());
        }
        if (room) {
          filtered = filtered.filter((t) => String(t.data?.roomId || "") === room || String(t.data?.toRoomId || "") === room);
        }
        if (item) {
          filtered = filtered.filter((t) => String(t.data?.itemId || "") === item);
        }
        if (startDate || endDate) {
          filtered = filtered.filter((t) => {
            const d = new Date(t.data?.date || t.createdAt);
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
        if (String(search).trim()) {
          const q = String(search).trim().toLowerCase();
          filtered = filtered.filter((t) => {
            const d = t.data || {};
            return (
              String(d.itemName || "").toLowerCase().includes(q) ||
              String(d.reference || "").toLowerCase().includes(q) ||
              String(d.note || "").toLowerCase().includes(q)
            );
          });
        }

        return res.json({
          success: true,
          data: filtered,
          rooms: roomOptions,
          items: itemOptions,
          summary: { totalRecords: filtered.length },
        });
      }

      let records = await StoreRoom.find({ school: schoolId(req), resource }).sort({ createdAt: -1 }).lean();
      if (resource === "items" && String(req.query?.search || "").trim()) {
        const q = String(req.query.search).trim().toLowerCase();
        records = records.filter((item) => {
          const d = item.data || {};
          return (
            String(d.name || "").toLowerCase().includes(q) ||
            String(d.code || "").toLowerCase().includes(q) ||
            String(d.category || "").toLowerCase().includes(q)
          );
        });
      }
      const summary = {
        totalRecords: records.length,
        active: records.filter((item) => item.status === "Active").length,
        pending: records.filter((item) => item.status === "Pending").length,
        totalItems: records.reduce((sum, item) => sum + Number(item.data?.quantity || 0), 0),
      };

      return res.json({ success: true, data: records, summary });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load store room records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid store room resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Store room data is required" });
      }

      if ((resource === "rooms" || resource === "items") && !String(req.body.name || "").trim()) {
        return res.status(400).json({
          success: false,
          message: `${resource === "rooms" ? "Room" : "Item"} name is required`,
        });
      }

      const record = await StoreRoom.create({
        school: schoolId(req),
        resource,
        data: req.body,
        status: req.body.status || "Active",
        createdBy: req.user.id,
      });

      return res.status(201).json({ success: true, data: record, message: "Store room record created" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to create store room record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid store room resource" });
      }

      const record = await StoreRoom.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource },
        { data: req.body, status: req.body.status },
        { new: true }
      );

      if (!record) {
        return res.status(404).json({ success: false, message: "Store room record not found" });
      }

      return res.json({ success: true, data: record });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update store room record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid store room resource" });
      }

      const record = await StoreRoom.findOneAndDelete({ _id: id, school: schoolId(req), resource });
      if (!record) {
        return res.status(404).json({ success: false, message: "Store room record not found" });
      }

      return res.json({ success: true, data: record._id });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to remove store room record", error: error.message });
    }
  },
};
