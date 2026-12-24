const express = require("express");
const authMiddleware = require("../auth/auth");
const { getInventoryStockReport } = require("../controller/inventoryStockReport.controller");

const router = express.Router();

router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getInventoryStockReport);

module.exports = router;
