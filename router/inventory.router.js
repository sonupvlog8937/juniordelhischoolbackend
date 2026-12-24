const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/inventory.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "TEACHER", "PARENT", "STUDENT"];

router.patch("/item-category/:id/status", authMiddleware(roles), controller.updateItemCategoryStatus);
router.get("/add-item/options", authMiddleware(roles), controller.getAddItemOptions);
router.patch("/add-item/:id/status", authMiddleware(roles), controller.updateAddItemStatus);
router.get("/item-bundle/options", authMiddleware(roles), controller.getItemBundleOptions);
router.patch("/supplier-list/:id/status", authMiddleware(roles), controller.updateSupplierStatus);
router.get("/purchase/options", authMiddleware(roles), controller.getPurchaseOptions);
router.patch("/purchase/:id/status", authMiddleware(roles), controller.updatePurchaseStatus);
router.get("/sell/options", authMiddleware(roles), controller.getSellOptions);
router.get("/sell/students/search", authMiddleware(roles), controller.searchSellStudents);
router.get("/sell/:id", authMiddleware(roles), controller.getSellById);
router.patch("/sell/:id/payment", authMiddleware(roles), controller.recordSellPayment);
router.patch("/sell/:id/cancel", authMiddleware(roles), controller.cancelSellInvoice);
router.get("/sell-collection/report", authMiddleware(roles), controller.getSellCollectionReport);
router.get("/item-receive-sell/report", authMiddleware(roles), controller.getItemReceiveSellReport);

router.get("/:resource", authMiddleware(roles), controller.list);
router.post("/:resource", authMiddleware(roles), controller.create);
router.put("/:resource/:id", authMiddleware(roles), controller.update);
router.delete("/:resource/:id", authMiddleware(roles), controller.remove);

module.exports = router;
