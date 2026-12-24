const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/classwiseBalanceSummaryReport.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "TEACHER"];

router.get("/options", authMiddleware(roles), controller.getOptions);
router.get("/", authMiddleware(roles), controller.searchReport);

module.exports = router;
