const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/studentLeaveConsumption.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "TEACHER"];

router.get("/options", authMiddleware(roles), controller.getOptions);
router.get("/", authMiddleware(roles), controller.getReport);
router.get("/export", authMiddleware(roles), controller.exportCsv);

module.exports = router;
