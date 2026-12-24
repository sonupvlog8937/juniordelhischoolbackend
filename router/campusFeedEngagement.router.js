const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/campusFeedEngagement.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "TEACHER"];

router.get("/", authMiddleware(roles), controller.getEngagement);
router.get("/export", authMiddleware(roles), controller.exportCsv);

module.exports = router;
